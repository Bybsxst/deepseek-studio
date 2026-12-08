"""解包工作区的浏览、读写、按文本/按行补丁与全局搜索。"""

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

from .jobs import registry

from .config import APKEDITOR_JAR, APKTOOL_JAR, MAX_EDIT, SIGNER_JAR, TEXT_EXT
from .store import sha256_file, work_dir



def safe_rel(aid, rel, must_exist=False):
    base = work_dir(aid)
    rel = str(rel or "").replace("\\", "/").strip()
    rel = rel.lstrip("/")
    parts = []
    for part in rel.split("/"):
        if not part or part == ".":
            continue
        if part == ".." or "\x00" in part:
            raise ValueError("路径不合法")
        parts.append(part)
    target = os.path.realpath(os.path.join(base, *parts)) if parts else base
    if not (target == base or target.startswith(base + os.sep)):
        raise ValueError("路径越界")
    if must_exist and not os.path.exists(target):
        raise ValueError("文件不存在")
    return target


def dir_stats(path):
    files = 0
    size = 0
    for root, dirs, names in os.walk(path):
        dirs[:] = [d for d in dirs if d not in (".git", "__pycache__")]
        for name in names:
            try:
                files += 1
                size += os.path.getsize(os.path.join(root, name))
            except OSError:
                pass
    return files, size


def safe_zip_name(name):
    name = str(name or "").replace("\\", "/")
    if name.startswith("/") or "\x00" in name:
        raise ValueError("压缩包条目路径不合法")
    parts = [p for p in name.split("/") if p not in ("", ".")]
    if any(p == ".." for p in parts):
        raise ValueError("压缩包包含路径穿越条目")
    return "/".join(parts)


def browse_dir(aid, sub=""):
    base = work_dir(aid)
    root = safe_rel(aid, sub, True)
    if not os.path.isdir(root):
        raise ValueError("不是目录")
    rel_root = os.path.relpath(root, base).replace(os.sep, "/")
    if rel_root == ".":
        rel_root = ""
    dirs = []
    files = []
    for name in sorted(os.listdir(root)):
        full = os.path.join(root, name)
        rel = (rel_root + "/" + name).lstrip("/")
        try:
            st = os.stat(full)
        except OSError:
            continue
        if os.path.isdir(full):
            dirs.append({"name": name, "path": rel})
        elif os.path.isfile(full):
            files.append({"name": name, "path": rel, "size": st.st_size,
                          "ext": os.path.splitext(name)[1].lower()})
    parent = rel_root.rsplit("/", 1)[0] if "/" in rel_root else ""
    return {"sub": rel_root, "parent": parent, "dirs": dirs, "files": files}


def workspace_list(aid, sub="", limit=6000):
    root = safe_rel(aid, sub, True)
    if not os.path.isdir(root):
        raise ValueError("目录不存在")
    base = work_dir(aid)
    items = []
    total = 0
    for cur, dirs, names in os.walk(root):
        dirs[:] = sorted(d for d in dirs if d not in (".git", "__pycache__"))
        for name in sorted(names):
            full = os.path.join(cur, name)
            rel = os.path.relpath(full, base).replace(os.sep, "/")
            try:
                st = os.stat(full)
            except OSError:
                continue
            total += 1
            if len(items) < limit:
                items.append({
                    "path": rel,
                    "size": st.st_size,
                    "mtime": int(st.st_mtime),
                    "ext": os.path.splitext(name)[1].lower(),
                })
    return {"items": items, "total": total, "truncated": total > len(items), "root": sub or "."}


