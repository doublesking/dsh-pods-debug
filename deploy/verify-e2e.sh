#!/usr/bin/env bash
# DSH Pods 复现部署只读自检：把部署指南 §6.2 的验收清单能脚本化的部分逐项跑一遍。
# 只读：不重启、不改配置、不写文件（--save 的目录除外）、不发问答（不耗 token），也不打开任何被 auditd 监视读取的凭据文件（只 stat）。
# 用法：deploy/verify-e2e.sh [--trial] [--save DIR] [--help]
#   以 dsh 身份运行时，需要 root 的项（nft、auditctl、sudo -l、/etc/dsh-personal.env）记为 SKIP；
#   需要这些项时由管理员用 `sudo bash deploy/verify-e2e.sh` 运行（命令同样只读）。
#   --trial：检查试验实例（127.0.0.1:3084、~/.dsh-staging、~/work-staging、profile personal-staging，没有 systemd 单元）。
#   --save DIR：结果同时写进 DIR/latest.txt 和 DIR/YYYYMMDD-HHMMSS.txt（0644，只留最近 30 份）；这是唯一会写的地方。
#   定时运行（deploy/systemd/pod-verify.timer）就用它，Ops 巡检读 latest.txt。UNIT_TESTS=0 时不跑第 3 项单元测试。
# 路径和端口都可以用同名环境变量覆盖，见下方「配置」。
# 输出：第一行总体结论，之后一项一行「级别 | 序号 项目 | 结果」，级别 FAIL > PASS > SKIP。
# 退出码：0 没有 FAIL；1 有 FAIL；2 参数错误或 --save 写不进去。
set -u
export LC_ALL=C

usage() { sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; }

TRIAL=0
SAVE_DIR=""
while [ $# -gt 0 ]; do
	case "$1" in
		--trial) TRIAL=1 ;;
		--save)
			[ $# -ge 2 ] && [ -n "$2" ] || { echo "--save 后面要跟目录（见 --help）" >&2; exit 2; }
			SAVE_DIR="$2"; shift ;;
		-h|--help) usage; exit 0 ;;
		*) echo "未知参数：$1（见 --help）" >&2; exit 2 ;;
	esac
	shift
done
SAVE_KEEP=30

# 配置
DSH_USER_HOME="${DSH_USER_HOME:-/home/dsh}"
if [ "$TRIAL" = 1 ]; then
	VERIFY_PORT="${VERIFY_PORT:-3084}"
	VERIFY_UNIT="${VERIFY_UNIT-}"
	DSH_HOME="${DSH_HOME:-$DSH_USER_HOME/.dsh-staging}"
	DSH_PROFILE="${DSH_PROFILE:-personal-staging}"
	WORK_DIR="${WORK_DIR:-$DSH_USER_HOME/work-staging}"
else
	VERIFY_PORT="${VERIFY_PORT:-3083}"
	VERIFY_UNIT="${VERIFY_UNIT-dsh-personal}"
	DSH_HOME="${DSH_HOME:-$DSH_USER_HOME/.dsh}"
	DSH_PROFILE="${DSH_PROFILE:-personal}"
	WORK_DIR="${WORK_DIR:-$DSH_USER_HOME/work}"
fi
PLUGIN_DIR="${PLUGIN_DIR:-$DSH_USER_HOME/plugins}"
MCP_RUN="${MCP_RUN:-$DSH_USER_HOME/mcp/run.sh}"
ENV_FILE="${ENV_FILE:-/etc/dsh-personal.env}"
CDP_URL="${CDP_URL:-http://127.0.0.1:9224/json/version}"
REPO_DIR="${REPO_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
# 单元测试要 cd 进插件目录，相对路径会失效
REPO_DIR="$(cd "$REPO_DIR" 2>/dev/null && pwd || echo "$REPO_DIR")"
MODULES="${MODULES:-inbox todo ops surf radar nas}"
BROWSER_UID="${BROWSER_UID:-1002}"
# 主文件只认第一个存在的（新版 systemd 在 /etc 没有时读 /usr/lib 下的厂商主文件）
JOURNALD_CONF="${JOURNALD_CONF:-/etc/systemd/journald.conf /run/systemd/journald.conf /usr/local/lib/systemd/journald.conf /usr/lib/systemd/journald.conf}"
# drop-in 目录按优先级从低到高
JOURNALD_DROPIN_DIRS="${JOURNALD_DROPIN_DIRS:-/usr/lib/systemd/journald.conf.d /usr/local/lib/systemd/journald.conf.d /run/systemd/journald.conf.d /etc/systemd/journald.conf.d}"
JOURNAL_DIR="${JOURNAL_DIR:-/var/log/journal}"
RUNTIME_JOURNAL_DIR="${RUNTIME_JOURNAL_DIR:-/run/log/journal}"
MACHINE_ID_FILE="${MACHINE_ID_FILE:-/etc/machine-id}"
if [ -z "${NODE_BIN:-}" ]; then
	if [ -x /opt/node/bin/node ]; then NODE_BIN=/opt/node/bin/node; else NODE_BIN="$(command -v node || true)"; fi
