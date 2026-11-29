#!/bin/sh
# Pod 浏览器 MCP 启动器 v2（2026-11-11，W-3A：断网 + CDP 单通道）— 见 ~/Claude/superagent/browser-plan-A.md、改进实施文档 W-3
# Playwright MCP 默认带 browser_run_code_unsafe（在本进程里跑任意 JS，等于 RCE），且没有开关能关掉。
# 所以把整个 MCP 进程关进 bwrap：只读看到 /usr、node 和本包，只能写输出目录，
# 看不到 /home/dsh/.dsh（凭据、会话）和邮件 token。
# v2：沙箱不再共享主机网络（连不上本机其它端口、tailnet、云元数据）。唯一的通道是 CDP：
#   沙箱外  socat  UNIX-LISTEN:<sock>  →  127.0.0.1:9224（Pod 浏览器 CDP）
#   沙箱内  socat  127.0.0.1:9224      →  UNIX-CONNECT:<sock>
# 所以 MCP 的 --cdp-endpoint 不用改。
# 额外参数（如 --caps、--snapshot-boxes）由 profile patch 里 mcp-browser 条目的 args 传入，改 args 会触发热重载；
# 以 --pod-rev= 开头的参数只用来触发重载，这里吃掉，不传给 MCP。
set -eu
OUT=/home/dsh/work/modules/surf/browser
mkdir -p "$OUT"

ARGS_FILE=$(mktemp)
for a in "$@"; do
  case "$a" in --pod-rev=*) ;; *) printf '%s\n' "$a" >> "$ARGS_FILE" ;; esac
done

SOCKDIR=$(mktemp -d /tmp/pod-cdp.XXXXXX)
chmod 700 "$SOCKDIR"
/usr/bin/socat UNIX-LISTEN:"$SOCKDIR/cdp.sock",fork,mode=600 TCP:127.0.0.1:9224 &
OUTER=$!
cleanup() {
  kill "$OUTER" 2>/dev/null || true
  rm -rf "$SOCKDIR" "$ARGS_FILE"
}
trap cleanup EXIT INT TERM HUP
i=0
while [ ! -S "$SOCKDIR/cdp.sock" ] && [ $i -lt 50 ]; do sleep 0.1; i=$((i + 1)); done

/usr/bin/bwrap \
  --unshare-all --die-with-parent --new-session \
  --ro-bind /usr /usr \
  --symlink usr/lib /lib --symlink usr/lib64 /lib64 \
  --symlink usr/bin /bin --symlink usr/sbin /sbin \
  --ro-bind /etc/hosts /etc/hosts \
  --ro-bind /opt/node /opt/node \
  --ro-bind /home/dsh/mcp/playwright /home/dsh/mcp/playwright \
  --bind "$OUT" "$OUT" \
  --bind "$SOCKDIR" /run/cdp \
  --ro-bind "$ARGS_FILE" /run/mcp-args \
  --tmpfs /tmp --proc /proc --dev /dev \
  --clearenv \
  --setenv HOME /tmp --setenv PATH /opt/node/bin:/usr/bin --setenv LANG C.UTF-8 \
  --chdir "$OUT" \
  /bin/sh -c '
    /usr/bin/socat TCP-LISTEN:9224,bind=127.0.0.1,fork,reuseaddr UNIX-CONNECT:/run/cdp/cdp.sock &
    i=0; while ! (exec 3<>/dev/tcp/127.0.0.1/9224) 2>/dev/null && [ $i -lt 50 ]; do sleep 0.1; i=$((i + 1)); done
    set --
    while IFS= read -r a; do set -- "$@" "$a"; done < /run/mcp-args
    exec /opt/node/bin/node /home/dsh/mcp/playwright/node_modules/@playwright/mcp/cli.js \
      --cdp-endpoint http://127.0.0.1:9224 \
      --output-dir /home/dsh/work/modules/surf/browser \
      --codegen none \
      --no-webmcp \
      "$@"
  '
