"""APK 元数据、工作区路径与缓存。

所有对外路径都经 safe_path / safe_rel 校验，元数据与原件只读。"""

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

from androguard.core.apk import APK

from .config import APK_ID_RE, FILES_DIR, WORK_DIR


class SingleValueCache:
    """只保留最近一项的缓存。

    旧实现命中新 key 时整体 clear()，这里保留这个语义（内存恒定、不会随
    请求增长），但把容量、命中/失效计数暴露出来，便于 /health 观察。
    """

    __slots__ = ("_lock", "_key", "_value", "hits", "misses")

    def __init__(self):
        self._lock = threading.Lock()
        self._key = None
        self._value = None
        self.hits = 0
        self.misses = 0

    def get(self, key):
        with self._lock:
            if key is not None and key == self._key:
                self.hits += 1
                return self._value
            self.misses += 1
            return None

    def put(self, key, value):
        with self._lock:
            self._key = key
            self._value = value
            return value

    def clear(self):
        with self._lock:
            self._key = None
            self._value = None

    def stats(self):
        with self._lock:
            return {"hits": self.hits, "misses": self.misses, "keyed": self._key is not None}


apk_cache = SingleValueCache()
analysis_cache = SingleValueCache()



def safe_path(value):
    if not isinstance(value, str) or not value:
        raise ValueError("缺少 APK 路径")
    base = os.path.realpath(FILES_DIR)
    real = os.path.realpath(value)
    if not (real == base or real.startswith(base + os.sep)):
        raise ValueError("路径不在允许的分析目录内")
    if not os.path.isfile(real):
        raise ValueError("APK 文件不存在")
    return real


def apk_for(path):
    """返回 androguard.APK 对象；按 (路径, mtime, 大小) 缓存最近一个。"""
    st = os.stat(path)
    key = (path, st.st_mtime_ns, st.st_size)
    hit = apk_cache.get(key)
    if hit is not None:
        return hit
    return apk_cache.put(key, APK(path))


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def check_id(aid):
    if not isinstance(aid, str) or not APK_ID_RE.match(aid):
        raise ValueError("APK id 不合法")
    return aid


def meta_for(aid):
    path = os.path.join(FILES_DIR, check_id(aid) + ".json")
    with open(path, "r", encoding="utf-8") as f:
        meta = json.load(f)
    if meta.get("id") != aid:
        raise ValueError("APK 元数据不匹配")
    return meta


def original_for(aid):
    """返回该 id 的原始上传文件（.apk/.zip/.xapk/.apkm/.apks）。"""
    meta = meta_for(aid)
    name = os.path.basename(str(meta.get("file") or (aid + ".apk")))
    if name != str(meta.get("file") or (aid + ".apk")):
        raise ValueError("APK 文件名不合法")
    return safe_path(os.path.join(FILES_DIR, name))


def work_dir(aid):
    check_id(aid)
    base = os.path.realpath(WORK_DIR)
    target = os.path.join(base, aid)
    os.makedirs(target, exist_ok=True)
    real = os.path.realpath(target)
    if not (real == base or real.startswith(base + os.sep)):
        raise ValueError("工作目录不合法")
    return real