fi
DSH_USER="${DSH_USER:-dsh}"
IS_ROOT=0; [ "$(id -u)" = 0 ] && IS_ROOT=1
# dsh 能改的文件（插件、启动器、记忆索引）以 root 跑时也用 dsh 的身份去读：
# 符号链接指到 dsh 本来读不到的文件就读不到，报告里不会多出 dsh 原本拿不到的信息
as_dsh() {
	if [ "$IS_ROOT" = 1 ] && id -u "$DSH_USER" >/dev/null 2>&1; then runuser -u "$DSH_USER" -- "$@"; else "$@"; fi
}

LINES=()
add() { LINES+=("$1 | $2 | $3"); }

# 权限 + 属主，兼容 GNU 与 BSD stat（BSD 只在本地跑测试时用到）
fmode() { stat -c '%a %U:%G' "$1" 2>/dev/null || stat -f '%Lp %Su:%Sg' "$1" 2>/dev/null; }

# ss 在 /usr/sbin，dsh-personal 的 PATH 里没有这一层
list_listeners() {
	local ss_bin
	ss_bin="$(command -v ss 2>/dev/null || { [ -x /usr/sbin/ss ] && echo /usr/sbin/ss; })"
	if [ -n "$ss_bin" ]; then
		"$ss_bin" -Htln 2>/dev/null | awk '{print $4}'
	elif command -v netstat >/dev/null 2>&1; then
		netstat -tln 2>/dev/null | awk 'NR>2 && $1 ~ /^tcp/{print $4}'
	else
		return 1
	fi
}

# 某个端口的全部监听地址（去掉方括号和网卡后缀）
listen_addrs() {
	local port="$1" listening
	listening="$(list_listeners)" || return 1
	printf '%s\n' "$listening" | awk -v p="$port" '{n=split($0,a,":"); if (a[n]==p) {sub(":"p"$",""); print}}' \
		| sed 's/%.*//; s/^\[//; s/\]$//' | sort -u
}

# 端口只在回环地址上监听：PASS / 没在听：FAIL / 有非回环地址：FAIL
check_loopback_port() {
	local id="$1" name="$2" port="$3" addrs bad
	if ! addrs="$(listen_addrs "$port")"; then add SKIP "$id $name" "拿不到监听列表（ss 和 netstat 都不可用）"; return; fi
	if [ -z "$addrs" ]; then add FAIL "$id $name" "$port 没在听"; return; fi
	bad="$(grep -vxE '127\.0\.0\.1|::1' <<<"$addrs" | tr '\n' ' ')"
	if [ -n "${bad// /}" ]; then add FAIL "$id $name" "$port 还监听在非回环地址：${bad% }"
	else add PASS "$id $name" "$port 只监听在 $(tr '\n' ' ' <<<"$addrs" | sed 's/ $//')"; fi
}

pkg_version() { as_dsh sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' "$1" 2>/dev/null | head -n 1; }

# 1 基座运行状态
check_base() {
	if [ -n "$VERIFY_UNIT" ]; then
		local state
		state="$(systemctl is-active "$VERIFY_UNIT" 2>/dev/null)"
		if [ "$state" = active ]; then add PASS "1 基座服务" "$VERIFY_UNIT active"
		else add FAIL "1 基座服务" "$VERIFY_UNIT ${state:-未知}"; fi
	else
		add SKIP "1 基座服务" "没有 systemd 单元（试验实例），只看端口"
	fi
	check_loopback_port 1 "基座端口" "$VERIFY_PORT"
	local code
	code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "http://127.0.0.1:$VERIFY_PORT/" 2>/dev/null)"
	case "$code" in
		200|302|401) add PASS "1 基座 HTTP" "GET / 返回 $code" ;;
		*) add FAIL "1 基座 HTTP" "GET / 返回 ${code:-000}" ;;
	esac
}

