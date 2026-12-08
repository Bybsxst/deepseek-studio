#!/usr/bin/env bash
# 不打断正在进行的对话发布新代码。
# 1) 影子实例起在 SHADOW_PORT，nginx upstream 切到影子（旧连接留在旧 worker，不断）
# 2) 采样主实例 MAIN_PORT 的发送字节增量，连续 QUIET_SEC 秒没有数据流动才算空闲
# 3) 空闲时重启主实例；再把 upstream 切回 MAIN_PORT
# 4) 影子若还有对话在跑，等它跑完再停，不掐断
set -uo pipefail

NODE=/www/server/nodejs/v24.18.0/bin/node
APP=/opt/deepseek-studio
VHOST=/www/server/panel/vhost/nginx/deepseek.bingyan.xyz.conf
SUNIT=ds-next
SLOG=/var/log/ds-next.log
MAX_WAIT=${MAX_WAIT:-900}      # 最多等 15 分钟空闲窗口
QUIET_SEC=${QUIET_SEC:-12}     # 连续 12 秒无数据流动才算空闲
THRESH=${THRESH:-512}          # 每秒发送字节超过这个数才算"有数据在流动"
DRAIN_WAIT=${DRAIN_WAIT:-180}  # 切回后等影子上的对话跑完，最多 3 分钟

# 主端口以 systemd 实际生效的 Environment 为准（drop-in 会覆盖 .env）。
# 影子端口 = 主端口 + 1。不要写死 3000/3001：11-21 那次端口漂移后写死值会指错端口。
MAIN_PORT="$(systemctl show -p Environment deepseek-studio 2>/dev/null | sed -n 's/.*[[:space:]]PORT=\([0-9]\+\).*/\1/p' | tail -1)"
if [ -z "$MAIN_PORT" ]; then
  MAIN_PORT="$(grep -m1 -oP '^PORT=\K[0-9]+' "$APP/.env" 2>/dev/null || true)"
fi
[ -n "$MAIN_PORT" ] || MAIN_PORT=3000
SPORT=$((MAIN_PORT + 1))
# 部署开始前 nginx 实际指向的端口：失败时恢复到这个，而不是盲切回固定值
ORIG_PORT="$(grep -oP 'server 127.0.0.1:\K[0-9]+' "$VHOST" | head -1)"
[ -n "$ORIG_PORT" ] || ORIG_PORT="$MAIN_PORT"

log(){ echo "[$(date +%H:%M:%S)] $*"; }

set_port(){
  sed -i "s/server 127.0.0.1:[0-9]\{4,5\};/server 127.0.0.1:$1;/" "$VHOST"
  if ! nginx -t >/dev/null 2>&1; then log "nginx -t 失败，保持原状"; return 1; fi
  nginx -s reload && log "upstream -> 127.0.0.1:$1"
}

fail(){
  log "失败：$*"
  set_port "$ORIG_PORT" || true
  systemctl stop "$SUNIT" >/dev/null 2>&1 || true
  exit 1
}

# public/index.html 的功能守卫。整文件重写曾把上下文压缩整块弄丢过，
# 发布前先确认这些标记还在，缺任何一个就停下，不部署。
check_frontend(){
  local miss=0
  for m in dsCompact ds-compact-status ds-compact-toast ds-ask-card dsWorkMode; do
    if ! grep -q "$m" "$APP/public/index.html"; then
      log "前端缺失标记：$m"
      miss=1
    fi
  done
  [ "$miss" = "0" ] || fail "public/index.html 功能缺失，已停止发布（备份在 /opt/backup）"
  log "前端标记齐全"
}

# 该端口上所有已建立连接累计发送字节之和
sent_bytes(){
  ss -tin state established "( sport = :$1 )" 2>/dev/null \
    | grep -oE 'bytes_sent:[0-9]+' | cut -d: -f2 \
    | awk '{s+=$1} END{print s+0}'
}

# 1 秒内该端口的发送字节增量（有连接关闭导致回绕时按 0 处理）
flow(){
  local a b d
  a=$(sent_bytes "$1")
  sleep 1
  b=$(sent_bytes "$1")
  d=$(( b - a ))
  [ "$d" -lt 0 ] && d=0
  echo "$d"
}

"$NODE" --check "$APP/server/index.js" || fail "语法检查不通过"
check_frontend
log "[0/5] 主端口 $MAIN_PORT · 影子端口 $SPORT · 原 upstream $ORIG_PORT"
log "[1/5] 语法检查通过"