def entry_read(aid, rel):
    path = safe_rel(aid, rel, True)
    if os.path.isdir(path):
        return workspace_list(aid, rel)
    size = os.path.getsize(path)
    sha = sha256_file(path)
    if size > MAX_EDIT:
        raise ValueError("文件超过 %d MB，请下载后用本地编辑器处理" % (MAX_EDIT // 1024 // 1024))
    with open(path, "rb") as f:
        raw = f.read()
    text = None
    binary = False
    if b"\x00" not in raw[:4096]:
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            binary = True
    else:
        binary = True
    return {
        "path": rel,
        "size": size,
        "sha256": sha,
        "binary": binary,
        "text": text,
        "base64": base64.b64encode(raw).decode("ascii") if binary else None,
    }


def entry_write(aid, rel, content, encoding="text"):
    if not rel:
        raise ValueError("缺少文件路径")
    path = safe_rel(aid, rel, False)
    if os.path.isdir(path):
        raise ValueError("目标是目录")
    if encoding == "base64":
        raw = base64.b64decode(content or "", validate=False)
    else:
        raw = (content or "").encode("utf-8")
    if len(raw) > MAX_EDIT:
        raise ValueError("内容超过 %d MB" % (MAX_EDIT // 1024 // 1024))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if os.path.exists(path):
        bak = path + ".bak"
        if not os.path.exists(bak):
            shutil.copy2(path, bak)
    tmp = path + ".tmp-" + uuid.uuid4().hex[:6]
    with open(tmp, "wb") as f:
        f.write(raw)
    os.replace(tmp, path)
    return {"path": rel, "size": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}


def entry_patch(aid, rel, find, replace, replace_all=False):
    """按精确文本替换工作区里的 Smali/XML 等源码，适合只改一两行。"""
    if not rel:
        raise ValueError("缺少文件路径")
    if find is None or find == "":
        raise ValueError("find 不能为空")
    path = safe_rel(aid, rel, True)
    if os.path.isdir(path):
        raise ValueError("目标是目录")
    size = os.path.getsize(path)
    if size > MAX_EDIT:
        raise ValueError("文件超过 %d MB，无法在网页内替换" % (MAX_EDIT // 1024 // 1024))
    try:
        text = open(path, "rb").read().decode("utf-8")
    except UnicodeDecodeError:
        raise ValueError("不是 UTF-8 文本文件，不能做文本替换")
    occurrences = text.count(find)
    if not occurrences:
        raise ValueError("没有找到要替换的内容")
    if replace_all:
        new = text.replace(find, replace or "")
    else:
        new = text.replace(find, replace or "", 1)
    if len(new.encode("utf-8")) > MAX_EDIT:
        raise ValueError("替换后内容超过 %d MB" % (MAX_EDIT // 1024 // 1024))
    entry_write(aid, rel, new, "text")
    return {
        "path": rel,
        "occurrences": occurrences,
        "replaced": occurrences if replace_all else 1,
        "size": len(new.encode("utf-8")),
        "sha256": hashlib.sha256(new.encode("utf-8")).hexdigest(),
    }


def entry_patch_lines(aid, rel, start_line, end_line, content, expected_sha=""):
    """按 1-based 行号替换一段源码，适合 AI 改 Smali 方法体。"""
    if not rel:
        raise ValueError("缺少文件路径")
    path = safe_rel(aid, rel, True)
    if os.path.isdir(path):
        raise ValueError("目标是目录")
    size = os.path.getsize(path)
    if size > MAX_EDIT:
        raise ValueError("文件超过 %d MB，无法在网页内替换" % (MAX_EDIT // 1024 // 1024))
    raw = open(path, "rb").read()
    if expected_sha and hashlib.sha256(raw).hexdigest() != expected_sha:
        raise ValueError("文件已变化，sha256 不匹配；请重新读取后再改")
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        raise ValueError("不是 UTF-8 文本文件，不能做行替换")
    start = int(start_line or 0)
    end = int(end_line or start)
    lines = text.splitlines(keepends=True)
    if start < 1 or end < start or end > len(lines):
        raise ValueError("行号超出范围：文件共 %d 行" % len(lines))
    block = content or ""
    if block and not block.endswith("\n"):
        block += "\n"
    new = "".join(lines[:start - 1]) + block + "".join(lines[end:])
    if len(new.encode("utf-8")) > MAX_EDIT:
        raise ValueError("替换后内容超过 %d MB" % (MAX_EDIT // 1024 // 1024))
    entry_write(aid, rel, new, "text")
    return {
        "path": rel, "startLine": start, "endLine": end,
        "oldLines": end - start + 1,
        "newLines": block.count("\n"),
        "size": len(new.encode("utf-8")),
        "sha256": hashlib.sha256(new.encode("utf-8")).hexdigest(),
    }


def entry_delete(aid, rel):
    path = safe_rel(aid, rel, True)
    if path == work_dir(aid):
        raise ValueError("不能删除工作目录根")
    if os.path.isdir(path):
        shutil.rmtree(path)
    else:
        os.unlink(path)
    return {"path": rel, "deleted": True}


def search_source(aid, query, sub="decoded", limit=200):
    """在工作区文本文件里做轻量全文搜索，返回路径、行号和上下文。"""
    query = str(query or "").strip()
    if not query:
        raise ValueError("搜索内容不能为空")
    if len(query) > 200:
        raise ValueError("搜索内容太长，最多 200 字符")
    limit = max(1, min(int(limit or 200), 500))
    root = safe_rel(aid, sub or "decoded", True)
    if os.path.isfile(root):
        files = [root]
    else:
        files = []
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = [d for d in dirnames if not d.startswith(".")]
            for name in filenames:
                if name.endswith(".bak") or ".tmp-" in name:
                    continue
                if not any(name.lower().endswith(e) for e in TEXT_EXT):
                    continue
                files.append(os.path.join(dirpath, name))
    matches = []
    scanned = 0
    scanned_bytes = 0
    needle = query.lower()
    for path in files:
        try:
            size = os.path.getsize(path)
        except OSError:
            continue
        if size > 2 * 1024 * 1024:
            continue
        try:
            raw = open(path, "rb").read()
            text = raw.decode("utf-8", "replace")
        except OSError:
            continue
        scanned += 1
        scanned_bytes += size
        rel = os.path.relpath(path, work_dir(aid)).replace(os.sep, "/")
        for lineno, line in enumerate(text.splitlines(), 1):
            if needle in line.lower():
                matches.append({
                    "path": rel,
                    "line": lineno,
                    "text": line.strip()[:320],
                })
                if len(matches) >= limit:
                    return {
                        "query": query, "root": sub or "decoded",
                        "matches": matches, "scannedFiles": scanned,
                        "scannedBytes": scanned_bytes, "truncated": True,
                    }
    return {
        "query": query, "root": sub or "decoded",
        "matches": matches, "scannedFiles": scanned,
        "scannedBytes": scanned_bytes, "truncated": False,
    }


def status_of(aid):
    base = work_dir(aid)
    dirs = {}
    for name in ("decoded", "build", "extracted", "patches"):
        p = os.path.join(base, name)
        if os.path.isdir(p):
            files, size = dir_stats(p)
            dirs[name] = {"files": files, "size": size}
    artifacts = []
    build = os.path.join(base, "build")
    if os.path.isdir(build):
        for name in sorted(os.listdir(build)):
            p = os.path.join(build, name)
            if os.path.isfile(p):
                artifacts.append({
                    "path": "build/" + name,
                    "name": name,
                    "size": os.path.getsize(p),
                    "sha256": sha256_file(p) if os.path.getsize(p) < 512 * 1024 * 1024 else "",
                    "mtime": int(os.path.getmtime(p)),
                })
    try:
        st = os.statvfs(base)
        disk = {"free": st.f_bavail * st.f_frsize, "total": st.f_blocks * st.f_frsize}
    except OSError:
        disk = None
    active = registry.last_for(aid)
    return {"dirs": dirs, "artifacts": artifacts, "disk": disk, "lastJob": active,
            "tools": {"java": bool(shutil.which("java")), "apksigner": bool(shutil.which("apksigner")),
                      "zipalign": bool(shutil.which("zipalign")),
                      "apkeditor": os.path.isfile(APKEDITOR_JAR), "apktool": os.path.isfile(APKTOOL_JAR),
                      "signer": os.path.isfile(SIGNER_JAR)}}
