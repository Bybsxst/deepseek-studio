"""模型可见的 apk_* 工具实现（返回纯文本）。"""

import base64
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import threading
import time
import uuid
import zipfile

from loguru import logger

import lxml.etree as ET
from androguard.core.dex import DEX
from androguard.core.axml import AXMLPrinter

from .errors import ApkError
from .store import apk_for
from .config import DANGEROUS_PERMS, MAX_LIST, MAX_TEXT, TEXT_EXT
from .analysis import analyze, cert_info, fmt_bytes, manifest_xml, permissions_of, report



def text_result(s, limit=MAX_TEXT):
    s = str(s)
    if len(s) > limit:
        return s[:limit] + "\n\n…（输出已截断，共 %d 字符）" % len(s)
    return s


def tool_info(path):
    s = analyze(path)["summary"]
    lines = [
        "应用名：%s" % s["label"],
        "包名：%s" % s["package"],
        "版本：%s (%s)" % (s["versionName"], s["versionCode"]),
        "SDK：min %s / target %s / compile %s" % (s["minSdk"], s["targetSdk"], s["compileSdk"]),
        "入口 Activity：%s" % s["mainActivity"],
        "大小：%s（%d 字节）" % (fmt_bytes(s["size"]), s["size"]),
        "SHA-256：%s" % s["sha256"],
        "文件数：%d；dex %d 个，类 %d，方法 %d，字符串 %d" % (
            s["fileCount"], s["dex"]["count"], s["dex"]["classes"], s["dex"]["methods"], s["dex"]["strings"]),
        "权限：%d；组件：activities %d / services %d / receivers %d / providers %d" % (
            len(s["permissions"]), s["components"]["activities"], s["components"]["services"],
            s["components"]["receivers"], s["components"]["providers"]),
    ]
    if s.get("certificates"):
        c = s["certificates"][0]
        lines.append("签名：v1=%s v2=%s v3=%s；证书 SHA-256 %s" % (
            s["security"]["signed"]["v1"], s["security"]["signed"]["v2"], s["security"]["signed"]["v3"],
            c.get("sha256", "-")))
    return "\n".join(lines)


def tool_manifest(a):
    return text_result(manifest_xml(a) or "Manifest 解析失败")


def tool_permissions(a):
    perms = permissions_of(a)
    lines = ["申请权限（%d）：" % len(perms)]
    for p in perms:
        lines.append("- %s%s" % (p, ("  ← " + DANGEROUS_PERMS[p]) if p in DANGEROUS_PERMS else ""))
    try:
        declared = a.get_declared_permissions() or []
        if declared:
            lines.append("")
            lines.append("自定义/声明权限（%d）：" % len(declared))
            lines.extend("- %s" % x for x in declared)
    except Exception:
        pass
    return text_result("\n".join(lines))


def tool_components(detail):
    lines = []
    for kind, items in detail["componentList"].items():
        lines.append("%s（%d）" % (kind, len(items)))
        for it in items[:MAX_LIST]:
            exp = it.get("exported")
            lines.append("- %s | exported=%s | permission=%s%s" % (
                it.get("name"), exp if exp is not None else "default",
                it.get("permission") or "-",
                (" | actions=" + ",".join(it["actions"][:5])) if it.get("actions") else "",
            ))
        if len(items) > MAX_LIST:
            lines.append("- …还有 %d 个" % (len(items) - MAX_LIST))
        lines.append("")
    return text_result("\n".join(lines))


def tool_files(detail, args):
    q = str(args.get("query") or "").lower()
    ext = str(args.get("ext") or "").lower()
    kind = str(args.get("kind") or "").lower()
    limit = min(int(args.get("limit") or MAX_LIST), 1000)
    items = detail["files"]
    if q:
        items = [f for f in items if q in f["path"].lower()]
    if ext:
        items = [f for f in items if f["path"].lower().endswith(ext if ext.startswith(".") else "." + ext)]
    if kind:
        items = [f for f in items if f["kind"] == kind]
    lines = ["匹配文件：%d（共 %d）" % (len(items), len(detail["files"]))]
    for f in items[:limit]:
        lines.append("- %s | %s | %s" % (f["path"], f["kind"], fmt_bytes(f["size"])))
    if len(items) > limit:
        lines.append("…还有 %d 个，缩小查询范围或提高 limit" % (len(items) - limit))
    return text_result("\n".join(lines))


