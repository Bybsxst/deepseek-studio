"""改包流水线：迁移 → 解码 → 合并 → 补丁 → 构建 → 签名 → 验签。"""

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

from .exec import artifact, java, job_log

from .config import APKEDITOR_JAR, APKTOOL_JAR, SIGNER_JAR
from .store import check_id, original_for
from .workspace import dir_stats, safe_rel, safe_zip_name



def migrate_paths(value):
    if value is None:
        return []
    if isinstance(value, str):
        items = value.replace(",", "\n").splitlines()
    elif isinstance(value, list):
        items = value
    else:
        raise ValueError("paths 必须是字符串或数组")
    out = []
    for item in items:
        rel = str(item or "").replace("\\", "/").strip()
        if not rel:
            continue
        if rel.startswith("decoded/"):
            rel = rel[len("decoded/"):]
        rel = rel.strip("/")
        if rel:
            out.append(rel)
    return out


def do_migrate(job, aid, source_id, paths, dest="", overwrite=True):
    """把另一个项目/APK 的 decoded/ 文件或目录复制到当前 APK 的 decoded/。"""
    source_id = check_id(source_id)
    if source_id == aid:
        raise ValueError("源 APK 和目标 APK 不能是同一个")
    src_root = safe_rel(source_id, "decoded")
    if not os.path.isdir(src_root):
        raise RuntimeError("源 APK 还没有解包；先对源 APK 执行解包")
    dst_root = safe_rel(aid, "decoded")
    if not os.path.isdir(dst_root):
        raise RuntimeError("目标 APK 还没有解包；先对目标 APK 执行解包")
    wanted = migrate_paths(paths)
    if not wanted:
        raise ValueError("至少给一个要迁移的路径")
    dest_raw = str(dest or "").replace("\\", "/").strip()
    dest_is_dir = dest_raw.endswith("/")
    dest_rel = dest_raw.strip("/")
    if dest_rel.startswith("decoded/"):
        dest_rel = dest_rel[len("decoded/"):].strip("/")

    copied = 0
    skipped = 0
    total_bytes = 0
    items = []

    def copy_one(src_path, target_rel):
        nonlocal copied, skipped, total_bytes
        if os.path.islink(src_path):
            skipped += 1
            return
        target_rel = target_rel.replace("\\", "/").strip("/")
        dst_path = safe_rel(aid, "decoded/" + target_rel)
        os.makedirs(os.path.dirname(dst_path), exist_ok=True)
        if os.path.exists(dst_path) and not overwrite:
            skipped += 1
            return
        shutil.copy2(src_path, dst_path)
        size = os.path.getsize(dst_path)
        copied += 1
        total_bytes += size
        if len(items) < 200:
            items.append({"from": os.path.relpath(src_path, src_root).replace(os.sep, "/"),
                          "to": target_rel, "size": size})

    for rel in wanted:
        src_path = safe_rel(source_id, "decoded/" + rel, True)
        if os.path.isdir(src_path):
            base_rel = os.path.relpath(src_path, src_root).replace(os.sep, "/")
            for root, dirs, names in os.walk(src_path):
                dirs[:] = [d for d in dirs if not d.startswith(".")]
                for name in names:
                    if name.endswith(".bak") or ".tmp-" in name:
                        continue
                    f = os.path.join(root, name)
                    rel_in_dir = os.path.relpath(f, src_path).replace(os.sep, "/")
                    if dest_rel:
                        target_rel = dest_rel + "/" + rel_in_dir
                    else:
                        target_rel = base_rel + "/" + rel_in_dir
                    copy_one(f, target_rel)
                    if copied >= 20000:
                        raise RuntimeError("单次迁移文件过多（上限 20000），请缩小目录范围")
            job_log(job, "复制目录 %s → %s" % (rel, dest_rel or base_rel))
        else:
            if dest_rel:
                if dest_is_dir or len(wanted) > 1:
                    target_rel = dest_rel.rstrip("/") + "/" + os.path.basename(src_path)
                else:
                    target_rel = dest_rel
            else:
                target_rel = rel
            copy_one(src_path, target_rel)
            job_log(job, "复制文件 %s → %s" % (rel, target_rel))

    job_log(job, "迁移完成：复制 %d 个文件，跳过 %d 个，共 %d 字节" % (copied, skipped, total_bytes))
    return {
        "source": source_id,
        "copied": copied,
        "skipped": skipped,
        "bytes": total_bytes,
        "dest": dest_rel,
        "items": items,
    }


