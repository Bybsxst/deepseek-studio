"""路径、限额与外部工具位置。

所有可调项都从环境变量读，缺省值与改造前完全一致，systemd 单元无需改动。
"""

import os
import re

SERVER_VERSION = "apk-mcp/2.0"

FILES_DIR = os.environ.get("APK_FILES_DIR", "/opt/ds-apk/files")
CACHE_DIR = os.environ.get("APK_CACHE_DIR", "/opt/ds-apk/cache")
WORK_DIR = os.environ.get("APK_WORK_DIR", "/opt/ds-apk/work")
HOST = os.environ.get("APK_HOST", "127.0.0.1")
PORT = int(os.environ.get("APK_PORT", "9023"))

TOOLS_DIR = os.environ.get("APK_TOOLS_DIR", "/opt/ds-apk/tools")
APKEDITOR_JAR = os.environ.get("APKEDITOR_JAR", os.path.join(TOOLS_DIR, "APKEditor.jar"))
APKTOOL_JAR = os.environ.get("APKTOOL_JAR", os.path.join(TOOLS_DIR, "apktool.jar"))
SIGNER_JAR = os.environ.get("APK_SIGNER_JAR", os.path.join(TOOLS_DIR, "uber-apk-signer.jar"))
REQUIRED_JARS = (APKEDITOR_JAR, APKTOOL_JAR, SIGNER_JAR)

# 单条外部命令（java -jar apktool 之类）的硬超时
TOOL_TIMEOUT = int(os.environ.get("APK_TOOL_TIMEOUT", "900"))
# 单次编辑请求体与写入文件的上限
MAX_EDIT = int(os.environ.get("APK_MAX_EDIT", "8")) * 1024 * 1024
MAX_TEXT = 120_000
MAX_LIST = 200
# 任务表容量与保留时长。旧实现只按插入顺序砍到 80 条，且永不按时间过期。
MAX_JOBS = int(os.environ.get("APK_MAX_JOBS", "200"))
JOB_TTL = int(os.environ.get("APK_JOB_TTL", "3600"))

APK_ID_RE = re.compile(r"^apk-[a-z0-9-]{8,80}$")

TEXT_EXT = {
    ".xml", ".json", ".txt", ".html", ".htm", ".js", ".css", ".properties",
    ".md", ".yaml", ".yml", ".ini", ".cfg", ".conf", ".csv", ".smali", ".java",
    ".kt", ".proto", ".graphql", ".sql", ".sh", ".bat",
}

SECRET_PATTERNS = [
    (re.compile(r"(?i)(api[_-]?key|secret|token|password)\s*[=:]\s*['\"]?([A-Za-z0-9_\-]{12,})"), "疑似硬编码密钥"),
    (re.compile(r"AIza[0-9A-Za-z_\-]{30,}"), "Google API Key"),
    (re.compile(r"sk-[A-Za-z0-9]{20,}"), "OpenAI 风格 Key"),
]

DANGEROUS_PERMS = {
    "android.permission.READ_SMS": "读取短信",
    "android.permission.RECEIVE_SMS": "接收短信",
    "android.permission.SEND_SMS": "发送短信",
    "android.permission.READ_CALL_LOG": "读取通话记录",
    "android.permission.WRITE_CALL_LOG": "写入通话记录",
    "android.permission.CALL_PHONE": "直接拨号",
    "android.permission.READ_CONTACTS": "读取联系人",
    "android.permission.WRITE_CONTACTS": "写入联系人",
    "android.permission.ACCESS_FINE_LOCATION": "精确定位",
    "android.permission.ACCESS_COARSE_LOCATION": "粗略定位",
    "android.permission.ACCESS_BACKGROUND_LOCATION": "后台定位",
    "android.permission.CAMERA": "相机",
    "android.permission.RECORD_AUDIO": "录音",
    "android.permission.READ_EXTERNAL_STORAGE": "读取外部存储",
    "android.permission.WRITE_EXTERNAL_STORAGE": "写入外部存储",
    "android.permission.MANAGE_EXTERNAL_STORAGE": "管理全部文件",
    "android.permission.READ_PHONE_STATE": "读取设备状态",
    "android.permission.READ_PHONE_NUMBERS": "读取手机号",
    "android.permission.PROCESS_OUTGOING_CALLS": "监听外拨电话",
    "android.permission.SYSTEM_ALERT_WINDOW": "悬浮窗",
    "android.permission.BIND_ACCESSIBILITY_SERVICE": "无障碍服务",
    "android.permission.REQUEST_INSTALL_PACKAGES": "安装其他应用",
    "android.permission.QUERY_ALL_PACKAGES": "读取全部已安装应用",
    "android.permission.PACKAGE_USAGE_STATS": "读取应用使用记录",
    "android.permission.BIND_DEVICE_ADMIN": "设备管理员",
    "android.permission.BIND_NOTIFICATION_LISTENER_SERVICE": "读取通知",
    "android.permission.BODY_SENSORS": "身体传感器",
    "android.permission.POST_NOTIFICATIONS": "发送通知",
}

# 外部命令只继承这些环境变量。改造前是 os.environ.copy()，会把
# DEEPSEEK_API_KEY 之类的宿主密钥交给 apktool/JVM 进程，相当于把
# sandbox.js 里已经避开的泄露面在 Python 侧重新打开。
ENV_ALLOWLIST = (
    "PATH", "LANG", "LC_ALL", "TZ", "HOME", "TMPDIR",
    "JAVA_HOME", "JAVA_TOOL_OPTIONS", "_JAVA_OPTIONS", "ANDROID_HOME",
)