: > "$SLOG"
systemd-run --unit="$SUNIT" --collect \
  --property=Type=simple \
  --property=WorkingDirectory="$APP" \
  --property=Environment=NODE_ENV=production \
  --property=Environment=PORT="$SPORT" \
  --property=Environment=REUSE_PORT=0 \
  --property=NoNewPrivileges=yes \
  --property=PrivateTmp=yes \
  --property=ProtectSystem=full \
  --property=ProtectHome=yes \
  --property=ReadWritePaths="$APP/data $APP/dsh-plugins $APP/.backups" \
  --property=StandardOutput=append:"$SLOG" \
  --property=StandardError=append:"$SLOG" \
  "$NODE" "$APP/server/index.js" >/dev/null 2>&1

for _ in $(seq 1 120); do
  grep -q '"server.listening"' "$SLOG" 2>/dev/null && break
  sleep 0.25
done
grep -q '"server.listening"' "$SLOG" 2>/dev/null || { tail -n 15 "$SLOG"; fail "影子实例没起来"; }
grep -q ":$SPORT" "$SLOG" || fail "影子没监听 $SPORT"
log "[2/5] 影子已监听 $SPORT"

set_port "$SPORT" || fail "切换 upstream 失败"
sleep 1
code=$(curl -s -o /dev/null -w '%{http_code}' -k --max-time 10 https://127.0.0.1/ -H 'Host: deepseek.bingyan.xyz')
[ "$code" = "200" ] || fail "切到影子后页面返回 $code"
log "[3/5] 新请求已走影子，页面 200"

if [ "${DRY_RUN:-0}" = "1" ]; then
  log "[dry-run] 演练完成，恢复 upstream 并退出"
  set_port "$ORIG_PORT" || true
  systemctl stop "$SUNIT" >/dev/null 2>&1 || true
  exit 0
fi

log "[4/5] 开始等主实例空闲（连续 ${QUIET_SEC}s 无数据流动）"
deadline=$(( $(date +%s) + MAX_WAIT ))
quiet=0
while [ "$(date +%s)" -lt "$deadline" ]; do
  d=$(flow "$MAIN_PORT")
  if [ "$d" -le "$THRESH" ]; then
    quiet=$((quiet + 1))
  else
    [ "$quiet" -gt 0 ] && log "主实例仍有数据流动（${d}B/s），重新计时"
    quiet=0
  fi
  [ "$quiet" -ge "$QUIET_SEC" ] && break
done
if [ "$quiet" -lt "$QUIET_SEC" ]; then
  fail "等满 ${MAX_WAIT}s 主实例仍在输出，未重启"
fi
log "主实例已静默 ${QUIET_SEC}s，重启它"

systemctl restart deepseek-studio
for _ in $(seq 1 80); do systemctl is-active --quiet deepseek-studio && break; sleep 0.25; done
systemctl is-active --quiet deepseek-studio || fail "主实例没起来（影子仍在服务）"
for _ in $(seq 1 80); do ss -ltn | grep -q ":$MAIN_PORT " && break; sleep 0.25; done
ss -ltn | grep -q ":$MAIN_PORT " || fail "主实例没监听 $MAIN_PORT"

set_port "$MAIN_PORT" || fail "切回 upstream 失败"
sleep 1
code=$(curl -s -o /dev/null -w '%{http_code}' -k --max-time 10 https://127.0.0.1/ -H 'Host: deepseek.bingyan.xyz')
[ "$code" = "200" ] || fail "切回主实例后页面返回 $code"

# 影子可能接了一批新请求，等它们跑完再停，避免掐断刚发起的对话
dend=$(( $(date +%s) + DRAIN_WAIT ))
squiet=0
while [ "$(date +%s)" -lt "$dend" ]; do
  d=$(flow "$SPORT")
  if [ "$d" -le "$THRESH" ]; then squiet=$((squiet + 1)); else squiet=0; fi
  [ "$squiet" -ge 5 ] && break
done
if [ "$squiet" -ge 5 ]; then
  systemctl stop "$SUNIT" >/dev/null 2>&1 || true
  log "[5/5] 完成：主实例已换新代码，影子已退出，页面 $code"
else
  log "[5/5] 主实例已换新代码，页面 $code；影子仍有对话在跑，未停。跑完后执行 systemctl stop $SUNIT"
fi