def tool_read_file(a, detail, args):
    name = str(args.get("path") or "")
    if not name:
        return "需要 path 参数，例如 AndroidManifest.xml 或 res/layout/activity_main.xml"
    if name == "AndroidManifest.xml":
        return text_result(manifest_xml(a) or "")
    with zipfile.ZipFile(detail["path"]) as z:
        names = z.namelist()
        if name not in names:
            matches = [n for n in names if name.lower() in n.lower()]
            if len(matches) == 1:
                name = matches[0]
            else:
                return "文件不存在。相近路径：\n" + "\n".join("- " + m for m in matches[:20])
        raw = z.read(name)
    low = name.lower()
    if low.endswith(".xml"):
        try:
            printer = AXMLPrinter(raw)
            xml = printer.root
            if xml is None:
                raise ValueError("AXML 没有解析出根节点")
            return text_result(ET.tostring(xml, encoding="unicode", pretty_print=True))
        except Exception as e:
            try:
                return text_result(raw.decode("utf-8", "replace"))
            except Exception:
                return "XML 解码失败：%s" % e
    if any(low.endswith(e) for e in TEXT_EXT):
        return text_result(raw.decode("utf-8", "replace"))
    if low.endswith((".arsc", ".dex", ".so", ".png", ".jpg", ".jpeg", ".webp", ".zip", ".jar")):
        return "二进制文件：%s，%s。可用文件列表定位同目录的文本资源，或让我检查字符串/类。" % (name, fmt_bytes(len(raw)))
    return text_result(raw.decode("utf-8", "replace") if b"\x00" not in raw[:1024] else
                       ("二进制文件：%s，%s\n前 64 字节 hex：%s" % (name, fmt_bytes(len(raw)), raw[:64].hex())))


def tool_strings(a, args):
    q = str(args.get("query") or "")
    limit = min(int(args.get("limit") or 300), 2000)
    needle = q.lower()
    hits = []
    total = 0
    for raw in list(a.get_all_dex()):
        try:
            d = DEX(raw)
            for s in d.get_strings():
                if not s:
                    continue
                total += 1
                if needle and needle not in s.lower():
                    continue
                hits.append(s)
                if len(hits) >= limit:
                    break
        except Exception:
            continue
        if len(hits) >= limit:
            break
    lines = ["字符串匹配：%d 条（展示 %d）%s" % (len(hits), min(len(hits), limit), ("，查询 “%s”" % q) if q else "")]
    lines.extend("- " + h[:240] for h in hits[:limit])
    return text_result("\n".join(lines))


def tool_search_code(a, args):
    q = str(args.get("query") or "").lower()
    limit = min(int(args.get("limit") or 120), 500)
    if not q:
        return "需要 query 参数，例如 http、加密、登录、com.example"
    hits = []
    for raw in list(a.get_all_dex()):
        try:
            d = DEX(raw)
            for c in d.get_classes():
                cname = c.get_name()
                if q in cname.lower():
                    hits.append("class " + cname)
                for m in c.get_methods():
                    text = "%s->%s%s" % (cname, m.get_name(), m.get_descriptor())
                    if q in text.lower():
                        hits.append("method " + text)
                    if len(hits) >= limit:
                        break
                for f in c.get_fields():
                    text = "%s->%s %s" % (cname, f.get_name(), f.get_descriptor())
                    if q in text.lower():
                        hits.append("field " + text)
                    if len(hits) >= limit:
                        break
                if len(hits) >= limit:
                    break
        except Exception:
            continue
        if len(hits) >= limit:
            break
    return text_result("代码匹配（最多 %d 条）：\n" % limit + "\n".join("- " + h for h in hits))


