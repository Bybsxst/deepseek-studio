"""静态分析：Manifest、组件、证书、Dex 统计、安全体检与报告生成。

全部基于 androguard，不执行 APK 代码。"""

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
from androguard.core.apk import APK
from androguard.core.dex import DEX
from androguard.core.axml import AXMLPrinter

from .config import CACHE_DIR, DANGEROUS_PERMS, SECRET_PATTERNS
from .store import apk_for, analysis_cache



def android_attr(el, name, default=None):
    return el.get("{http://schemas.android.com/apk/res/android}" + name, default)


def full_name(pkg, name):
    if not name:
        return name
    if name.startswith("."):
        return pkg + name
    if "." not in name:
        return pkg + "." + name
    return name


def manifest_root(a):
    return a.get_android_manifest_xml()


def manifest_xml(a):
    root = manifest_root(a)
    if root is None:
        return ""
    return ET.tostring(root, encoding="unicode", pretty_print=True)


def app_element(root):
    if root is None:
        return None
    return root.find("application")


def collect_components(a, root):
    pkg = a.get_package() or ""
    app = app_element(root)
    out = {"activities": [], "services": [], "receivers": [], "providers": []}
    if app is None:
        return out
    tags = {
        "activity": "activities",
        "activity-alias": "activities",
        "service": "services",
        "receiver": "receivers",
        "provider": "providers",
    }
    for tag, bucket in tags.items():
        for el in app.findall(tag):
            name = full_name(pkg, android_attr(el, "name"))
            item = {
                "name": name,
                "exported": android_attr(el, "exported"),
                "permission": android_attr(el, "permission"),
                "enabled": android_attr(el, "enabled"),
                "process": android_attr(el, "process"),
            }
            if tag == "provider":
                item["authorities"] = android_attr(el, "authorities")
                item["grantUriPermissions"] = android_attr(el, "grantUriPermissions")
            actions = []
            for f in el.findall("intent-filter"):
                for act in f.findall("action"):
                    n = android_attr(act, "name")
                    if n:
                        actions.append(n)
            item["actions"] = actions
            if tag == "activity-alias":
                item["targetActivity"] = android_attr(el, "targetActivity")
            out[bucket].append(item)
    return out


def cert_info(a):
    certs = []
    try:
        for c in a.get_certificates():
            der = c.dump()
            subject = ""
            issuer = ""
            try:
                subject = c.subject.human_friendly
            except Exception:
                pass
            try:
                issuer = c.issuer.human_friendly
            except Exception:
                pass
            certs.append(
                {
                    "sha256": hashlib.sha256(der).hexdigest(),
                    "sha1": hashlib.sha1(der).hexdigest(),
                    "md5": hashlib.md5(der).hexdigest(),
                    "subject": subject,
                    "issuer": issuer,
                    "serial": str(c.serial_number),
                    "valid_from": str(getattr(c, "not_valid_before", "")),
                    "valid_to": str(getattr(c, "not_valid_after", "")),
                }
            )
    except Exception as e:
        certs.append({"error": str(e)})
    return certs


def zip_entries(path):
    out = []
    with zipfile.ZipFile(path) as z:
        for info in z.infolist():
            name = info.filename
            low = name.lower()
            if low.endswith(".dex"):
                kind = "dex"
            elif low.endswith(".so"):
                kind = "native"
            elif low.endswith(".xml"):
                kind = "xml"
            elif low.endswith(".arsc"):
                kind = "resources"
            elif low.startswith("assets/"):
                kind = "asset"
            elif low.startswith("lib/"):
                kind = "lib"
            elif low.startswith("meta-inf/"):
                kind = "signature"
            else:
                kind = "other"
            out.append(
                {
                    "path": name,
                    "size": info.file_size,
                    "compressed": info.compress_size,
                    "kind": kind,
                }
            )
    return out


def dex_stats(a):
    classes = 0
    strings = 0
    methods = 0
    urls = []
    secrets = []
    seen_urls = set()
    dex_list = list(a.get_all_dex())
    for raw in dex_list:
        try:
            d = DEX(raw)
            for c in d.get_classes():
                classes += 1
                try:
                    methods += len(list(c.get_methods()))
                except Exception:
                    pass
            for text in d.get_strings():
                if not text:
                    continue
                strings += 1
                if len(text) < 300 and (text.startswith(("http://", "https://", "ws://", "wss://"))):
                    if text not in seen_urls and len(urls) < 80:
                        seen_urls.add(text)
                        urls.append(text)
                if text and len(text) <= 500 and len(secrets) < 30:
                    for pat, label in SECRET_PATTERNS:
                        m = pat.search(text)
                        if m:
                            secrets.append({"type": label, "sample": text[:120]})
                            break
        except Exception:
            continue
    return {
        "count": len(dex_list), "classes": classes, "methods": methods,
        "strings": strings, "urls": urls, "secrets": secrets,
    }


