#!/usr/bin/env bash
# Ops 巡检：只读。不重启、不改配置、不向邻居服务发请求（邻居只看端口在不在听）。
# 用法：bin/check.sh [--save]   --save 时同时写 reports/YYYY-MM-DD-HHMM.txt（CST）
# 输出：第一行总体结论，之后一项一行：「级别 | 项目 | 结果」。级别 FAIL > WARN > OK > INFO。
# 还会读 root 定时部署自检的最新结果（/var/lib/pod-verify/latest.txt），有 FAIL 就报「部署自检」FAIL。
# 会顺带跑 bin/scan.py（系统更新、需要重启、npm 依赖漏洞、Node/dsh/xray/tailscale 新版本），详情见 reports/scan-detail-latest.txt
set -u
export LC_ALL=C
HERE="$(cd "$(dirname "$0")/.." && pwd)"
# 公网域名不进仓库：先看环境变量 OPS_DOMAIN，没有就读本目录的 domain 文件（一行，git 忽略）
DOMAIN="${OPS_DOMAIN:-$(head -n1 "$HERE/domain" 2>/dev/null | tr -d '[:space:]')}"
NET_TIMEOUT=6

# 阈值
DISK_WARN=80; DISK_FAIL=90          # / 已用百分比
INODE_WARN=80
MEM_WARN_MB=1024; MEM_FAIL_MB=512   # MemAvailable
CERT_WARN_DAYS=14; CERT_FAIL_DAYS=7
TRASH_WARN_MB=500

# 必须在听的端口：「地址:端口|名字|缺了算什么级别」
EXPECTED_PORTS=(
	"127.0.0.1:3083|dsh-personal|FAIL"
	"127.0.0.1:7865|模型网关|FAIL"
	"100.64.0.6:7865|模型网关(tailnet)|WARN"
	"172.17.0.1:7863|workbuddy2api|WARN"
	"*:443|lucky 入口|FAIL"
	"*:16601|lucky 面板|WARN"
	"*:25774|komari|WARN"
	"127.0.0.1:8080|xray|WARN"
	"127.0.0.1:8443|xray|WARN"
	"0.0.0.0:22|sshd|FAIL"
	"127.0.0.1:3000|Pod 浏览器看屏|WARN"
	"127.0.0.1:9224|Pod 浏览器 CDP|WARN"
)
# 只看是否 active 的服务（邻居只看状态，不碰）
SERVICES=(dsh-personal lucky komari xray tailscaled docker sshd firewalld fail2ban)

LINES=()
add() { LINES+=("$1 | $2 | $3"); }

# 监听列表：优先 ss，本机没装 ss 就用 netstat 回退（缺工具时返回非 0，别当成「全都没在听」）
# ss 在 /usr/sbin，dsh-personal 的 PATH 里没有这一层，所以直接按绝对路径找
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

# 地址规范化：通配地址（*、0.0.0.0、::、[::]）统一成 *，方便和预期端口逐字比对
norm_addr() {
	local a="$1" host port
	case "$a" in
		*:*:*) host="${a%:*}"; port="${a##*:}" ;;   # IPv6，按最后一个冒号切
		*:*)   host="${a%:*}"; port="${a##*:}" ;;
		*)     printf '%s\n' "$a"; return 0 ;;
	esac
	# ss 写成 [::1]、100.64.0.6%tailscale0，netstat 写成 ::1、100.64.0.6：去掉方括号和网卡后缀，两边才对得上
	host="${host%%\%*}"; host="${host#[}"; host="${host%]}"
	case "$host" in
		""|"*"|"0.0.0.0"|"::"|"::0") host="*" ;;
	esac
	printf '%s:%s\n' "$host" "$port"
}