def do_decode(job, aid, force=False):
    src = original_for(aid)
    if not src.lower().endswith((".apk", ".xapk", ".apkm", ".apks")):
        raise RuntimeError("只有 APK / XAPK / APKM / APKS 可以反编译")
    out = safe_rel(aid, "decoded")
    if os.path.exists(out):
        if not force:
            raise RuntimeError("已经解包过；要重新解包请勾选覆盖")
        shutil.rmtree(out)
    job_log(job, "解包 %s → decoded/" % os.path.basename(src))
    java(job, APKTOOL_JAR, "d", "-f", "-o", out, src)
    if not os.path.isfile(os.path.join(out, "AndroidManifest.xml")):
        raise RuntimeError("解包完成但没有找到 AndroidManifest.xml")
    files, size = dir_stats(out)
    return {"decoded": "decoded", "files": files, "size": size}


def do_build(job, aid):
    src = safe_rel(aid, "decoded", True)
    if not os.path.isfile(os.path.join(src, "AndroidManifest.xml")):
        raise RuntimeError("decoded/ 下没有 AndroidManifest.xml，请先解包")
    outdir = safe_rel(aid, "build")
    os.makedirs(outdir, exist_ok=True)
    out = os.path.join(outdir, "unsigned.apk")
    if os.path.exists(out):
        os.unlink(out)
    java(job, APKTOOL_JAR, "b", "-f", "-o", out, src)
    if not os.path.isfile(out):
        raise RuntimeError("重建结束但没有生成 unsigned.apk")
    return {"artifact": artifact(job, aid, "build/unsigned.apk", out)}


def verify_apk(job, aid, path):
    apksigner = shutil.which("apksigner")
    zipalign = shutil.which("zipalign")
    text = ""
    if zipalign:
        text += "== zipalign ==\n"
        text += subprocess.run(
            [zipalign, "-c", "-p", "4", path],
            capture_output=True, text=True, errors="replace",
        ).stdout
    if apksigner:
        text += "== apksigner ==\n"
        proc = subprocess.run(
            [apksigner, "verify", "--verbose", "--print-certs", path],
            capture_output=True, text=True, errors="replace",
        )
        text += proc.stdout + proc.stderr
    return text.strip()


def do_sign(job, aid, source="build/unsigned.apk"):
    src = safe_rel(aid, source, True)
    outdir = safe_rel(aid, "build/signed")
    if os.path.isdir(outdir):
        shutil.rmtree(outdir)
    os.makedirs(outdir)
    java(job, SIGNER_JAR, "-a", src, "-o", outdir, "--allowResign")
    candidates = [
        os.path.join(outdir, n) for n in os.listdir(outdir)
        if n.lower().endswith(".apk")
    ]
    if not candidates:
        raise RuntimeError("签名完成但没有找到输出 APK")
    newest = max(candidates, key=os.path.getmtime)
    signed = os.path.join(safe_rel(aid, "build"), "signed.apk")
    if os.path.abspath(newest) != os.path.abspath(signed):
        os.replace(newest, signed)
    for name in os.listdir(outdir):
        try:
            os.unlink(os.path.join(outdir, name))
        except OSError:
            pass
    verify = verify_apk(job, aid, signed)
    job_log(job, verify)
    return {
        "artifact": artifact(job, aid, "build/signed.apk", signed),
        "verify": verify,
    }


def do_verify(job, aid, rel="build/signed.apk"):
    if not os.path.exists(safe_rel(aid, rel)):
        if os.path.exists(safe_rel(aid, "build/unsigned.apk")):
            rel = "build/unsigned.apk"
        else:
            raise RuntimeError("没有可验签的 APK，请先重建/签名")
    path = safe_rel(aid, rel, True)
    text = verify_apk(job, aid, path)
    return {"path": rel, "verify": text}


def zip_entry_list(path, limit=3000):
    items = []
    with zipfile.ZipFile(path) as z:
        for info in z.infolist()[:limit]:
            items.append({
                "name": info.filename,
                "size": info.file_size,
                "compressed": info.compress_size,
                "method": info.compress_type,
                "dir": info.is_dir(),
            })
    return items


