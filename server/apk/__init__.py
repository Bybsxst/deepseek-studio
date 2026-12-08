"""APK 静态分析与改包服务（原 server/apk_server.py 单文件，1900 行）。

模块边界：
  config   路径、限额、环境白名单
  errors   ApkError（带 status/code）
  store    APK 元数据、工作区路径、单值缓存
  jobs     JobRegistry（容量、TTL、每包串行）
  exec     CommandRunner（env 白名单、超时、JVM 串行）
  analysis Manifest / 组件 / 证书 / Dex / 安全体检
  workspace 解包目录的浏览、读写、补丁、搜索
  build    解码 → 迁移 → 合并 → 补丁 → 构建 → 签名 → 验签
  tools    模型可见的 apk_* 工具（注册表）
  actions  POST /action 的动作（注册表）
  http_api HTTP 层与入口
"""

__all__ = ["serve"]


def __getattr__(name):
    if name == "serve":
        from .http_api import serve as _serve
        return _serve
    raise AttributeError(name)
