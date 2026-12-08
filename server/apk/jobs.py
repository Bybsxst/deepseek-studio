"""后台任务表。

改造前的实现是一个模块级 dict：按插入顺序砍掉第 81 条，按字典序保留最近
提交的 80 项；成功的任务永不按时间过期，一个卡住的 JVM 也会把同 APK 的
后续任务一直挡在 409 后面。这里保留旧语义中正确的部分（同一 APK 串行、
日志尾部截断），把容量与超时改成显式配置，并补上 TTL 回收与 dispose。
"""

import threading
import time
import uuid

from .config import JOB_TTL, MAX_JOBS
from .errors import ApkError

QUEUED = "queued"
RUNNING = "running"
OK = "ok"
ERROR = "error"
CANCELLED = "cancelled"
LIVE = (QUEUED, RUNNING)

LOG_LIMIT = 160_000
LOG_KEEP = 150_000


class JobRegistry:
    def __init__(self, max_jobs=MAX_JOBS, ttl=JOB_TTL):
        self._jobs = {}
        self._lock = threading.Lock()
        self._work_locks = {}
        self._work_guard = threading.Lock()
        self._stopped = False
        self.max_jobs = max_jobs
        self.ttl = ttl

    # ------------------------------------------------------------ 生命周期

    def work_lock(self, apk_id):
        """每个 APK 一把锁：同一包同时只跑一个 java 任务，避免 /opt/ds-apk/work 打架。"""
        with self._work_guard:
            return self._work_locks.setdefault(apk_id, threading.Lock())

    def new(self, apk_id, action, fn):
        if self._stopped:
            raise ApkError("服务正在关闭，请稍后重试", 503, "shutting_down")
        with self._lock:
            for job in self._jobs.values():
                if job["apkId"] == apk_id and job["status"] in LIVE:
                    raise ApkError("这个 APK 已有任务在运行，请等待完成", 409, "job_busy")
            self._evict_locked()
            job = {
                "id": "job-" + uuid.uuid4().hex[:12],
                "apkId": apk_id,
                "action": action,
                "status": QUEUED,
                "log": "",
                "result": None,
                "error": None,
                "createdAt": time.time(),
                "startedAt": None,
                "endedAt": None,
            }
            self._jobs[job["id"]] = job
        thread = threading.Thread(target=self._run, args=(job, fn), daemon=True,
                                  name="apk-%s-%s" % (action, apk_id[-6:]))
        thread.start()
        return self.public(job)

    def _evict_locked(self):
        if len(self._jobs) < self.max_jobs:
            return
        now = time.time()
        dead = [jid for jid, j in self._jobs.items()
                if j["status"] not in LIVE and (now - (j["endedAt"] or j["createdAt"])) > self.ttl]
        for jid in dead:
            self._jobs.pop(jid, None)
        # 仍然超容量：先丢最早结束的，live 任务一条都不动
        if len(self._jobs) >= self.max_jobs:
            finished = sorted(
                (jid for jid, j in self._jobs.items() if j["status"] not in LIVE),
                key=lambda jid: self._jobs[jid]["endedAt"] or 0,
            )
            while finished and len(self._jobs) >= self.max_jobs:
                self._jobs.pop(finished.pop(0), None)

    def _run(self, job, fn):
        with self.work_lock(job["apkId"]):
            with self._lock:
                if job["status"] == CANCELLED:
                    return
                job["status"] = RUNNING
                job["startedAt"] = time.time()
            self.log(job, "▶ %s 开始" % job["action"])
            try:
                result = fn(job) or {}
                with self._lock:
                    job["result"] = result
                    job["status"] = OK
                    job["endedAt"] = time.time()
                self.log(job, "✓ 完成")
            except Exception as exc:
                with self._lock:
                    job["error"] = str(exc)
                    job["status"] = ERROR
                    job["endedAt"] = time.time()
                self.log(job, "✗ " + str(exc))

    # ---------------------------------------------------------------- 读写

    def log(self, job, line):
        if not line:
            return
        text = str(line).rstrip("\n")
        with self._lock:
            merged = (job.get("log") or "") + text + "\n"
            job["log"] = merged[-LOG_KEEP:] if len(merged) > LOG_LIMIT else merged

    def public(self, job):
        return {
            "job": job["id"],
            "id": job["apkId"],
            "action": job["action"],
            "status": job["status"],
            "log": job.get("log") or "",
            "result": job.get("result"),
            "error": job.get("error"),
            "startedAt": job.get("startedAt"),
            "endedAt": job.get("endedAt"),
        }

    def get(self, job_id):
        with self._lock:
            job = self._jobs.get(str(job_id or ""))
        if not job:
            raise ApkError("任务不存在或已过期", 404, "job_not_found")
        return self.public(job)

    def last_for(self, apk_id):
        """该 APK 最近一次任务（含已结束），用于工作区状态展示。"""
        with self._lock:
            for job in reversed(list(self._jobs.values())):
                if job["apkId"] == apk_id:
                    return self.public(job)
        return None

    def stats(self):
        with self._lock:
            counts = {}
            for job in self._jobs.values():
                counts[job["status"]] = counts.get(job["status"], 0) + 1
        return {"total": sum(counts.values()), "byStatus": counts,
                "max": self.max_jobs, "ttl": self.ttl}

    def sweep(self):
        """回收过期终态任务；由后台线程按分钟调用。"""
        cutoff = time.time() - self.ttl
        with self._lock:
            dead = [jid for jid, j in self._jobs.items()
                    if j["status"] not in LIVE and (j["endedAt"] or j["createdAt"]) < cutoff]
            for jid in dead:
                self._jobs.pop(jid, None)
        return len(dead)

    def dispose(self):
        """进程退出时标记未完成任务。JVM 子进程由各自超时收尾，这里只改状态。"""
        with self._lock:
            self._stopped = True
            for job in self._jobs.values():
                if job["status"] in LIVE:
                    job["status"] = CANCELLED
                    job["endedAt"] = time.time()
                    job["error"] = job.get("error") or "服务关闭，任务已取消"


registry = JobRegistry()


def new_job(apk_id, action, fn):
    return registry.new(apk_id, action, fn)


def job_log(job, line):
    return registry.log(job, line)


def get_job(job_id):
    return registry.get(job_id)
