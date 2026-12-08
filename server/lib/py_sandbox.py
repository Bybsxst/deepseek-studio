#!/usr/bin/env python3
"""Python 低危代码执行器（隔离子进程内运行）。

从 stdin 读取源码，做静态安全检查后执行，最后输出一行 JSON：
    {"ok": bool, "blocked": reason?, "output": str, "result": str?, "error": str?}

安全边界（尽力而为，不是内核级沙箱）：
- 只允许纯计算：白名单模块、白名单内置函数
- 禁止文件、网络、子进程、反射（__dunder__）、open/eval/exec/compile
- 子进程设 RLIMIT_AS / RLIMIT_CPU / RLIMIT_NOFILE / RLIMIT_FSIZE
"""

import ast
import builtins
import io
import json
import resource
import sys
import traceback

MAX_OUTPUT = 8000
MAX_STEPS = 3_000_000

ALLOWED_MODULES = {
    "math", "cmath", "random", "statistics", "json", "re", "datetime",
    "itertools", "functools", "collections", "decimal", "fractions",
    "string", "textwrap", "heapq", "bisect", "operator", "unicodedata",
    "hashlib", "base64", "uuid", "time", "calendar", "secrets",
}

SAFE_BUILTINS = {
    "abs": abs, "all": all, "any": any, "ascii": ascii, "bin": bin,
    "bool": bool, "bytearray": bytearray, "bytes": bytes, "chr": chr,
    "complex": complex, "dict": dict, "divmod": divmod, "enumerate": enumerate,
    "filter": filter, "float": float, "format": format, "frozenset": frozenset,
    "hash": hash, "hex": hex, "int": int, "isinstance": isinstance,
    "issubclass": issubclass, "iter": iter, "len": len, "list": list,
    "map": map, "max": max, "min": min, "next": next, "oct": oct, "ord": ord,
    "pow": pow, "print": print, "range": range, "repr": repr,
    "reversed": reversed, "round": round, "set": set, "slice": slice,
    "sorted": sorted, "str": str, "sum": sum, "tuple": tuple, "type": type,
    "zip": zip,
}

SAFE_EXCEPTIONS = {
    name: getattr(builtins, name)
    for name in [
        "Exception", "BaseException", "ValueError", "TypeError", "KeyError",
        "IndexError", "ZeroDivisionError", "ArithmeticError", "StopIteration",
        "AssertionError", "RuntimeError", "OverflowError", "AttributeError",
        "LookupError", "NameError",
    ]
}

DANGEROUS_NAMES = {
    "open", "eval", "exec", "compile", "input", "help", "breakpoint",
    "globals", "locals", "vars", "dir", "getattr", "setattr", "delattr",
    "memoryview", "super", "object", "__import__", "__builtins__",
    "exit", "quit", "copyright", "credits", "license",
}


def limit_resources():
    try:
        resource.setrlimit(resource.RLIMIT_AS, (256 * 1024 * 1024, 256 * 1024 * 1024))
    except (ValueError, OSError):
        pass
    try:
        resource.setrlimit(resource.RLIMIT_CPU, (5, 5))
    except (ValueError, OSError):
        pass
    try:
        resource.setrlimit(resource.RLIMIT_NOFILE, (48, 48))
    except (ValueError, OSError):
        pass
    try:
        resource.setrlimit(resource.RLIMIT_FSIZE, (1024 * 1024, 1024 * 1024))
    except (ValueError, OSError):
        pass


def _safe_import(name, globals=None, locals=None, fromlist=(), level=0):  # noqa: A002
    root = name.split(".")[0]
    if root not in ALLOWED_MODULES:
        raise ImportError(f"不允许导入模块 {root}")
    return builtins.__import__(name, globals, locals, fromlist, level)


class _Budget:
    """粗略限制执行步数，避免长时间占用 CPU。"""

    def __init__(self, limit):
        self.left = limit

    def tick(self):
        self.left -= 1
        if self.left <= 0:
            raise RuntimeError("执行步数超出限制")


def check(node, budget):
    for child in ast.walk(node):
        budget.tick()
        if isinstance(child, (ast.Import, ast.ImportFrom)):
            names = [a.name.split(".")[0] for a in child.names] if isinstance(child, ast.Import) else \
                [(child.module or "").split(".")[0]]
            for name in names:
                if name not in ALLOWED_MODULES:
                    return f"不允许导入模块 {name}"
        if isinstance(child, ast.Attribute) and child.attr.startswith("_"):
            return f"不允许访问私有属性 {child.attr}"
        if isinstance(child, ast.Name) and child.id in DANGEROUS_NAMES:
            return f"不允许使用 {child.id}"
        if isinstance(child, ast.Call):
            fn = child.func
            fname = getattr(fn, "id", None) or getattr(fn, "attr", None)
            if fname in DANGEROUS_NAMES:
                return f"不允许调用 {fname}"
    return None


def run_source(source):
    try:
        tree = ast.parse(source)
    except SyntaxError as e:
        return {"ok": False, "error": f"语法错误：{e.msg} (line {e.lineno})"}

    reason = check(tree, _Budget(MAX_STEPS))
    if reason:
        return {"ok": False, "blocked": reason, "error": f"未自动执行：{reason}"}

    safe_globals = {
        "__builtins__": {**SAFE_BUILTINS, **SAFE_EXCEPTIONS, "__import__": _safe_import},
        "__name__": "__main__",
    }
    buffer = io.StringIO()
    result_repr = None
    try:
        body = tree.body
        last_expr = None
        if body and isinstance(body[-1], ast.Expr):
            last_expr = body.pop()
        exec(compile(tree, "<code>", "exec"), safe_globals)
        if last_expr is not None:
            value = eval(compile(ast.Expression(last_expr.value), "<code>", "eval"), safe_globals)
            if value is not None:
                result_repr = repr(value)
    except BaseException as e:  # noqa: BLE001
        tb = traceback.format_exc(limit=2).strip().splitlines()
        return {
            "ok": False,
            "output": buffer.getvalue()[:MAX_OUTPUT],
            "error": f"{type(e).__name__}: {e}" + ("\n" + tb[-1] if tb else ""),
        }
    finally:
        # print 输出
        pass

    return {
        "ok": True,
        "output": buffer.getvalue()[:MAX_OUTPUT],
        "result": (result_repr or "")[:MAX_OUTPUT] or None,
    }


def main():
    limit_resources()
    source = sys.stdin.read()
    if len(source) > 20000:
        print(json.dumps({"ok": False, "error": "代码过长"}))
        return

    real_stdout = sys.stdout
    captured = io.StringIO()
    sys.stdout = captured
    try:
        payload = run_source(source)
    finally:
        sys.stdout = real_stdout
    if not payload.get("output"):
        payload["output"] = captured.getvalue()[:MAX_OUTPUT]
    sys.stdout.write(json.dumps(payload, ensure_ascii=False))
    sys.stdout.flush()


if __name__ == "__main__":
    main()