def do_zip_extract(job, aid, force=False):
    src = original_for(aid)
    out = safe_rel(aid, "extracted")
    if os.path.exists(out):
        if not force:
            raise RuntimeError("extracted/ 已存在；要重新解压请勾选覆盖")
        shutil.rmtree(out)
    os.makedirs(out)
    count = 0
    with zipfile.ZipFile(src) as z:
        for info in z.infolist():
            name = safe_zip_name(info.filename)
            if not name:
                continue
            dest = os.path.join(out, *name.split("/"))
            if info.is_dir():
                os.makedirs(dest, exist_ok=True)
                continue
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            with z.open(info) as rf, open(dest, "wb") as wf:
                shutil.copyfileobj(rf, wf)
            count += 1
    files, size = dir_stats(out)
    return {"extracted": "extracted", "files": files, "size": size, "written": count}


def do_zip_pack(job, aid, source="extracted", name="repacked.zip"):
    src = safe_rel(aid, source, True)
    if not os.path.isdir(src):
        raise RuntimeError("打包源必须是目录")
    name = os.path.basename(str(name or "repacked.zip"))
    if not name.lower().endswith(".zip"):
        name += ".zip"
    outdir = safe_rel(aid, "build")
    os.makedirs(outdir, exist_ok=True)
    out = os.path.join(outdir, name)
    if os.path.exists(out):
        os.unlink(out)
    written = 0
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for root, dirs, names in os.walk(src):
            dirs.sort()
            for fn in sorted(names):
                if fn == ".DS_Store":
                    continue
                full = os.path.join(root, fn)
                rel = os.path.relpath(full, src).replace(os.sep, "/")
                z.write(full, rel)
                written += 1
    return {"artifact": artifact(job, aid, "build/" + name, out), "written": written}


def do_merge(job, aid):
    src = original_for(aid)
    outdir = safe_rel(aid, "build")
    os.makedirs(outdir, exist_ok=True)
    out = os.path.join(outdir, "merged.apk")
    if os.path.exists(out):
        os.unlink(out)
    java(job, APKEDITOR_JAR, "m", "-i", src, "-o", out, "-clean-meta", "-f")
    if not os.path.isfile(out):
        raise RuntimeError("合并结束但没有生成 merged.apk")
    return {"artifact": artifact(job, aid, "build/merged.apk", out)}


def do_apply_patches(job, aid, source=""):
    patch_dir = safe_rel(aid, "patches", True)
    files, _ = dir_stats(patch_dir)
    if files == 0:
        raise RuntimeError("patches/ 下还没有文件")
    if source:
        src = safe_rel(aid, source, True)
    else:
        src = original_for(aid)
    if not src.lower().endswith(".apk"):
        raise RuntimeError("直接替换条目只支持 .apk；ZIP 请用解压/重打包")
    outdir = safe_rel(aid, "build")
    os.makedirs(outdir, exist_ok=True)
    out = os.path.join(outdir, "patched.apk")
    patches = {}
    for root, _dirs, names in os.walk(patch_dir):
        for fn in names:
            full = os.path.join(root, fn)
            rel = os.path.relpath(full, patch_dir).replace(os.sep, "/")
            patches[rel] = full
    replaced = 0
    removed = 0
    with zipfile.ZipFile(src) as zin, zipfile.ZipFile(out, "w") as zout:
        for info in zin.infolist():
            name = info.filename
            if name.upper().startswith("META-INF/") and (
                name.upper().endswith((".SF", ".RSA", ".DSA", ".EC")) or name.upper() == "META-INF/MANIFEST.MF"
            ):
                removed += 1
                continue
            data = zin.read(info)
            if name in patches:
                with open(patches[name], "rb") as f:
                    data = f.read()
                patches.pop(name, None)
                replaced += 1
            zout.writestr(info, data)
        for name, full in sorted(patches.items()):
            info = zipfile.ZipInfo(name)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            with open(full, "rb") as f:
                zout.writestr(info, f.read())
    return {
        "artifact": artifact(job, aid, "build/patched.apk", out),
        "replacedOrAdded": replaced + len(patches),
        "signaturesRemoved": removed,
    }