check_services() {
	local s state bad=()
	for s in "${SERVICES[@]}"; do
		state="$(systemctl is-active "$s" 2>/dev/null)"
		[ "$state" = "active" ] || bad+=("$s=$state")
	done
	if [ ${#bad[@]} -eq 0 ]; then
		add OK "服务" "${#SERVICES[@]} 个都在运行"
	else
		local level=WARN
		case " ${bad[*]} " in *" dsh-personal="*|*" tailscaled="*|*" sshd="*|*" lucky="*) level=FAIL ;; esac
		add "$level" "服务" "没在运行：${bad[*]}"
	fi
	local since restarts
	since="$(systemctl show dsh-personal -p ActiveEnterTimestamp --value 2>/dev/null)"
	restarts="$(systemctl show dsh-personal -p NRestarts --value 2>/dev/null)"
	add INFO "dsh 运行自" "${since:-未知}（自动重启 ${restarts:-?} 次）"
}

check_ports() {
	local listening entry addr name level want missing=() worst=OK known extra raw
	if ! listening="$(list_listeners)" || [ -z "${listening//[[:space:]]/}" ]; then
		add WARN "端口" "拿不到监听列表（ss 和 netstat 都不可用？）"
		return
	fi
	listening="$(printf '%s\n' "$listening" | while IFS= read -r raw; do [ -n "$raw" ] && norm_addr "$raw"; done | sort -u)"
	for entry in "${EXPECTED_PORTS[@]}"; do
		IFS='|' read -r addr name level <<<"$entry"
		want="$(norm_addr "$addr")"
		if ! grep -qxF "$want" <<<"$listening"; then
			missing+=("$name($addr)")
			[ "$level" = FAIL ] && worst=FAIL
			[ "$level" = WARN ] && [ "$worst" = OK ] && worst=WARN
		fi
	done
	if [ ${#missing[@]} -eq 0 ]; then
		add OK "端口" "${#EXPECTED_PORTS[@]} 个预期端口都在听"
	else
		add "$worst" "端口" "没在听：${missing[*]}"
	fi
	# 预期之外的监听（44321 未查明、tailscale 自己的临时端口除外）
	# *:111 rpcbind：2026-11-09 Doubles 确认由防火墙拦住、未对公网开放，故不再算「预期外」；
	# 注意安全控制点在防火墙侧，防火墙规则一变就要重新评估这一条。
	known="$( { printf '%s\n' "${EXPECTED_PORTS[@]}" | cut -d'|' -f1; printf '%s\n' "127.0.0.1:44321" "::1:44321" "*:111"; } \
		| while IFS= read -r raw; do [ -n "$raw" ] && norm_addr "$raw"; done | sort -u)"
	extra="$(grep -vxF -f <(printf '%s\n' "$known") <<<"$listening" \
		| grep -vE '^(100\.100\.1\.6:|fd7a:115c:a1e0:)' | tr '\n' ' ')"
	[ -n "${extra// /}" ] && add WARN "新监听" "预期之外：$extra"
}

# 跑失败的 systemd 单元（含定时任务，如 aide-check）；看原因要 root 读 journal
check_failed_units() {
	local failed
	failed="$(systemctl --failed --no-legend --plain 2>/dev/null | awk '{print $1}' | tr '\n' ' ')"
	if [ -n "${failed// /}" ]; then add WARN "失败的单元" "${failed% }"
	else add OK "失败的单元" "没有"; fi
}

check_disk_mem() {
	local use iuse avail_mb swap_used load
	use="$(df -P / | awk 'NR==2{gsub("%","",$5); print $5}')"
	iuse="$(df -Pi / | awk 'NR==2{gsub("%","",$5); print $5}')"
	local free_h; free_h="$(df -Ph / | awk 'NR==2{print $4}')"
	if [ "$use" -ge "$DISK_FAIL" ]; then add FAIL "磁盘" "已用 ${use}%，剩 ${free_h}"
	elif [ "$use" -ge "$DISK_WARN" ]; then add WARN "磁盘" "已用 ${use}%，剩 ${free_h}"
	else add OK "磁盘" "已用 ${use}%，剩 ${free_h}"; fi
	[ "${iuse:-0}" -ge "$INODE_WARN" ] && add WARN "inode" "已用 ${iuse}%"

	avail_mb="$(awk '/^MemAvailable:/{print int($2/1024)}' /proc/meminfo)"
	swap_used="$(awk '/^SwapTotal:/{t=$2} /^SwapFree:/{f=$2} END{print int((t-f)/1024)}' /proc/meminfo)"
	if [ "$avail_mb" -lt "$MEM_FAIL_MB" ]; then add FAIL "内存" "可用 ${avail_mb}M，swap 用了 ${swap_used}M"
	elif [ "$avail_mb" -lt "$MEM_WARN_MB" ]; then add WARN "内存" "可用 ${avail_mb}M，swap 用了 ${swap_used}M"
	else add OK "内存" "可用 ${avail_mb}M，swap 用了 ${swap_used}M"; fi

	load="$(cut -d' ' -f1-3 /proc/loadavg)"
	local cpus; cpus="$(nproc)"
	if awk -v l="${load%% *}" -v c="$cpus" 'BEGIN{exit !(l > c*1.5)}'; then add WARN "负载" "$load（${cpus} 核）"
	else add OK "负载" "$load（${cpus} 核）"; fi
}

check_cert() {
	local end end_s now_s days
	[ -n "$DOMAIN" ] || { add WARN "证书" "没配公网域名（$HERE/domain），没查"; return; }
	end="$(echo | timeout 8 openssl s_client -connect "$DOMAIN:443" -servername "$DOMAIN" 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)"
	if [ -z "$end" ]; then add FAIL "证书" "拿不到 $DOMAIN 的证书"; return; fi
	end_s="$(date -d "$end" +%s)"; now_s="$(date +%s)"; days=$(( (end_s - now_s) / 86400 ))
	if [ "$days" -lt "$CERT_FAIL_DAYS" ]; then add FAIL "证书" "$days 天后过期（$(TZ=Asia/Shanghai date -d "$end" +%F)）"
	elif [ "$days" -lt "$CERT_WARN_DAYS" ]; then add WARN "证书" "$days 天后过期（$(TZ=Asia/Shanghai date -d "$end" +%F)）"
	else add OK "证书" "还有 $days 天（$(TZ=Asia/Shanghai date -d "$end" +%F)）"; fi
}

http_code() { curl -s -o /dev/null -w '%{http_code}' --max-time "$2" "$1" 2>/dev/null; }

check_entry() {
	local hdr root events
	[ -n "$DOMAIN" ] || { add WARN "公网入口" "没配公网域名（$HERE/domain），没查"; return; }
	hdr="$(curl -s -o /dev/null -D - --max-time "$NET_TIMEOUT" "https://$DOMAIN/" 2>/dev/null | tr -d '\r')"
	root="$(awk 'NR==1{print $2}' <<<"$hdr")"
	case "$root" in
		401|403)
			# 前面应该有 Lucky 的 Basic 登录（2026-11-05 加的）；没有 Basic 头说明只剩 dsh 自己的 401
			if grep -qi '^www-authenticate: *basic' <<<"$hdr"; then add OK "公网入口" "要登录才能进（Basic，$root）"
			else add WARN "公网入口" "只剩 dsh 自己的登录（$root），Lucky 的 Basic 登录没生效"; fi ;;
		200) add FAIL "公网入口" "不用登录就能打开（200）" ;;
		*) add FAIL "公网入口" "打不开（${root:-000}）" ;;
	esac
	# /plugins/events 是长连接，curl 会在超时后退出；有状态码就够了
	events="$(http_code "https://$DOMAIN/plugins/events" 3)"
	case "$events" in
		401|403) add OK "插件接口" "要登录（$events）" ;;
		200) add WARN "插件接口" "不登录也能访问（外网能看到插件清单和版本）" ;;
		*) add INFO "插件接口" "状态 ${events:-000}" ;;
	esac
}

