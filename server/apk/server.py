"""入口：python -m apk.server 或经 apk_server.py 薄壳调用。"""

from .http_api import serve

if __name__ == "__main__":
    serve()
