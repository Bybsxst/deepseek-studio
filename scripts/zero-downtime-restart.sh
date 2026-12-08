#!/usr/bin/env bash
# 零停机重启：先起影子实例（REUSE_PORT=1 与主实例共用同一端口），
# 再重启主 unit，影子接住重启窗口内的所有请求。
# 要求 server/index.js 支持 REUSE_PORT 环境变量（reusePort 默认开启）。
set -euo pipefail

NODE=/www/server/nodejs/v24.18.0/bin/node
APP=/opt/deepseek-studio
UNIT=deepseek-studio
SHADOW=deepseek-studio-next
SLOG=/var/log/deepseek-studio-next.log
MLOG=/var/log/deepseek-studio.log

# 与 graceful-deploy.sh 同一套端口判定：以 systemd 实际生效值为准
MAIN_PORT="$(systemctl show -p Environment "$UNIT" 2>/dev/null | sed -n 's/.*[[:space:]]PORT=\([0-9]\+\).*/\1/p' | tail -1)"
if [ -z "$MAIN_PORT" ]; then
  MAIN_PORT="$(grep -m1 -oP '^PORT=\K[0-9]+' "$APP/.env" 2>/dev/null || true)"
fi
[ -n "$MAIN_PORT" ] || MAIN_PORT=3000

cd "$APP"
"$NODE" --check server/index.js
if ! grep -q 'reusePort' server/index.js; then
  echo "server/index.js 不支持 reusePort，影子无法与主实例共用端口，中止"
  exit 1
fi
echo "[1/6] 语法检查通过（主端口 $MAIN_PORT）"

: > "$SLOG"
MLINES=$(wc -l < "$MLOG")

echo "[2/6] 启动影子实例 $SHADOW"
systemd-run --unit="$SHADOW" --collect \
  --property=Type=simple \
  --property=WorkingDirectory="$APP" \
  --property=Environment=NODE_ENV=production \
  --property=Environment=PORT="$MAIN_PORT" \
  --property=Environment=REUSE_PORT=1 \
  --property=NoNewPrivileges=yes \
  --property=PrivateTmp=yes \
  --property=ProtectSystem=full \
  --property=ProtectHome=yes \
  --property=ReadWritePaths="$APP/data $APP/dsh-plugins $APP/.backups" \
  --property=StandardOutput=append:"$SLOG" \
  --property=StandardError=append:"$SLOG" \
  "$NODE" "$APP/server/index.js" >/dev/null

for _ in $(seq 1 80); do
  grep -q '"server.listening"' "$SLOG" 2>/dev/null && break
  sleep 0.25
done
if ! grep -q '"server.listening"' "$SLOG" 2>/dev/null; then
  echo "影子实例没起来，日志：$SLOG"
  tail -n 20 "$SLOG"
  exit 1
fi
echo "[3/6] 影子已监听，与主实例共用 $MAIN_PORT"

echo "[4/6] 重启主实例（这几秒流量走影子）"
systemctl restart "$UNIT"

for _ in $(seq 1 80); do
  NEW=$(tail -n +"$((MLINES + 1))" "$MLOG" | grep -c '"server.listening"' || true)
  [ "$NEW" -ge 1 ] && break
  sleep 0.25
done
if ! systemctl is-active --quiet "$UNIT"; then
  echo "主实例没起来，影子仍在 $MAIN_PORT 上顶着，先别停它"
  exit 1
fi
echo "[5/6] 主实例已接管"

systemctl stop "$SHADOW" >/dev/null 2>&1 || true
echo "[6/6] 影子已退出，发布完成"