check_outbound() {
	local a b
	a="$(http_code https://www.baidu.com/ "$NET_TIMEOUT")"
	b="$(http_code https://github.com/ "$NET_TIMEOUT")"
	local ok=0
	[[ "$a" =~ ^[23] ]] && ok=$((ok+1))
	[[ "$b" =~ ^[23] ]] && ok=$((ok+1))
	case "$ok" in
		2) add OK "外网" "baidu $a · github $b" ;;
		1) add WARN "外网" "baidu ${a:-000} · github ${b:-000}" ;;
		*) add FAIL "外网" "都连不上（baidu ${a:-000} · github ${b:-000}）" ;;
	esac
}

check_sizes() {
	local trash_mb
	trash_mb="$(du -sm /home/dsh/work/.trash 2>/dev/null | cut -f1)"
	local summary
	summary="$(for p in /home/dsh/.npm /home/dsh/work/.trash /home/dsh/work/.scratch /home/dsh/.dsh/sessions; do
		printf '%s %s · ' "${p#/home/dsh/}" "$(du -sh "$p" 2>/dev/null | cut -f1)"; done)"
	if [ "${trash_mb:-0}" -ge "$TRASH_WARN_MB" ]; then add WARN "占用" "${summary% · }（回收站超过 ${TRASH_WARN_MB}M）"
	else add INFO "占用" "${summary% · }"; fi
}

# 从 /usage 输出里取某个池某一档的百分比：$1=输出 $2=池名 $3=档位关键字（Weekly / Five Hour）。
# 输出是制表符表格：池名、档位名、百分比、重置时间。取不到就输出空。
quota_pct() {
	printf '%s\n' "$1" | awk -F'\t' -v p="$2" -v k="$3" '$1==p && index($2,k){gsub(/%/,"",$3); print $3; exit}'
}