def permissions_of(apk):
    """APK 申请的权限（排序后）。

    androguard 的 get_permissions() 返回 set，迭代顺序随进程哈希种子变化，
    同一个包在不同进程里分析出的权限顺序不同。报告要能逐字节复现，这里统一排序。
    """
    return sorted(apk.get_permissions() or [])


def scan_security(a, root, comps, files, dex):
    perms = permissions_of(a)
    dangerous = [{"permission": p, "label": DANGEROUS_PERMS[p]} for p in perms if p in DANGEROUS_PERMS]
    exported = []
    for kind, items in comps.items():
        for it in items:
            exp = it.get("exported")
            if exp == "true" or (exp is None and kind == "providers"):
                exported.append(
                    {
                        "type": kind,
                        "name": it.get("name"),
                        "permission": it.get("permission"),
                        "actions": it.get("actions", [])[:4],
                    }
                )
    app = app_element(root)
    flags = {}
    if app is not None:
        for key in ("debuggable", "allowBackup", "usesCleartextTraffic", "networkSecurityConfig", "extractNativeLibs"):
            v = android_attr(app, key)
            if v is not None:
                flags[key] = v
    urls = dex.get("urls", [])
    secrets = dex.get("secrets", [])
    native = [f["path"] for f in files if f["kind"] == "native"]
    return {
        "dangerousPermissions": dangerous,
        "exportedComponents": exported,
        "manifestFlags": flags,
        "urls": urls,
        "hardcodedSecrets": secrets,
        "nativeLibs": native,
        "signed": {
            "v1": bool(a.is_signed_v1()),
            "v2": bool(a.is_signed_v2()),
            "v3": bool(a.is_signed_v3()),
        },
    }


def analyze_uncached(path):
    a = apk_for(path)
    root = manifest_root(a)
    comps = collect_components(a, root)
    files = zip_entries(path)
    st = os.stat(path)
    dex = dex_stats(a)
    pkg = a.get_package() or ""
    app = app_element(root)
    main = a.get_main_activity()
    perms = permissions_of(a)
    declared = []
    try:
        declared = a.get_declared_permissions() or []
    except Exception:
        pass
    features = []
    try:
        features = sorted(a.get_features() or [])
    except Exception:
        pass
    certs = cert_info(a)
    security = scan_security(a, root, comps, files, dex)
    summary = {
        "package": pkg,
        "label": a.get_app_name() or "",
        "versionName": a.get_androidversion_name() or "",
        "versionCode": a.get_androidversion_code() or "",
        "minSdk": a.get_min_sdk_version() or "",
        "targetSdk": a.get_target_sdk_version() or "",
        "compileSdk": android_attr(root, "compileSdkVersion") if root is not None else "",
        "mainActivity": main or "",
        "size": st.st_size,
        "sha256": hashlib.sha256(open(path, "rb").read()).hexdigest(),
        "md5": hashlib.md5(open(path, "rb").read()).hexdigest(),
        "fileCount": len(files),
        "dex": dex,
        "permissions": perms,
        "declaredPermissions": [p for p in declared][:200],
        "features": features,
        "components": {
            k: len(v) for k, v in comps.items()
        },
        "certificates": certs,
        "security": security,
        "debuggable": android_attr(app, "debuggable") if app is not None else None,
        "allowBackup": android_attr(app, "allowBackup") if app is not None else None,
    }
    detail = {
        "path": path,
        "summary": summary,
        "manifest": manifest_xml(a),
        "componentList": comps,
        "files": files,
    }
    try:
        os.makedirs(CACHE_DIR, exist_ok=True)
        with open(os.path.join(CACHE_DIR, summary["sha256"] + ".json"), "w", encoding="utf-8") as f:
            json.dump(detail, f, ensure_ascii=False)
    except Exception:
        pass
    return detail


def analyze(path):
    """完整分析，命中缓存直接返回。key 含 mtime 与大小，改包后自动失效。"""
    st = os.stat(path)
    key = (path, st.st_mtime_ns, st.st_size)
    hit = analysis_cache.get(key)
    if hit is not None:
        return hit
    return analysis_cache.put(key, analyze_uncached(path))


def fmt_bytes(n):
    try:
        n = float(n)
    except Exception:
        return "-"
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return ("%.1f %s" % (n, unit)) if unit != "B" else ("%d B" % n)
        n /= 1024.0
    return "-"


