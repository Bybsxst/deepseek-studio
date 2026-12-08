"""HTTP 层。

对应 Node 侧 lib/http.js 的 sendJson / sendError：一个发送函数、一个错误
映射函数，路由表声明在模块顶层。旧 Handler 把 do_GET/do_POST 写成两串 if，
且所有异常都回 400 —— 参数错、对象不存在、命令超时、未知动作在客户端看来
长得一模一样。现在按 ApkError.status 回真实状态码。
"""

import json
import os
import sys
import signal
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

from loguru import logger

from .actions import run_action
from .analysis import analyze, report
from .config import (
    APKEDITOR_JAR, APKTOOL_JAR, FILES_DIR, HOST, MAX_EDIT, PORT, SERVER_VERSION,
    SIGNER_JAR, TOOLS_DIR, WORK_DIR,
)
from .errors import ApkError, as_error, too_large
from .jobs import get_job, registry
from .store import analysis_cache, apk_cache, safe_path
from .tools import run_tool, tool_names
from .workspace import entry_read, workspace_list

MAX_BODY = 16 * 1024 * 1024

# androguard 在 DEBUG 级别逐条打印 AXML 属性，一次 /analyze 能刷出上百万字符。
# 旧入口直接 logger.remove() 把所有日志吞掉；这里改成只留 WARNING 以上。
logger.remove()
logger.add(sys.stderr, level="WARNING")


def send(handler, status, payload):
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "no-store")
    handler.end_headers()
    handler.wfile.write(body)


def send_error(handler, exc):
    err = as_error(exc)
    payload = {"ok": False, "error": str(err), "code": err.code}
    if err.detail:
        payload["detail"] = err.detail
    send(handler, err.status, payload)


def tools_status():
    return {
        "java": bool(__import__("shutil").which("java")),
        "apksigner": bool(__import__("shutil").which("apksigner")),
        "zipalign": bool(__import__("shutil").which("zipalign")),
        "apkeditor": os.path.isfile(APKEDITOR_JAR),
        "apktool": os.path.isfile(APKTOOL_JAR),
        "signer": os.path.isfile(SIGNER_JAR),
    }


def health():
    return {
        "ok": True,
        "service": "apk-mcp",
        "version": SERVER_VERSION,
        "filesDir": FILES_DIR,
        "workDir": WORK_DIR,
        "toolsDir": TOOLS_DIR,
        "tools": tools_status(),
        "jobs": registry.stats(),
        "cache": {"apk": apk_cache.stats(), "analysis": analysis_cache.stats()},
        "actions": len(__import__("apk.actions", fromlist=["ACTIONS"]).ACTIONS),
        "toolNames": tool_names(),
    }


class Handler(BaseHTTPRequestHandler):
    server_version = SERVER_VERSION
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        pass

    # ------------------------------------------------------------ 分发

    def do_GET(self):
        url = urlparse(self.path)
        qs = parse_qs(url.query)
        try:
            data = self._get(url.path, qs)
        except Exception as exc:  # noqa: BLE001 - 统一出口
            return send_error(self, exc)
        send(self, 200, {"ok": True, **data})

    def do_POST(self):
        try:
            body = self._body()
            result = self._post(urlparse(self.path).path, body)
        except Exception as exc:  # noqa: BLE001
            return send_error(self, exc)
        send(self, 200, {"ok": True, **result})

    def _body(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_BODY:
            raise too_large("请求过大（单次编辑上限 %d MB）" % (MAX_EDIT // 1024 // 1024))
        raw = self.rfile.read(length) if length else b"{}"
        try:
            parsed = json.loads(raw or b"{}")
        except json.JSONDecodeError as exc:
            raise ApkError("请求体不是合法 JSON：%s" % exc.msg, 400, "bad_json") from exc
        if not isinstance(parsed, dict):
            raise ApkError("请求体必须是 JSON 对象", 400, "bad_json")
        return parsed

    def _get(self, path, qs):
        def arg(name, default=""):
            return (qs.get(name) or [default])[0]

        if path == "/health":
            return health()
        if path == "/info":
            return {"detail": analyze(safe_path(arg("path")))}
        if path == "/workspace":
            return workspace_list(arg("id"), arg("sub"), int(arg("limit") or 6000))
        if path == "/entry":
            return entry_read(arg("id"), arg("path"))
        if path == "/job":
            return get_job(arg("job"))
        if path == "/tools":
            return {"tools": tool_names()}
        raise ApkError("not found", 404, "not_found")

    def _post(self, path, body):
        if path == "/action":
            return run_action(body)
        if path == "/analyze":
            return {"detail": analyze(safe_path(body.get("path")))}
        if path == "/report":
            return {"markdown": report(safe_path(body.get("path")))}
        if path == "/tool":
            name = body.get("tool")
            args = body.get("args") if isinstance(body.get("args"), dict) else {}
            return {"text": run_tool(safe_path(body.get("path")), name, args)}
        raise ApkError("not found", 404, "not_found")


def _sweeper():
    """每分钟回收过期任务。旧实现没有这条路径，进程跑久了任务表只会被容量砍。"""
    while True:
        time.sleep(60)
        try:
            registry.sweep()
        except Exception:
            pass


def build_server():
    for d in (FILES_DIR, WORK_DIR):
        os.makedirs(d, exist_ok=True)
    threading.Thread(target=_sweeper, daemon=True, name="apk-job-sweeper").start()
    return ThreadingHTTPServer((HOST, PORT), Handler)


def serve():
    server = build_server()
    server.daemon_threads = True

    def stop(signum, _frame):
        registry.dispose()
        threading.Thread(target=server.shutdown, daemon=True).start()

    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, stop)
    print("apk-mcp listening on %s:%d" % (HOST, PORT), flush=True)
    try:
        server.serve_forever()
    finally:
        server.server_close()
        registry.dispose()
