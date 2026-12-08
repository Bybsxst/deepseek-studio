"""工作区动作表（POST /action）。

旧实现是一个 73 行、22 个分支的 if 链：每加一个动作要同时改分发、加函数、
还记得别把 job 型动作和同步型动作写混。现在每条动作自己注册，函数的返回
值就是响应体；返回 dict 的视为已经拿到结果，返回 job 公开结构的视为异步。

错误一律抛 ApkError，由 HTTP 层决定状态码（未知动作 404、路径非法 400、
任务占用 409）。
"""

import os

from .analysis import analyze
from .build import (
    do_apply_patches, do_build, do_decode, do_migrate, do_merge, do_sign,
    do_verify, do_zip_extract, do_zip_pack, verify_apk, zip_entry_list,
)
from .config import MAX_LIST
from .errors import ApkError, bad_request
from .jobs import new_job
from .store import check_id, original_for, work_dir
from .workspace import (
    browse_dir, entry_delete, entry_patch, entry_patch_lines, entry_read,
    entry_write, safe_rel, search_source, status_of, workspace_list,
)

ACTIONS = {}


def action(name):
    def register(fn):
        ACTIONS[name] = fn
        return fn
    return register


def actions():
    return sorted(ACTIONS)


# ------------------------------------------------------------------ 只读

@action("status")
def _status(aid, body):
    return status_of(aid)


@action("list")
def _list(aid, body):
    return workspace_list(aid, body.get("sub") or "", int(body.get("limit") or MAX_LIST * 30))


@action("browse")
def _browse(aid, body):
    return browse_dir(aid, body.get("sub") or "")


@action("search")
def _search(aid, body):
    return search_source(aid, body.get("query"), body.get("sub") or "decoded",
                         int(body.get("limit") or MAX_LIST))


@action("read")
def _read(aid, body):
    return entry_read(aid, body.get("path"))


@action("zip-list")
def _zip_list(aid, body):
    return {"items": zip_entry_list(original_for(aid), int(body.get("limit") or 3000))}


# ------------------------------------------------------------------ 编辑

@action("write")
def _write(aid, body):
    return entry_write(aid, body.get("path"), body.get("content"), body.get("encoding") or "text")


@action("patch-text")
def _patch_text(aid, body):
    return entry_patch(aid, body.get("path"), body.get("find"),
                       body.get("replace") or "", bool(body.get("all")))


@action("patch-lines")
def _patch_lines(aid, body):
    return entry_patch_lines(aid, body.get("path"), body.get("start"), body.get("end"),
                             body.get("content") or "", body.get("sha256") or "")


@action("delete")
def _delete(aid, body):
    return entry_delete(aid, body.get("path"))


@action("mkdir")
def _mkdir(aid, body):
    os.makedirs(safe_rel(aid, body.get("path"), False), exist_ok=True)
    return {"path": body.get("path"), "created": True}


# ------------------------------------------------------------------ 异步

def _submit(aid, name, fn):
    return new_job(aid, name, fn)


@action("decode")
def _decode(aid, body):
    return _submit(aid, "decode", lambda job: do_decode(job, aid, bool(body.get("force"))))


def _migrate_into(aid, body, job):
    return do_migrate(job, aid, body.get("source_id"), body.get("paths"),
                      body.get("dest") or "", bool(body.get("overwrite", True)))


@action("migrate")
def _migrate(aid, body):
    return _submit(aid, "migrate", lambda job: _migrate_into(aid, body, job))


@action("migrate-sign")
def _migrate_sign(aid, body):
    def run(job):
        moved = _migrate_into(aid, body, job)
        built = do_build(job, aid)
        signed = do_sign(job, aid, "build/unsigned.apk")
        return {"migrate": moved, "build": built, "sign": signed}
    return _submit(aid, "migrate-sign", run)


@action("build")
def _build(aid, body):
    return _submit(aid, "build", lambda job: do_build(job, aid))


@action("sign")
def _sign(aid, body):
    return _submit(aid, "sign", lambda job: do_sign(job, aid, body.get("source") or "build/unsigned.apk"))


@action("build-sign")
def _build_sign(aid, body):
    def run(job):
        return {"build": do_build(job, aid), "sign": do_sign(job, aid)}
    return _submit(aid, "build-sign", run)


@action("merge")
def _merge(aid, body):
    return _submit(aid, "merge", lambda job: do_merge(job, aid))


@action("merge-sign")
def _merge_sign(aid, body):
    def run(job):
        merged = do_merge(job, aid)
        return {"merge": merged, "sign": do_sign(job, aid, "build/merged.apk")}
    return _submit(aid, "merge-sign", run)


@action("apply-patches")
def _apply_patches(aid, body):
    return _submit(aid, "apply-patches", lambda job: do_apply_patches(job, aid, body.get("source") or ""))


@action("apply-patches-sign")
def _apply_patches_sign(aid, body):
    def run(job):
        patched = do_apply_patches(job, aid, body.get("source") or "")
        return {"patch": patched, "sign": do_sign(job, aid, "build/patched.apk")}
    return _submit(aid, "apply-patches-sign", run)


@action("verify")
def _verify_action(aid, body):
    return _submit(aid, "verify", lambda job: do_verify(job, aid, body.get("path") or "build/signed.apk"))


@action("zip-extract")
def _zip_extract(aid, body):
    return _submit(aid, "zip-extract", lambda job: do_zip_extract(job, aid, bool(body.get("force"))))


@action("zip-pack")
def _zip_pack(aid, body):
    return _submit(aid, "zip-pack", lambda job: do_zip_pack(
        job, aid, body.get("source") or "extracted", body.get("name") or "repacked.zip"))


def run_action(body):
    aid = check_id((body or {}).get("id"))
    name = str((body or {}).get("action") or "").strip()
    handler = ACTIONS.get(name)
    if handler is None:
        raise bad_request("未知操作：%s" % name)
    return handler(aid, body or {})