# AI 额度（Antigravity）：三个池各报一行 —— Argon、通用 Gemini 池、Claude/GPT 池。
# Argon 单独一行：通用池 100% 不代表 Argon 有额度，反过来也一样。
# agy 不在 PATH（在 ~/.local/bin）；必须带 --log-file，否则 ~/.gemini 只读会往 stderr 刷 ERROR，
# 用 2>&1 会把成功当失败；~/agy/run.sh 会忽略参数进 ACP，不能用来查额度。失败只报 WARN，不影响整体结论。
# agy 会自我更新、改写 ~/.local/bin/agy，命中 fence_tamper。Ops 沙箱里那里本来只读；
# 可写时（沙箱外手动跑、「完全访问」）套一层 bwrap 把它挂成只读，和 pod-gemini/sandbox.sh 一样；没有 bwrap 就不查。
check_ai_quota() {
	local agy=/home/dsh/.local/bin/agy bwrap=/usr/bin/bwrap out argon gw gh cw ch
	local bindir="${agy%/*}" run=()
	[ -x "$agy" ] || { add WARN "Gemini 额度" "找不到 $agy"; return; }
	if [ -w "$bindir" ] || [ -w "$agy" ]; then
		[ -x "$bwrap" ] || { add WARN "Gemini 额度" "没查：agy 所在目录可写又没有 bwrap，查额度会让它自我更新"; return; }
		run=("$bwrap" --dev-bind / / --ro-bind "$bindir" "$bindir" --die-with-parent)
	fi
	out="$(timeout 60 ${run[@]+"${run[@]}"} "$agy" -p "/usage" --log-file /tmp/agy-usage.log 2>/dev/null)"
	[ -n "${out//[[:space:]]/}" ] || { add WARN "Gemini 额度" "取不到 /usage 输出"; return; }
	argon="$(quota_pct "$out" "Gemini 4 Argon" "Weekly")"
	gw="$(quota_pct "$out" "Gemini Models" "Weekly")"
	gh="$(quota_pct "$out" "Gemini Models" "Five Hour")"
	cw="$(quota_pct "$out" "Claude and GPT models" "Weekly")"
	ch="$(quota_pct "$out" "Claude and GPT models" "Five Hour")"

	if [ -n "$argon" ]; then add INFO "Gemini 额度" "Argon 剩 ${argon}%"
	else add WARN "Gemini 额度" "取不到 Gemini 4 Argon 那一行"; fi
	if [ -n "$gw" ] && [ -n "$gh" ]; then add INFO "Gemini 额度" "通用池 周 ${gw}% · 5h ${gh}%"
	else add WARN "Gemini 额度" "通用池缺行（Gemini Models 的 Weekly / Five Hour）"; fi
	if [ -n "$cw" ] && [ -n "$ch" ]; then add INFO "Claude 额度" "周 ${cw}% · 5h ${ch}%"
	else add WARN "Claude 额度" "Claude/GPT 池缺行（Weekly / Five Hour）"; fi
}

# 部署自检：root 定时跑 verify-e2e.sh（pod-verify.timer，开机 10 分钟后、每天 07:40）留下的最新结果，这里只读
VERIFY_RESULT="${VERIFY_RESULT:-/var/lib/pod-verify/latest.txt}"
VERIFY_DUE_MIN=$((7 * 60 + 40))
VERIFY_GRACE_MIN=15
check_verify() {
	local f="$VERIFY_RESULT" when age_h fails items summary now mtime cst due
	if [ ! -r "$f" ]; then add WARN "部署自检" "没有结果（pod-verify.timer 没装或还没跑过）"; return; fi
	when="$(head -n 1 "$f" | sed -n 's/.*· \([0-9-]* [0-9:]*\) CST$/\1/p')"
	now="$(date +%s)"; mtime="$(date -r "$f" +%s)"; age_h=$(( (now - mtime) / 3600 ))
	# 最近一次应该跑完的 07:40（CST 固定 UTC+8）：早于它的结果就是定时自检漏跑了
	cst=$(( (now + 8 * 3600) % 86400 ))
	due=$(( now - cst + VERIFY_DUE_MIN * 60 ))
	[ "$cst" -lt $(( (VERIFY_DUE_MIN + VERIFY_GRACE_MIN) * 60 )) ] && due=$(( due - 86400 ))
	fails="$(grep -c '^FAIL | ' "$f")"
	items="$(awk -F' [|] ' '$1 == "FAIL" { sub(/^[0-9]+ /, "", $2); if (!seen[$2]++) out = out (out ? "、" : "") $2 } END { print out }' "$f")"
	summary="$(head -n 1 "$f" | sed -n 's/^总体 [A-Z]*（\(FAIL [0-9]* · PASS [0-9]* · SKIP [0-9]*\)）.*/\1/p')"
	if [ -z "$summary" ]; then add WARN "部署自检" "结果文件看不懂：$f"
	# 漏跑本身就是 FAIL（项目名不变，当天去重照旧）；不拿旧结果当新的 FAIL 或「已恢复」
	elif [ "$mtime" -lt "$due" ]; then
		add FAIL "部署自检" "定时自检没按时跑：上次结果是 $age_h 小时前（那次 $fails 项 FAIL）"
	elif [ "$fails" -gt 0 ]; then add FAIL "部署自检" "$fails 项 FAIL：$items（${when:-时间未知} 那次）"
	else add OK "部署自检" "全部通过（${when:-时间未知}，${summary#FAIL 0 · }）"; fi
	return 0
}

