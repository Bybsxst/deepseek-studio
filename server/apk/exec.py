"""外部命令执行。

改造前三处问题：
  1. env = os.environ.copy()，把宿主的 DEEPSEEK_API_KEY 等密钥交给
     apktool / JVM 子进程 —— 与 lib/sandbox.js 里刻意用 env: {} 起的隔离
     相反。这里改成白名单，只传 PATH/LANG/JAVA_HOME 一类必需项。
  2. 超时靠 proc.wait(timeout)，kill 后不再 join 读线程，日志可能丢尾部。
     现在 kill → wait → join，超时信息里带上最后几行输出。
  3. 失败只回 exit code 与 18 行尾巴。现在包成 ApkError，带 code=command_failed。
"""

import hashlib
import os
import subprocess
import threading

from .config import ENV_ALLOWLIST, REQUIRED_JARS, TOOL_TIMEOUT
from .errors import ApkError
from .jobs import job_log


def _clean_env():
    env = {k: os.environ[k] for k in ENV_ALLOWLIST if k in os.environ}
    env.setdefault("PATH", "/usr/local/bin:/usr/bin:/bin")
    env.setdefault("LC_ALL", "C.UTF-8")
    env.setdefault("JAVA_TOOL_OPTIONS", "-Xmx512m")
    return env


class CommandRunner:
    def __init__(self, jars=REQUIRED_JARS, timeout=TOOL_TIMEOUT, env=None):
        self.jars = tuple(jars)
        self.timeout = timeout
        self._env = env
        # 单机 2 GB，JVM 一律串行，避免两个大 APK 同时解包把内存打满
        self._java_lock = threading.Lock()

    def env(self):
        return dict(self._env) if self._env is not None else _clean_env()

    def assert_tools(self):
        missing = [jar for jar in self.jars if not os.path.isfile(jar)]
        if missing:
            raise ApkError("缺少工具包：%s" % ", ".join(missing), 503, "tool_missing")

    def run(self, job, args, cwd=None):
        self.assert_tools()
        argv = [str(x) for x in args]
        job_log(job, "$ " + " ".join(argv))
        try:
            proc = subprocess.Popen(
                argv, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                text=True, errors="replace", bufsize=1, env=self.env(),
            )
        except OSError as exc:
            raise ApkError("命令启动失败：%s" % exc, 500, "command_spawn") from exc

        def drain():
            try:
                for line in proc.stdout:
                    job_log(job, line)
            except Exception:
                pass

        reader = threading.Thread(target=drain, daemon=True, name="apk-cmd-log")
        reader.start()
        try:
            code = proc.wait(timeout=self.timeout)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
            reader.join(timeout=3)
            tail = (job.get("log") or "").strip().splitlines()[-5:]
            raise ApkError(
                "命令超过 %d 秒未完成，已终止" % self.timeout, 504, "command_timeout",
                detail="\n".join(tail) or None,
            )
        reader.join(timeout=3)
        if code != 0:
            tail = (job.get("log") or "").strip().splitlines()[-18:]
            raise ApkError("命令失败（exit %s）\n%s" % (code, "\n".join(tail)), 500, "command_failed")
        return code

    def java(self, job, jar, *args):
        with self._java_lock:
            return self.run(job, ["java", "-Xmx512m", "-jar", jar, *args])


runner = CommandRunner()


def artifact(job, apk_id, rel, path):
    """产物描述：相对路径、文件名、字节数、SHA-256。写入 job 日志方便追溯。"""
    st = os.stat(path)
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            digest.update(chunk)
    info = {
        "path": rel,
        "name": os.path.basename(path),
        "size": st.st_size,
        "sha256": digest.hexdigest(),
    }
    job_log(job, "artifact %s %d bytes %s" % (rel, st.st_size, info["sha256"][:16]))
    return info


def run_cmd(job, args, cwd=None):
    return runner.run(job, args, cwd)


def java(job, jar, *args):
    return runner.java(job, jar, *args)