def report(path):
    detail = analyze(path)
    s = detail["summary"]
    lines = []
    lines.append("# APK 逆向分析报告")
    lines.append("")
    lines.append("## 基本信息")
    lines.append("")
    lines.append("| 项 | 值 |")
    lines.append("| --- | --- |")
    for k, label in [
        ("label", "应用名"), ("package", "包名"), ("versionName", "版本名"),
        ("versionCode", "版本号"), ("minSdk", "minSdk"), ("targetSdk", "targetSdk"),
        ("compileSdk", "compileSdk"), ("mainActivity", "入口 Activity"),
        ("size", "文件大小"), ("sha256", "SHA-256"), ("md5", "MD5"),
        ("fileCount", "文件数"),
    ]:
        v = s.get(k, "")
        if k == "size":
            v = fmt_bytes(v)
        lines.append("| %s | `%s` |" % (label, v))
    lines.append("")
    lines.append("## 签名")
    lines.append("")
    lines.append("- v1: %s / v2: %s / v3: %s" % (
        s["security"]["signed"]["v1"], s["security"]["signed"]["v2"], s["security"]["signed"]["v3"]))
    for c in s.get("certificates", []):
        if c.get("sha256"):
            lines.append("- 证书 SHA-256: `%s`" % c["sha256"])
            lines.append("  - Subject: %s" % c.get("subject", ""))
            lines.append("  - 有效期: %s ~ %s" % (c.get("valid_from", ""), c.get("valid_to", "")))
    lines.append("")
    lines.append("## 权限（%d）" % len(s.get("permissions", [])))
    lines.append("")
    dangerous = s["security"]["dangerousPermissions"]
    if dangerous:
        lines.append("敏感权限：")
        for d in dangerous:
            lines.append("- `%s` — %s" % (d["permission"], d["label"]))
    others = [p for p in s.get("permissions", []) if p not in DANGEROUS_PERMS]
    if others:
        lines.append("")
        lines.append("普通权限：")
        for p in others:
            lines.append("- `%s`" % p)
    lines.append("")
    lines.append("## 组件")
    lines.append("")
    for kind, items in detail["componentList"].items():
        lines.append("### %s（%d）" % (kind, len(items)))
        lines.append("")
        for it in items[:80]:
            exp = it.get("exported")
            flag = "导出" if exp == "true" else ("未导出" if exp == "false" else "默认")
            lines.append("- `%s`（%s%s）" % (
                it.get("name", ""), flag,
                ("，权限 " + it["permission"]) if it.get("permission") else "",
            ))
            if it.get("actions"):
                lines.append("  - actions: %s" % ", ".join(it["actions"][:5]))
        if len(items) > 80:
            lines.append("- …还有 %d 个" % (len(items) - 80))
        lines.append("")
    lines.append("## Dex")
    lines.append("")
    lines.append("- dex 文件：%d，类：%d，方法：%d，字符串：%d" % (
        s["dex"]["count"], s["dex"]["classes"], s["dex"]["methods"], s["dex"]["strings"]))
    lines.append("")
    lines.append("## 文件树（前 120）")
    lines.append("")
    for f in detail["files"][:120]:
        lines.append("- `%s` · %s · %s" % (f["path"], f["kind"], fmt_bytes(f["size"])))
    if len(detail["files"]) > 120:
        lines.append("- …还有 %d 个文件" % (len(detail["files"]) - 120))
    lines.append("")
    lines.append("## 安全体检")
    lines.append("")
    lines.append("- 导出组件：%d 个" % len(s["security"]["exportedComponents"]))
    for e in s["security"]["exportedComponents"][:40]:
        lines.append("  - %s `%s`%s" % (
            e["type"], e["name"],
            ("，权限 " + e["permission"]) if e.get("permission") else "，无权限保护",
        ))
    flags = s["security"]["manifestFlags"]
    lines.append("- Manifest 标记：%s" % (", ".join("%s=%s" % (k, v) for k, v in flags.items()) or "无"))
    lines.append("- 硬编码 URL：%d 条（展示前 20）" % len(s["security"]["urls"]))
    for u in s["security"]["urls"][:20]:
        lines.append("  - `%s`" % u)
    if s["security"]["hardcodedSecrets"]:
        lines.append("- 疑似硬编码密钥：%d 条" % len(s["security"]["hardcodedSecrets"]))
        for x in s["security"]["hardcodedSecrets"][:10]:
            lines.append("  - %s：`%s`" % (x["type"], x["sample"]))
    lines.append("")
    lines.append("> 本报告由本站 APK MCP 静态分析生成；未执行动态沙箱、未重打包、未修改 APK。")
    return "\n".join(lines)