# watchlist.md 里的到期事项：「- YYYY-MM-DD | 事项 | 提前几天提醒」
check_watchlist() {
	local file="$HERE/watchlist.md" today_s line date item ahead d_s days
	[ -f "$file" ] || return
	today_s="$(TZ=Asia/Shanghai date -d "$(TZ=Asia/Shanghai date +%F)" +%s)"
	while IFS= read -r line; do
		[[ "$line" =~ ^-\ ([0-9]{4}-[0-9]{2}-[0-9]{2})\ \|\ ([^|]+)\|\ *([0-9]+) ]] || continue
		date="${BASH_REMATCH[1]}"; item="${BASH_REMATCH[2]% }"; ahead="${BASH_REMATCH[3]}"
		d_s="$(TZ=Asia/Shanghai date -d "$date" +%s 2>/dev/null)" || continue
		days=$(( (d_s - today_s) / 86400 ))
		if [ "$days" -lt 0 ]; then add FAIL "到期" "$item：已过期 $(( -days )) 天（$date）"
		elif [ "$days" -le "$ahead" ]; then add WARN "到期" "$item：还剩 $days 天（$date）"
		fi
	done <"$file"
}

# 更新与漏洞扫描（bin/scan.py，只读）：一开始就在后台跑，和下面各项同时进行，最后把结果并进来
SCAN_TIMEOUT=30
scan_out="$(mktemp /tmp/ops-scan-out.XXXXXX)"
timeout "$SCAN_TIMEOUT" /usr/bin/python3 -I "$HERE/bin/scan.py" >"$scan_out" 2>/dev/null &
scan_pid=$!

collect_scan() {
	local status=0 l
	wait "$scan_pid" || status=$?
	if [ "$status" -eq 124 ]; then
		add INFO "更新与漏洞" "扫描超过 ${SCAN_TIMEOUT} 秒没跑完，这次没有结果"
	elif [ ! -s "$scan_out" ]; then
		add INFO "更新与漏洞" "扫描没跑成（退出码 $status）"
	else
		while IFS= read -r l; do [[ "$l" =~ ^(FAIL|WARN|OK|INFO)\ \|\  ]] && LINES+=("$l"); done <"$scan_out"
	fi
	rm -f "$scan_out"
}

check_services
check_failed_units
check_ports
check_disk_mem
check_cert
check_entry
check_outbound
check_sizes
check_ai_quota
check_watchlist
check_verify
collect_scan

# 额度取不到只是该池那一行 WARN，不算进总体（准则：不影响整体结论）。
fails=0; warns=0
for l in "${LINES[@]}"; do
	case "$l" in
		"WARN | Gemini 额度 | "*|"WARN | Claude 额度 | "*) ;;
		FAIL*) fails=$((fails+1)) ;;
		WARN*) warns=$((warns+1)) ;;
	esac
done
if [ "$fails" -gt 0 ]; then overall=FAIL; elif [ "$warns" -gt 0 ]; then overall=WARN; else overall=OK; fi
now="$(TZ=Asia/Shanghai date '+%F %H:%M')"

report() {
	echo "总体 $overall（FAIL $fails · WARN $warns）· $now CST"
	local level l
	for level in FAIL WARN OK INFO; do
		for l in "${LINES[@]}"; do [[ "$l" == "$level "* ]] && echo "$l"; done
	done
}

if [ "${1:-}" = "--save" ]; then
	mkdir -p "$HERE/reports"
	out="$HERE/reports/$(TZ=Asia/Shanghai date +%F-%H%M).txt"
	report | tee "$out"
else
	report
fi
