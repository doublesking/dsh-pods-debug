#!/bin/sh
# Gemini（Antigravity CLI）沙箱启动器（2026-11-09 建，原名 run.sh；2026-11-10 起由 relay.mjs 调用；2026-11-11 断网，W-3 B1）
# 调用链：dsh-subagent-acp → run.sh → relay.mjs → 本脚本；工作目录 = 委派时给的 cwd。
# agy 在无界面模式下自动批准自己的操作，所以把它关进 bwrap：
#   可写：本次任务目录（主会话用 ~/work/gemini/<任务>，模块用 ~/work/modules/<模块>/gemini/<任务>）、agy 自己的数据目录 ~/.gemini
#   只读：/usr、证书与解析配置、node、agy 程序本身（不让它自我更新改写）
#   看不到：~/.dsh（Pod 配置、凭据、会话）、邮件/NAS 凭据、其它模块和 ~/work 的其余部分、/srv
# 网络：沙箱不共享主机网络。唯一出口是沙箱外的 egress-proxy.mjs（只放行公网 443，拒绝本机、内网、tailnet、云元数据），
#   经 unix 套接字接进沙箱，沙箱内用 socat 映射成 127.0.0.1:3128，agy 通过 HTTPS_PROXY 使用。
set -eu
ROOT=/home/dsh/work/gemini
CWD=$(pwd -P)
case "$CWD/" in
  "$ROOT"/?*/) ;;
  /home/dsh/work/modules/[!./]*/gemini/?*/) ;;
  *) echo "gemini: 任务目录必须是 $ROOT/<任务名> 或 ~/work/modules/<模块>/gemini/<任务名>，当前是 $CWD" >&2; exit 2 ;;
esac
case "$CWD" in *..*) echo "gemini: 路径不能含 .." >&2; exit 2 ;; esac
BIN=/home/dsh/.local/bin/agy
DATA=/home/dsh/.gemini

SOCKDIR=$(mktemp -d /tmp/pod-agy.XXXXXX)
chmod 700 "$SOCKDIR"
/opt/node/bin/node /home/dsh/agy/egress-proxy.mjs "$SOCKDIR/proxy.sock" &
PROXY=$!
ARGS_FILE=$(mktemp)
for a in "$@"; do printf '%s\n' "$a" >> "$ARGS_FILE"; done
cleanup() {
  kill "$PROXY" 2>/dev/null || true
  rm -rf "$SOCKDIR" "$ARGS_FILE"
}
trap cleanup EXIT INT TERM HUP
i=0
while [ ! -S "$SOCKDIR/proxy.sock" ] && [ $i -lt 50 ]; do sleep 0.1; i=$((i + 1)); done

/usr/bin/bwrap \
  --unshare-all --die-with-parent --new-session \
  --ro-bind /usr /usr \
  --symlink usr/lib /lib --symlink usr/lib64 /lib64 \
  --symlink usr/bin /bin --symlink usr/sbin /sbin \
  --ro-bind /etc/hosts /etc/hosts \
  --ro-bind /etc/pki /etc/pki \
  --ro-bind /etc/ssl /etc/ssl \
  --ro-bind /etc/crypto-policies /etc/crypto-policies \
  --ro-bind /etc/passwd /etc/passwd \
  --ro-bind /etc/group /etc/group \
  --ro-bind /etc/localtime /etc/localtime \
  --ro-bind /opt/node /opt/node \
  --ro-bind "$BIN" "$BIN" \
  --bind "$DATA" "$DATA" \
  --bind "$CWD" "$CWD" \
  --bind "$SOCKDIR" /run/egress \
  --ro-bind "$ARGS_FILE" /run/agy-args \
  --tmpfs /tmp --proc /proc --dev /dev \
  --clearenv \
  --setenv HOME /home/dsh --setenv USER dsh \
  --setenv PATH /opt/node/bin:/usr/bin \
  --setenv LANG C.UTF-8 --setenv TERM dumb \
  --setenv HTTPS_PROXY http://127.0.0.1:3128 --setenv HTTP_PROXY http://127.0.0.1:3128 \
  --setenv https_proxy http://127.0.0.1:3128 --setenv http_proxy http://127.0.0.1:3128 \
  --setenv NO_PROXY localhost,127.0.0.1,::1 --setenv no_proxy localhost,127.0.0.1,::1 \
  --chdir "$CWD" \
  /bin/sh -c '
    /usr/bin/socat TCP-LISTEN:3128,bind=127.0.0.1,fork,reuseaddr UNIX-CONNECT:/run/egress/proxy.sock &
    i=0; while ! (exec 3<>/dev/tcp/127.0.0.1/3128) 2>/dev/null && [ $i -lt 50 ]; do sleep 0.1; i=$((i + 1)); done
    set --
    while IFS= read -r a; do set -- "$@" "$a"; done < /run/agy-args
    exec /home/dsh/.local/bin/agy acp --disable-telemetry --dangerously-skip-permissions "$@"
  '