def tool_class(a, args):
    name = str(args.get("name") or "")
    if not name:
        return "需要 name 参数，例如 Lcom/example/MainActivity;"
    if not name.startswith("L"):
        name = "L" + name.replace(".", "/") + ";"
    found = None
    for raw in list(a.get_all_dex()):
        try:
            d = DEX(raw)
            for c in d.get_classes():
                if c.get_name() == name:
                    found = c
                    break
                if c.get_name().lower().endswith(name.lower().lstrip("L").rstrip(";")):
                    found = c
                    break
        except Exception:
            continue
        if found:
            break
    if not found:
        return "没有找到类 %s。可以先用 apk_search_code 搜类名。" % name
    lines = ["类：%s" % found.get_name()]
    try:
        lines.append("父类：%s" % found.get_superclassname())
    except Exception:
        pass
    try:
        lines.append("接口：%s" % ", ".join(found.get_interfaces()))
    except Exception:
        pass
    try:
        lines.append("来源：%s" % found.get_source_file_name())
    except Exception:
        pass
    lines.append("")
    lines.append("方法：")
    for m in found.get_methods():
        try:
            flags = m.get_access_flags_string()
        except Exception:
            flags = ""
        lines.append("  %s %s%s" % (flags, m.get_name(), m.get_descriptor()))
    lines.append("")
    lines.append("字段：")
    for f in found.get_fields():
        try:
            flags = f.get_access_flags_string()
        except Exception:
            flags = ""
        lines.append("  %s %s %s" % (flags, f.get_name(), f.get_descriptor()))
    return text_result("\n".join(lines))


def tool_smali(a, args):
    name = str(args.get("class") or args.get("name") or "")
    needle = str(args.get("method") or "").lower()
    if not name:
        return "需要 class 参数，例如 com.example.MainActivity 或 Lcom/example/MainActivity;"
    if not name.startswith("L"):
        name = "L" + name.replace(".", "/") + ";"
    found = None
    for raw in list(a.get_all_dex()):
        try:
            d = DEX(raw)
            for c in d.get_classes():
                if c.get_name() == name or c.get_name().lower().endswith(name.lower().lstrip("L").rstrip(";")):
                    found = c
                    break
        except Exception:
            continue
        if found:
            break
    if not found:
        return "没有找到类 %s。先用 apk_search_code 定位类名。" % name
    lines = [
        ".class %s" % found.get_name(),
        ".super %s" % (found.get_superclassname() if hasattr(found, "get_superclassname") else "Ljava/lang/Object;"),
    ]
    try:
        lines.append(".source %s" % found.get_source_file_name())
    except Exception:
        pass
    lines.append("")
    count = 0
    for m in found.get_methods():
        mname = m.get_name()
        if needle and needle not in mname.lower() and needle not in str(m.get_descriptor()).lower():
            continue
        count += 1
        if count > 200:
            lines.append("; …方法超过 200 个，用 method 参数缩小范围")
            break
        try:
            flags = m.get_access_flags_string() or ""
        except Exception:
            flags = ""
        lines.append(".method %s %s%s" % (flags, mname, m.get_descriptor()))
        code = None
        try:
            code = m.get_code()
        except Exception:
            code = None
        if not code:
            lines.append("    # 无字节码（abstract/native/接口方法）")
        else:
            try:
                for ins in code.get_bc().get_instructions():
                    out = ins.get_output()
                    lines.append("    %s%s" % (ins.get_name(), (" " + out) if out else ""))
            except Exception as e:
                lines.append("    # 反汇编失败：%s" % e)
        lines.append(".end method")
        lines.append("")
    return text_result("\n".join(lines))


def tool_native(a, detail):
    libs = [f for f in detail["files"] if f["kind"] == "native"]
    lines = ["SO 库（%d）：" % len(libs)]
    for f in libs:
        lines.append("- %s | %s" % (f["path"], fmt_bytes(f["size"])))
        lines.append("  - ABI: %s" % (f["path"].split("/")[1] if "/" in f["path"] else "?"))
    return text_result("\n".join(lines))