# journald 生效的 Storage：主文件之后按文件名顺序读 drop-in，同名只认优先级最高的目录，最后一条 Storage= 生效
journald_storage() {
	local dirs=() i f main="" picked="" storage=auto v
	for f in $JOURNALD_CONF; do [ -f "$f" ] && { main="$f"; break; }; done
	read -r -a dirs <<<"$JOURNALD_DROPIN_DIRS"
	for ((i = ${#dirs[@]} - 1; i >= 0; i--)); do
		for f in "${dirs[i]}"/*.conf; do
			[ -f "$f" ] || continue
			grep -qxF "${f##*/}" <<<"$(cut -f1 <<<"$picked")" && continue
			picked+="${f##*/}"$'\t'"$f"$'\n'
		done
	done
	while IFS=$'\t' read -r _ f; do
		[ -n "$f" ] || continue
		v="$(sed -n 's/^[[:space:]]*Storage[[:space:]]*=[[:space:]]*\([A-Za-z]*\).*/\1/p' "$f" | tail -n 1)"
		[ -n "$v" ] && storage="$v"
	done < <({ [ -n "$main" ] && printf '0\t%s\n' "$main"; printf '%s' "$picked" | sort -t$'\t' -k1,1; })
	echo "$storage"
}

# 1 日志跨重启保留：journal 只在内存里时，重启前的记录全丢，事后查不了为什么重启
check_journal() {
	local storage boots=""
	storage="$(journald_storage)"
	case "$storage" in
		volatile|none) add FAIL "1 日志跨重启" "journald Storage=$storage，重启前的日志会丢"; return ;;
	esac
	if [ ! -d "$JOURNAL_DIR" ]; then
		if [ "$storage" = persistent ]; then add FAIL "1 日志跨重启" "已配 Storage=persistent，但 $JOURNAL_DIR 还没建（还没 systemctl restart systemd-journald && journalctl --flush）"
		else add FAIL "1 日志跨重启" "$JOURNAL_DIR 不存在（Storage=$storage），journal 只在内存里，重启就丢"; fi
		return
	fi
	# 目录在不代表在写：没 flush 时还在往 /run/log/journal/<machine-id>/ 写内存。子目录是 2750，非 root 看不到里面，只看它在不在；
	# 只认本机 machine-id，initrd 里 journald 用随机 id 留下的目录不算
	local mid=""
	[ -r "$MACHINE_ID_FILE" ] && mid="$(tr -d '[:space:]' <"$MACHINE_ID_FILE")"
	if { [ -n "$mid" ] && [ -d "$RUNTIME_JOURNAL_DIR/$mid" ]; } || { [ -z "$mid" ] && compgen -G "$RUNTIME_JOURNAL_DIR/*/" >/dev/null; }; then
		add FAIL "1 日志跨重启" "journal 还在写 $RUNTIME_JOURNAL_DIR（内存），重启就丢；跑 journalctl --flush"; return
	fi
	# 别人的开机记录要 root 才看得全
	if [ "$IS_ROOT" = 1 ] && command -v journalctl >/dev/null 2>&1; then
		boots="$(journalctl --list-boots --no-pager 2>/dev/null | grep -cE '[0-9a-f]{32}')"
		[ "$boots" = 0 ] && boots=""
	fi
	add PASS "1 日志跨重启" "Storage=$storage，写入 $JOURNAL_DIR${boots:+，保留了 $boots 次开机}"
}

# 2 已部署插件语法与版本
check_syntax() {
	if [ -z "$NODE_BIN" ]; then add FAIL "2 插件语法" "找不到 node"; return; fi
	local entry name file ver
	for entry in "dsh-pod-ui|$PLUGIN_DIR/dsh-pod-ui/lib/client.js|$PLUGIN_DIR/dsh-pod-ui/package.json" \
		"dsh-pod-ui 入口|$PLUGIN_DIR/dsh-pod-ui/lib/index.js|" \
		"pod-gemini 中转|$DSH_USER_HOME/agy/relay.mjs|"; do
		IFS='|' read -r name file ver <<<"$entry"
		if [ ! -f "$file" ]; then add FAIL "2 插件语法" "$name 不存在：$file"; continue; fi
		if as_dsh "$NODE_BIN" --check "$file" >/dev/null 2>&1; then
			add PASS "2 插件语法" "$name 通过${ver:+（版本 $(pkg_version "$ver")）}"
		else
			add FAIL "2 插件语法" "$name 语法检查失败：$file"
		fi
	done
}

# 3 单元测试：在本仓库检出里跑（部署副本不一定带测试）；测试只写系统临时目录
check_unit_tests() {
	if [ "${UNIT_TESTS:-1}" = 0 ]; then add SKIP "3 单元测试" "这次不跑（UNIT_TESTS=0）"; return; fi
	if [ -z "$NODE_BIN" ]; then add FAIL "3 单元测试" "找不到 node"; return; fi
	local entry name dir glob files out
	for entry in "dsh-pod-ui|dsh-pod-ui|tests" "pod-muse-nudge|pod-muse-nudge|test" "pod-gemini|pod-gemini|test"; do
		IFS='|' read -r name dir glob <<<"$entry"
		files=("$REPO_DIR/$dir/$glob"/*.test.mjs)
		if [ ! -f "${files[0]}" ]; then add SKIP "3 单元测试" "$name：$REPO_DIR 下没有测试"; continue; fi
		if out="$(cd "$REPO_DIR/$dir" && "$NODE_BIN" --test --test-reporter=tap "${files[@]}" 2>&1)"; then
			add PASS "3 单元测试" "$name $(sed -n 's/^# pass \([0-9]*\)$/\1/p' <<<"$out" | tail -n 1) 项通过"
		else
			add FAIL "3 单元测试" "$name 失败 $(sed -n 's/^# fail \([0-9]*\)$/\1/p' <<<"$out" | tail -n 1) 项"
		fi
	done
}

# 6 Pod 浏览器与 CDP
check_browser() {
	local out
	if out="$(curl -sf --max-time 5 "$CDP_URL" 2>/dev/null)" && grep -q '"Browser"' <<<"$out"; then
		add PASS "6 浏览器 CDP" "$(sed -n 's/.*"Browser": *"\([^"]*\)".*/\1/p' <<<"$out" | head -n 1)"
	else
		add FAIL "6 浏览器 CDP" "$CDP_URL 没有返回版本信息"
	fi
	check_loopback_port 6 "接管页端口" 3000
	if command -v docker >/dev/null 2>&1 && out="$(docker ps --format '{{.Names}} {{.Status}}' 2>/dev/null)"; then
		local c missing=()
		for c in pod-browser pod-browser-cdp; do grep -qE "^$c Up" <<<"$out" || missing+=("$c"); done
		if [ ${#missing[@]} -eq 0 ]; then add PASS "6 浏览器容器" "pod-browser、pod-browser-cdp 都是 Up"
		else add FAIL "6 浏览器容器" "没在运行：${missing[*]}"; fi
	else
		add SKIP "6 浏览器容器" "当前账号用不了 docker"
	fi
}

# 打印 nft 规则里没有被 reject 的内网与元数据网段。两种写法都认：
# 仓库模板逐条写 `ip daddr <网段> reject`；线上用 `ip daddr @<集合> … reject` 引用网段集合。
fence_missing() {
	# 中间只许有 counter：limit、meta 等条件会让部分流量漏过 reject
	local rules="$1" net name elems="" cnt='( counter( packets [0-9]+ bytes [0-9]+)?)?'
	for name in $(grep -oE "ip daddr @[A-Za-z0-9_]+$cnt reject" <<<"$rules" | sed -E 's/^ip daddr @([A-Za-z0-9_]+).*/\1/' | sort -u); do
		elems+="$(awk -v n="$name" '$1 == "set" && $2 == n && $3 == "{" { f = 1 } f { print } f && /^[[:space:]]*}[[:space:]]*$/ { exit }' <<<"$rules" \
			| grep -oE '[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+(/[0-9]+)?')"$'\n'
	done
	for net in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16; do
		grep -qE "ip daddr $net$cnt reject" <<<"$rules" || grep -qxF "$net" <<<"$elems" || echo "$net"
	done
}

# 7 出站围栏与审计围栏（读规则要 root）
check_fences() {
	local state
	state="$(systemctl is-active pod-browser-fence 2>/dev/null)"
	if [ "$state" = active ]; then add PASS "7 浏览器围栏服务" "pod-browser-fence active"
	else add FAIL "7 浏览器围栏服务" "pod-browser-fence ${state:-未知}"; fi
	if [ "$IS_ROOT" != 1 ]; then
		add SKIP "7 浏览器围栏规则" "nft list 需要 root"
		add SKIP "7 审计围栏规则" "auditctl -l 需要 root"
		return
	fi
	local rules missing=()
	if rules="$(nft list table inet pod_browser_fence 2>/dev/null)"; then
		missing=($(fence_missing "$rules"))
		if [ ${#missing[@]} -eq 0 ]; then add PASS "7 浏览器围栏规则" "内网与元数据网段都是 reject"
		else add FAIL "7 浏览器围栏规则" "缺少 reject：${missing[*]}"; fi
	else
		add FAIL "7 浏览器围栏规则" "表 inet pod_browser_fence 不存在"
	fi
	local key
	missing=()
	rules="$(auditctl -l 2>/dev/null)"
	for key in fence_secret fence_decoy fence_tamper fence_exec; do
		grep -qE "(-k |key=)$key( |$)" <<<"$rules" || missing+=("$key")
	done
	if [ ${#missing[@]} -eq 0 ]; then add PASS "7 审计围栏规则" "$(grep -cE '(-k |key=)fence_' <<<"$rules") 条 fence_ 规则已加载"
	else add FAIL "7 审计围栏规则" "缺少：${missing[*]}"; fi
}

# 8 bwrap MCP 启动器：只做静态检查。真正去读凭据验证隔离会命中 fence_secret，要人工做
check_mcp() {
	if [ ! -f "$MCP_RUN" ]; then add FAIL "8 MCP 沙箱" "$MCP_RUN 不存在"; return; fi
	if ! as_dsh bash -n "$MCP_RUN" 2>/dev/null; then add FAIL "8 MCP 沙箱" "$MCP_RUN 语法错误"; return; fi
	if as_dsh grep -q 'bwrap' "$MCP_RUN" && as_dsh grep -q -- '--unshare-all' "$MCP_RUN"; then
		add PASS "8 MCP 沙箱" "启动器经 bwrap --unshare-all 启动"
	else
		add FAIL "8 MCP 沙箱" "启动器里没有 bwrap --unshare-all"
	fi
}

# 9 模块与记忆
check_memory() {
	local index="$WORK_DIR/memory/INDEX.md" lines bytes
	if [ -f "$index" ]; then
		if ! read -r lines bytes _ < <(as_dsh wc -l -c -- "$index" 2>/dev/null) || [ -z "$bytes" ]; then
			add FAIL "9 记忆索引" "INDEX.md 存在但 $DSH_USER 读不到"
		elif [ "$lines" -le 80 ] && [ "$bytes" -le 4096 ]; then add PASS "9 记忆索引" "INDEX.md $lines 行 / $bytes 字节"
		else add FAIL "9 记忆索引" "INDEX.md $lines 行 / $bytes 字节（上限 80 行 / 4096 字节）"; fi
	else
		add FAIL "9 记忆索引" "$index 不存在"
	fi
	local m f missing=() wrong=()
	for m in $MODULES; do
		f="$WORK_DIR/modules/$m/AGENTS.md"
		if [ ! -f "$f" ]; then missing+=("$m"); continue; fi
		case "$(fmode "$f")" in *" dsh:dsh") ;; *) wrong+=("$m") ;; esac
	done
	if [ ${#missing[@]} -gt 0 ]; then add FAIL "9 模块准则" "缺少 AGENTS.md：${missing[*]}"
	elif [ ${#wrong[@]} -gt 0 ]; then add FAIL "9 模块准则" "属主不是 dsh:dsh：${wrong[*]}"
	else add PASS "9 模块准则" "$(wc -w <<<"$MODULES" | tr -d ' ') 个模块的 AGENTS.md 都在，属主 dsh:dsh"; fi
	# 踩坑本 + 准则额度：dsh 按 agent-instructions 的 maxBytes 加载准则，超额时先丢掉最外层的全局 AGENTS.md
	local cordis="$DSH_HOME/profiles/$DSH_PROFILE/cordis.patch.yml" budget global_bytes mod_bytes local_bytes total
	local no_local=() big=() over=() unread=() largest=0
	budget="$(as_dsh awk '{sub(/[ \t]*#.*/, "")} /id: *agent-instructions/ || /^agent-instructions:/ {f=1; next} f && /^ *- id:|^[^ #-]/ {f=0} f && match($0, /maxBytes: *[0-9]+/) {s = substr($0, RSTART, RLENGTH); sub(/[^0-9]+/, "", s); print s; exit}' "$cordis" 2>/dev/null)"
	case "$budget" in ''|*[!0-9]*) budget=65536 ;; esac
	# wc 自己打开文件（不用 <），root 跑时也只拿到 dsh 读得到的大小；读不到返回空
	file_bytes() { as_dsh wc -c -- "$1" 2>/dev/null | awk '{print $1}'; }
	global_bytes="$(file_bytes "$DSH_HOME/AGENTS.md")"
	[ -n "$global_bytes" ] || unread+=("全局 AGENTS.md")
	for m in $MODULES; do
		f="$WORK_DIR/modules/$m"
		[ -f "$f/AGENTS.md" ] || continue
		mod_bytes="$(file_bytes "$f/AGENTS.md")"
		[ -n "$mod_bytes" ] || unread+=("$m/AGENTS.md")
		local_bytes="$(file_bytes "$f/AGENTS.local.md")"
		if [ ! -f "$f/AGENTS.local.md" ]; then no_local+=("$m")
		elif [ -z "$local_bytes" ]; then unread+=("$m/AGENTS.local.md")
		elif [ "$local_bytes" -gt 4096 ]; then big+=("$m ${local_bytes}B"); fi
		[ "${local_bytes:-0}" -gt "$largest" ] && largest="$local_bytes"
		# 2048：dsh 给每个文件加的标题和外框
		total=$(( ${global_bytes:-0} + ${mod_bytes:-0} + ${local_bytes:-0} + 2048 ))
		[ "$total" -gt "$budget" ] && over+=("$m ${total}B")
	done
	if [ ${#unread[@]} -gt 0 ]; then add FAIL "9 准则额度" "$DSH_USER 读不到（会话不会加载）：${unread[*]}"; fi
	if [ ${#no_local[@]} -gt 0 ]; then add FAIL "9 模块踩坑本" "缺少 AGENTS.local.md：${no_local[*]}"
	elif [ ${#big[@]} -gt 0 ]; then add FAIL "9 模块踩坑本" "超过 4096 字节：${big[*]}"
	else add PASS "9 模块踩坑本" "都在，最大 ${largest} 字节"; fi
	if [ ${#unread[@]} -gt 0 ]; then :
	elif [ ${#over[@]} -gt 0 ]; then add FAIL "9 准则额度" "超出 maxBytes ${budget}，dsh 会丢掉全局准则：${over[*]}"
	else add PASS "9 准则额度" "全局 + 模块准则 + 踩坑本都在 maxBytes ${budget} 以内"; fi
	# 只看上次快照的结果，不手动触发（触发会提交一次快照）
	local timer result load
	timer="$(systemctl is-active pod-history.timer 2>/dev/null)"
	load="$(systemctl show pod-history.service -p LoadState --value 2>/dev/null)"
	# 未安装的单元 Result 也是 success，要先看 LoadState
	result="$(systemctl show pod-history.service -p Result --value 2>/dev/null)"
	if [ "$load" != loaded ]; then add FAIL "9 每日快照" "pod-history.service 未安装（LoadState ${load:-未知}）"
	elif [ "$timer" = active ] && [ "$result" = success ]; then add PASS "9 每日快照" "pod-history.timer active，上次结果 success"
	else add FAIL "9 每日快照" "pod-history.timer ${timer:-未知}，上次结果 ${result:-未知}"; fi
}

# 10 账号与敏感文件：只 stat，不打开
expect_mode() {
	local name="$1" file="$2" want="$3" got
	if [ ! -e "$file" ]; then add FAIL "10 $name" "$file 不存在"; return; fi
	got="$(fmode "$file")"
	if [ "$got" = "$want" ]; then add PASS "10 $name" "$got"
	else add FAIL "10 $name" "$got（应为 $want）"; fi
}

check_accounts() {
	expect_mode "~/.dsh 目录" "$DSH_HOME" "700 dsh:dsh"
	expect_mode "凭据文件" "$DSH_HOME/.credentials.yaml" "600 dsh:dsh"
	expect_mode "Cordis 补丁" "$DSH_HOME/profiles/$DSH_PROFILE/cordis.patch.yml" "600 dsh:dsh"
	if [ -r "$(dirname "$ENV_FILE")" ] && [ -e "$ENV_FILE" ] || [ "$IS_ROOT" = 1 ]; then
		expect_mode "环境变量文件" "$ENV_FILE" "600 root:root"
	else
		add SKIP "10 环境变量文件" "$ENV_FILE 看不到"
	fi
	local groups
	groups="$(id -nG dsh 2>/dev/null)"
	if [ -z "$groups" ]; then add FAIL "10 dsh 无 sudo" "没有 dsh 账号"
	elif grep -qwE 'wheel|sudo|admin' <<<"$groups"; then add FAIL "10 dsh 无 sudo" "dsh 在特权组里：$groups"
	elif [ "$IS_ROOT" = 1 ]; then
		if sudo -n -l -U dsh 2>/dev/null | grep -q 'may run'; then add FAIL "10 dsh 无 sudo" "sudo -l -U dsh 列出了可执行命令"
		else add PASS "10 dsh 无 sudo" "不在特权组，sudoers 里也没有"; fi
	else
		add PASS "10 dsh 无 sudo" "不在 wheel/sudo 组（sudoers 要 root 才能查）"
	fi
	# 浏览器容器只用数字 UID/GID 1002，宿主机上不必有同名账号
	local entry shell
	entry="$(getent passwd podbrowser 2>/dev/null || getent passwd "$BROWSER_UID" 2>/dev/null)"
	shell="${entry##*:}"
	case "$entry" in
		"") add PASS "10 浏览器 UID 不能登录" "UID $BROWSER_UID 没有对应账号" ;;
		*) case "$shell" in
			*/nologin|*/false) add PASS "10 浏览器 UID 不能登录" "${entry%%:*} 的 shell 是 $shell" ;;
			*) add FAIL "10 浏览器 UID 不能登录" "${entry%%:*} 的 shell 是 ${shell:-空}" ;;
		esac ;;
	esac
}

check_manual() {
	add SKIP "4 Web UI 与 Glow 主题" "人工：浏览器打开公网地址看品牌标、侧栏和深浅色切换"
	add SKIP "5 邮件插件" "人工：在 Inbox 会话里调用 email_health"
	add SKIP "8 MCP 隔离实测" "人工：实测读凭据会命中 fence_secret 审计，脚本不做"
}

check_base
check_journal
check_syntax
check_unit_tests
check_browser
check_fences
check_mcp
check_memory
check_accounts
check_manual

fails=0; passes=0; skips=0
for l in "${LINES[@]}"; do
	case "$l" in FAIL*) fails=$((fails+1)) ;; PASS*) passes=$((passes+1)) ;; SKIP*) skips=$((skips+1)) ;; esac
done
if [ "$fails" -gt 0 ]; then overall=FAIL; else overall=PASS; fi
target="127.0.0.1:$VERIFY_PORT"; [ "$TRIAL" = 1 ] && target="$target（试验实例）"
report() {
	echo "总体 $overall（FAIL $fails · PASS $passes · SKIP $skips）· $target · $(TZ=Asia/Shanghai date '+%F %H:%M') CST"
	local level l
	for level in FAIL PASS SKIP; do
		for l in "${LINES[@]}"; do [[ "$l" == "$level "* ]] && echo "$l"; done
	done
}

# 先写临时文件再改名：读的一方（Ops 巡检）不会读到半份；改名只替换目录项，不跟随目标上的符号链接
save_report() {
	local dir="$1" tmp="" copy="" old
	mkdir -p "$dir" && tmp="$(mktemp "$dir/.latest.XXXXXX")" && copy="$(mktemp "$dir/.copy.XXXXXX")" \
		|| { rm -f ${tmp:+"$tmp"}; return 1; }
	report >"$tmp" && chmod 644 "$tmp" && cat "$tmp" >"$copy" && chmod 644 "$copy" \
		&& mv -f "$copy" "$dir/$(TZ=Asia/Shanghai date +%Y%m%d-%H%M%S).txt" \
		&& mv -f "$tmp" "$dir/latest.txt" || { rm -f "$tmp" "$copy"; return 1; }
	ls -1 "$dir" | grep -E '^[0-9]{8}-[0-9]{6}\.txt$' | sort -r | tail -n +$((SAVE_KEEP + 1)) \
		| while IFS= read -r old; do rm -f "$dir/$old"; done
}

report
if [ -n "$SAVE_DIR" ] && ! save_report "$SAVE_DIR"; then
	echo "结果没能写进 $SAVE_DIR" >&2
	exit 2
fi
[ "$fails" -eq 0 ]
