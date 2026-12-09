#!/usr/bin/env bash
# DeepSeek Studio 一键部署脚本（Linux + systemd）
#
# 用法：
#   sudo ./deploy.sh                              # 部署到 /opt/deepseek-studio，端口 3000
#   sudo APP_DIR=/srv/ds PORT=3001 ./deploy.sh   # 自定义目录与端口
#   NODE_BIN=/usr/bin/node ./deploy.sh            # 指定 Node 可执行文件
#
# 后端为零依赖实现，无需 npm install；脚本只做：同步源码 -> 准备 .env ->
# 写 systemd 单元 -> 启动并健康检查。已有的 .env、data/、node_modules 不会被覆盖。
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/deepseek-studio}"
PORT="${PORT:-3000}"
SERVICE="${SERVICE:-deepseek-studio}"
NODE_BIN="${NODE_BIN:-}"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

c_info() { printf '\033[36m[deploy]\033[0m %s\n' "$*"; }
c_warn() { printf '\033[33m[warn]\033[0m %s\n' "$*"; }
c_err()  { printf '\033[31m[error]\033[0m %s\n' "$*" >&2; }
die()    { c_err "$*"; exit 1; }

# 1. 权限（systemd 部署需要 root）
[ "$(id -u)" -eq 0 ] || die "请用 root 运行：sudo $0"

# 2. 定位 Node.js（要求 ≥ 20）
if [ -z "$NODE_BIN" ]; then
  if command -v node >/dev/null 2>&1; then
    NODE_BIN="$(command -v node)"
  else
    for c in /www/server/nodejs/*/bin/node; do
      [ -x "$c" ] && NODE_BIN="$c" && break
    done
  fi
fi
[ -n "$NODE_BIN" ] && [ -x "$NODE_BIN" ] \
  || die "未找到 Node.js（≥20）。请先安装 Node 20+，或用 NODE_BIN=/path/to/node 指定。"
NODE_MAJOR="$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 20 ] || die "Node 版本过低：$("$NODE_BIN" -v)，需要 ≥ 20。"
c_info "Node: $NODE_BIN ($("$NODE_BIN" -v))"

# 3. 校验源码目录
[ -f "$SRC_DIR/server/index.js" ] || die "源码目录缺少 server/index.js：$SRC_DIR"
[ -f "$SRC_DIR/package.json" ]   || die "源码目录缺少 package.json：$SRC_DIR"

# 4. 同步代码（保留 .env、data/、node_modules 等运行时内容）
c_info "同步源码 -> $APP_DIR"
mkdir -p "$APP_DIR/data" "$APP_DIR/.backups"
if command -v rsync >/dev/null 2>&1; then
  rsync -a \
    --exclude='.git' --exclude='node_modules' --exclude='data' \
    --exclude='.env' --exclude='.backups' --exclude='*.log' \
    --exclude='__pycache__' --exclude='.DS_Store' \
    "$SRC_DIR"/ "$APP_DIR"/
else
  cp -a "$SRC_DIR"/. "$APP_DIR"/
  rm -rf "$APP_DIR/.git" "$APP_DIR/node_modules" "$APP_DIR/.backups" 2>/dev/null || true
  mkdir -p "$APP_DIR/data" "$APP_DIR/.backups"
fi

# 5. .env：不存在则从模板生成；已有配置不覆盖
if [ ! -f "$APP_DIR/.env" ]; then
  cp "$SRC_DIR/.env.example" "$APP_DIR/.env"
  c_info "已生成 .env（请按需填写 DEEPSEEK_API_KEY 等）"
fi
if ! grep -qE '^DEEPSEEK_API_KEY=sk-[A-Za-z0-9]{16,}' "$APP_DIR/.env"; then
  c_warn ".env 中 DEEPSEEK_API_KEY 未配置（占位或为空），对话接口不可用。编辑 $APP_DIR/.env 后执行 systemctl restart $SERVICE。"
fi

# 6. 写入 systemd 单元
UNIT_FILE="/etc/systemd/system/${SERVICE}.service"
c_info "写入 systemd 单元：$UNIT_FILE"
cat > "$UNIT_FILE" <<EOF
[Unit]
Description=DeepSeek Studio (Node.js)
After=network.target

[Service]
Type=simple
WorkingDirectory=$APP_DIR
ExecStart=$NODE_BIN $APP_DIR/server/index.js
Restart=always
RestartSec=3
StandardOutput=append:/var/log/${SERVICE}.log
StandardError=append:/var/log/${SERVICE}.error.log
Environment=NODE_ENV=production
Environment=PORT=$PORT
# 可选：flymemory 插件运行时目录（按需取消注释）
# Environment=DSH_HOME=$APP_DIR/data/dsh-home
# Environment=FLYMEMORY_DATA_DIR=$APP_DIR/data/flymemory-data
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
ProtectSystem=full
ReadWritePaths=$APP_DIR/data $APP_DIR/dsh-plugins $APP_DIR/.backups
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
ProtectClock=true
ProtectHostname=true
RestrictSUIDSGID=true
RestrictNamespaces=true
LockPersonality=true
RestrictRealtime=true

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable "$SERVICE" >/dev/null 2>&1
c_info "重启服务 $SERVICE"
systemctl restart "$SERVICE"

# 7. 健康检查
c_info "等待监听 127.0.0.1:$PORT ..."
ok=0
code="000"
for _ in $(seq 1 30); do
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "http://127.0.0.1:$PORT/" || true)"
  if [ "$code" != "000" ]; then ok=1; break; fi
  sleep 1
done
if [ "$ok" = 1 ]; then
  c_info "服务已响应，HTTP $code（http://127.0.0.1:$PORT/）"
else
  c_err "服务未在 30s 内响应。最近日志："
  journalctl -u "$SERVICE" -n 20 --no-pager || true
  exit 1
fi

cat <<EOF

============================================================
部署完成
  应用目录：$APP_DIR
  服务名称：$SERVICE（systemctl status $SERVICE）
  本地地址：http://127.0.0.1:$PORT/
  配置文件：$APP_DIR/.env
  运行日志：/var/log/${SERVICE}.log / ${SERVICE}.error.log

Nginx 反向代理示例（站点配置 location 块内加入）：
  location / {
      proxy_pass http://127.0.0.1:$PORT;
      proxy_http_version 1.1;
      proxy_set_header Host \$host;
      proxy_set_header X-Real-IP \$remote_addr;
      proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
      proxy_set_header X-Forwarded-Proto \$scheme;
      proxy_buffering off;
      proxy_read_timeout 120s;
  }

常用命令：
  systemctl restart $SERVICE
  systemctl status  $SERVICE
  journalctl -u $SERVICE -f
============================================================
EOF
