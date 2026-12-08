"""统一错误类型。

对应 HTTP 层 lib/http.js 的 sendError：每条错误带 status 与 code，
上层据此决定响应码，而不是把一切异常都压成 400。
"""


class ApkError(Exception):
    def __init__(self, message, status=400, code="bad_request", detail=None):
        super().__init__(message)
        self.status = int(status)
        self.code = code
        self.detail = detail


def not_found(message):
    return ApkError(message, 404, "not_found")


def bad_request(message):
    return ApkError(message, 400, "bad_request")


def conflict(message):
    return ApkError(message, 409, "conflict")


def too_large(message):
    return ApkError(message, 413, "too_large")


def internal(message, detail=None):
    return ApkError(message, 500, "internal", detail)


def as_error(exc):
    """把任意异常折成 ApkError，保留 status/code。"""
    if isinstance(exc, ApkError):
        return exc
    return ApkError(str(exc), 400, "bad_request")
