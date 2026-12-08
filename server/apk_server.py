#!/usr/bin/env python3
"""APK MCP 本地分析服务（入口薄壳）。

实现在 server/apk/ 包里，一个模块一件事；这里只负责把包目录放进
sys.path 并调用 serve()，因为 systemd 通过 /opt/ds-apk/apk_server.py
这个软链启动，sys.path[0] 会落在软链所在目录而不是包的真实位置。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.realpath(__file__)))

from apk.server import serve  # noqa: E402

if __name__ == "__main__":
    serve()