def tool_security(path):
    s = analyze(path)["summary"]
    sec = s["security"]
    lines = ["安全体检"]
    lines.append("- 签名 v1=%s v2=%s v3=%s" % (sec["signed"]["v1"], sec["signed"]["v2"], sec["signed"]["v3"]))
    lines.append("- Manifest flags: %s" % (", ".join("%s=%s" % (k, v) for k, v in sec["manifestFlags"].items()) or "无"))
    lines.append("- 敏感权限（%d）：" % len(sec["dangerousPermissions"]))
    for d in sec["dangerousPermissions"]:
        lines.append("  - %s（%s）" % (d["permission"], d["label"]))
    lines.append("- 导出组件（%d）：" % len(sec["exportedComponents"]))
    for e in sec["exportedComponents"][:60]:
        lines.append("  - %s %s%s" % (e["type"], e["name"], ("；权限 " + e["permission"]) if e.get("permission") else "；无权限"))
    lines.append("- 硬编码 URL（%d）：" % len(sec["urls"]))
    for u in sec["urls"][:30]:
        lines.append("  - " + u)
    if sec["hardcodedSecrets"]:
        lines.append("- 疑似硬编码密钥（%d）：" % len(sec["hardcodedSecrets"]))
        for x in sec["hardcodedSecrets"][:15]:
            lines.append("  - %s：%s" % (x["type"], x["sample"]))
    return text_result("\n".join(lines))


# --------------------------------------------------------------- 工具注册表
#
# 旧 run_tool 是一条 18 分支的 if 链，先特判 4 个不需要 analyze() 的工具，
# 其余一律先跑一次完整分析。这里改成声明式表：每个工具自己声明要不要
# detail，分发只做一次查表。新增工具不用碰分发逻辑，也不怕漏分支回
# “未知工具”。

TOOLS = {}


def tool(name, needs_detail=False):
    def register(fn):
        TOOLS[name] = (needs_detail, fn)
        return fn
    return register


@tool("apk_info")
def _t_info(path, apk, args, detail):
    return tool_info(path)


@tool("apk_manifest")
def _t_manifest(path, apk, args, detail):
    return tool_manifest(apk)


@tool("apk_permissions")
def _t_permissions(path, apk, args, detail):
    return tool_permissions(apk)


@tool("apk_components", needs_detail=True)
def _t_components(path, apk, args, detail):
    return tool_components(detail)


@tool("apk_files", needs_detail=True)
def _t_files(path, apk, args, detail):
    return tool_files(detail, args)


@tool("apk_read_file", needs_detail=True)
def _t_read_file(path, apk, args, detail):
    return tool_read_file(apk, detail, args)


@tool("apk_strings", needs_detail=True)
def _t_strings(path, apk, args, detail):
    return tool_strings(apk, args)


@tool("apk_search_code", needs_detail=True)
def _t_search_code(path, apk, args, detail):
    return tool_search_code(apk, args)


@tool("apk_class", needs_detail=True)
def _t_class(path, apk, args, detail):
    return tool_class(apk, args)


@tool("apk_smali", needs_detail=True)
def _t_smali(path, apk, args, detail):
    return tool_smali(apk, args)


@tool("apk_native_libs", needs_detail=True)
def _t_native(path, apk, args, detail):
    return tool_native(apk, detail)


@tool("apk_certificates")
def _t_certificates(path, apk, args, detail):
    return text_result(json.dumps(cert_info(apk), ensure_ascii=False, indent=2))


@tool("apk_security", needs_detail=True)
def _t_security(path, apk, args, detail):
    return tool_security(path)


@tool("apk_report", needs_detail=True)
def _t_report(path, apk, args, detail):
    return report(path)


def tool_names():
    return sorted(TOOLS)


def run_tool(path, name, args):
    entry = TOOLS.get(str(name or ""))
    if entry is None:
        raise ApkError("未知工具 %s" % name, 404, "unknown_tool")
    needs_detail, fn = entry
    apk = apk_for(path)
    detail = analyze(path) if needs_detail else None
    return fn(path, apk, args or {}, detail)
