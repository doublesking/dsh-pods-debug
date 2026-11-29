// 左下角头像菜单：判断 dsh-auth-gate 登录插件在不在，并据此列出菜单项。纯函数，不碰 DOM，便于单测。

export const GATE_STATUS_PATH = "/auth/status";
export const GATE_LOGOUT_URL = "/auth/logout?next=/";
export const GATE_ACCOUNT_SECTION = ["账号安全", "Account security"];

/**
 * 把 `/auth/status` 的响应归一成 { installed, authenticated, name }。
 * 没装插件时 dsh 会回首页 HTML 或 401 纯文本，只有 JSON 且带布尔 `authenticated` 才算装了。
 */
export function parseGateStatus(contentType, text) {
	const none = { installed: false, authenticated: false, name: null };
	if (typeof contentType !== "string" || !/\bapplication\/json\b/i.test(contentType)) return none;
	let body;
	try {
		body = JSON.parse(text);
	} catch {
		return none;
	}
	if (typeof body !== "object" || body === null || typeof body.authenticated !== "boolean") return none;
	return { installed: true, authenticated: body.authenticated, name: typeof body.name === "string" && body.name !== "" ? body.name : null };
}

/** 两套皮肤：glow（默认）和 classic（Glow 之前的 dsh 原生配色）。浅色/深色由左下角的图标切换，两套皮肤都有浅色和深色。 */
export function normalizeSkin(value) {
	return value === "classic" ? "classic" : "glow";
}

const SKIN_LABELS = { glow: "Glow", classic: "经典" };

/** 主题子菜单里点的那项对应的皮肤。 */
export function skinOfChoice(id) {
	return id === "theme-classic" ? "classic" : "glow";
}

/** 「主题」子菜单：返回 + Glow / 经典 二选一（checked 标出当前那个）。 */
export function themeMenuItems({ skin }) {
	const current = normalizeSkin(skin);
	return [
		{ id: "back", label: "返回", keepOpen: true },
		"sep",
		{ id: "theme-glow", label: SKIN_LABELS.glow, hint: "微光磨砂", checked: current === "glow" },
		{ id: "theme-classic", label: SKIN_LABELS.classic, hint: "dsh 原生配色", checked: current === "classic" }
	];
}

/**
 * 主菜单项：{ id, label, hint?, disabled?, submenu?, keepOpen? } 或 "sep"。gate 为 null 表示还在探测。
 * 「主题」「每日账本」「最近记忆」点开是子菜单；「搜索账本和记忆」打开搜索面板；改密码在插件没装时置灰并说明原因；退出登录只在插件装了且已登录时出现。
 */
export function accountMenuItems({ skin, gate }) {
	const checking = gate === null;
	const ready = gate !== null && gate.installed && gate.authenticated;
	const passwordHint = checking ? "正在检查登录插件…" : ready ? "dsh-auth-gate · 账号安全" : "需要先启用登录插件";
	const items = [
		{ id: "theme", label: "主题", hint: SKIN_LABELS[normalizeSkin(skin)], submenu: true, keepOpen: true },
		{ id: "ledger", label: "每日账本", hint: "最近 7 天，只读", submenu: true, keepOpen: true },
		{ id: "memory", label: "最近记忆", hint: "长期记忆，只读", submenu: true, keepOpen: true },
		{ id: "search", label: "搜索账本和记忆", hint: "按关键词查找" },
		{ id: "settings", label: "设置", hint: "个人资料、模型、插件等" },
		"sep",
		{ id: "password", label: "修改密码", hint: passwordHint, disabled: !ready }
	];
	if (ready) items.push({ id: "logout", label: "退出登录" });
	return items;
}

export const LEDGER_FOLDER = ".agent-log";
export const MEMORY_FOLDER = "memory";
const LEDGER_FILE = /^(\d{4})-(\d{2})-(\d{2})\.md$/;
const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

/** 本地日期 YYYY-MM-DD（账本按 CST 日期命名，浏览器在同一时区）。 */
export function localDay(date) {
	const pad = (n) => String(n).padStart(2, "0");
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 账本目录列表 → 最近 limit 天，新的在前：{ path, label, hint }。 */
/** 只留 now 往前 days 天内（含今天）的账本日；目录里的日期可能有缺口，按条数截不等于按天数截。 */
export function ledgerWithinDays(days, now, span) {
	const cutoff = localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (span - 1)));
	return (days ?? []).filter((day) => day.path.slice(LEDGER_FOLDER.length + 1, LEDGER_FOLDER.length + 11) >= cutoff);
}

export function pickLedgerDays(entries, now, limit = 7) {
	const today = localDay(now);
	const yesterday = localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
	return (entries ?? [])
		.filter((e) => e?.type === "file" && LEDGER_FILE.test(e.name))
		.map((e) => e.name)
		.sort()
		.reverse()
		.slice(0, limit)
		.map((name) => {
			const [, y, m, d] = name.match(LEDGER_FILE);
			const day = name.slice(0, 10);
			const weekday = WEEKDAYS[new Date(Number(y), Number(m) - 1, Number(d)).getDay()];
			const hint = day === today ? "今天" : day === yesterday ? "昨天" : `${Number(y) === now.getFullYear() ? "" : `${y}年`}${weekday}`;
			return { path: `${LEDGER_FOLDER}/${name}`, label: `${Number(m)}月${Number(d)}日`, hint };
		});
}

function modifiedAt(entry) {
	for (const key of ["mtimeMs", "mtime", "modifiedAt", "updatedAt"]) {
		const value = entry?.[key];
		const time = typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : Number.NaN;
		if (Number.isFinite(time)) return time;
	}
	return Number.NaN;
}

/** 记忆目录列表 → 索引在前，其余按修改时间新的在前（列表没有时间就按名字），最多 limit 条：{ path, label, hint }。 */
export function pickRecentMemories(entries, now, limit = 8) {
	const files = (entries ?? []).filter((e) => e?.type === "file" && typeof e.name === "string" && e.name.endsWith(".md"));
	const index = files.find((e) => e.name === "INDEX.md");
	const rest = files
		.filter((e) => e !== index)
		.sort((a, b) => {
			const ta = modifiedAt(a);
			const tb = modifiedAt(b);
			if (Number.isFinite(ta) || Number.isFinite(tb)) return (Number.isFinite(tb) ? tb : -Infinity) - (Number.isFinite(ta) ? ta : -Infinity);
			return a.name.localeCompare(b.name);
		})
		.slice(0, limit)
		.map((e) => {
			const time = modifiedAt(e);
			return { path: `${MEMORY_FOLDER}/${e.name}`, label: e.name.replace(/\.md$/, ""), hint: Number.isFinite(time) ? relativeDay(time, now) : undefined };
		});
	return index === undefined ? rest : [{ path: `${MEMORY_FOLDER}/INDEX.md`, label: "记忆索引", hint: "INDEX.md" }, ...rest];
}

function relativeDay(time, now) {
	const then = new Date(time);
	const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(then.getFullYear(), then.getMonth(), then.getDate())) / 86400000);
	if (days <= 0) return "今天更新";
	if (days === 1) return "昨天更新";
	if (days < 7) return `${days} 天前更新`;
	return `${then.getMonth() + 1}月${then.getDate()}日更新`;
}

/**
 * 「每日账本」「最近记忆」子菜单：返回 + 文件列表。state: { status: "loading" | "ok" | "error" | "no-router", files }。
 * 点文件打开只读查看；「按关键词搜索」打开搜索面板，范围就是这个子菜单（账本搜最近 SEARCH_LEDGER_DAYS 天，不止菜单里的 7 天）。
 */
export function fileMenuItems(kind, state) {
	const items = [
		{ id: "back", label: "返回", keepOpen: true },
		{ id: "search", label: "按关键词搜索", hint: kind === "ledger" ? `最近 ${SEARCH_LEDGER_DAYS} 天` : "全部记忆" },
		"sep"
	];
	const status = state?.status ?? "loading";
	if (status === "ok" && state.files.length > 0) {
		for (const file of state.files) items.push({ id: `open:${file.path}`, label: file.label, hint: file.hint, keepOpen: true });
		return items;
	}
	const empty = kind === "ledger" ? "还没有账本" : "还没有记忆";
	const text = status === "loading" ? "正在读取…" : status === "no-router" ? "主会话还没加载" : status === "error" ? "读取失败，稍后再试" : empty;
	items.push({ id: "placeholder", label: text, disabled: true });
	return items;
}

export const PROFILE_NAME_MAX = 24;
export const DEFAULT_OWNER = { name: "Pod User", initials: "PU" };

/** 设置里填的显示名：去掉首尾空白和换行，最多 PROFILE_NAME_MAX 个字。 */
export function normalizeDisplayName(value) {
	if (typeof value !== "string") return "";
	return [...value.replace(/\s+/g, " ").trim()].slice(0, PROFILE_NAME_MAX).join("");
}

/** 头像里的字：中文名取第一个字；英文两个词以上取前两个词的首字母，一个词取前两个字母。 */
export function initialsOf(name) {
	const clean = normalizeDisplayName(name);
	if (clean === "") return "";
	const chars = [...clean];
	if (/\p{Script=Han}/u.test(chars[0])) return chars[0];
	const words = clean.split(" ").filter(Boolean);
	if (words.length >= 2) return [...words[0]][0].concat([...words[1]][0]).toUpperCase();
	return chars.slice(0, 2).join("").toUpperCase();
}

/** 左下角显示谁：设置里填的显示名 > 登录插件的用户名 > 默认。 */
export function ownerIdentity(profileName, gate) {
	const custom = normalizeDisplayName(profileName);
	if (custom !== "") return { name: custom, initials: initialsOf(custom) };
	const login = gate !== null && gate !== undefined && gate.installed && gate.authenticated ? normalizeDisplayName(gate.name ?? "") : "";
	if (login !== "") return { name: login, initials: initialsOf(login) };
	return DEFAULT_OWNER;
}

/**
 * 阅读页里的切换：在同一个列表（账本新→旧、记忆按菜单顺序）里找前后两篇。
 * 账本左边是前一天（更早）、右边是后一天；记忆左边上一篇、右边下一篇。到头的那边为 null。
 */
export function readerNav(kind, files, path) {
	const list = files ?? [];
	const index = list.findIndex((file) => file.path === path);
	if (index < 0) return { position: 0, total: list.length, prev: null, next: null, prevLabel: "", nextLabel: "" };
	const ledger = kind === "ledger";
	const prev = (ledger ? list[index + 1] : list[index - 1]) ?? null;
	const next = (ledger ? list[index - 1] : list[index + 1]) ?? null;
	const [prevLabel, nextLabel] = ledger ? ["前一天", "后一天"] : kind === "search" ? ["上一条结果", "下一条结果"] : ["上一篇", "下一篇"];
	return { position: ledger ? list.length - index : index + 1, total: list.length, prev, next, prevLabel, nextLabel };
}

/** 搜索范围：all = 账本和记忆都搜。 */
export const SEARCH_SCOPES = [
	{ id: "all", label: "全部" },
	{ id: "ledger", label: "账本" },
	{ id: "memory", label: "记忆" }
];
export const SEARCH_LEDGER_DAYS = 90;
const SNIPPET_MAX = 3;
const SNIPPET_CHARS = 90;

export function normalizeScope(value) {
	return value === "ledger" || value === "memory" ? value : "all";
}

/** 关键词：按空白拆开、转小写、去重；多个词要同时出现（AND）。 */
export function searchTerms(query) {
	if (typeof query !== "string") return [];
	return [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))];
}

function countOf(lower, term) {
	let count = 0;
	for (let at = lower.indexOf(term); at >= 0; at = lower.indexOf(term, at + term.length)) count += 1;
	return count;
}

/** 去掉行首的 markdown 记号和反引号，长行截到第一个关键词附近。 */
function snippetOf(line, terms) {
	const clean = line.replace(/^[\s#>*+-]+/, "").replace(/^\[[ xX]\]\s*/, "").replace(/`/g, "").trim();
	const chars = [...clean];
	if (chars.length <= SNIPPET_CHARS) return clean;
	const lower = clean.toLowerCase();
	const first = Math.min(...terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0));
	const firstChar = Number.isFinite(first) ? [...clean.slice(0, first)].length : 0;
	const start = Math.max(0, Math.min(firstChar - 20, chars.length - SNIPPET_CHARS));
	return `${start > 0 ? "…" : ""}${chars.slice(start, start + SNIPPET_CHARS).join("")}${start + SNIPPET_CHARS < chars.length ? "…" : ""}`;
}

/**
 * 在已读到的文档里找关键词。docs: [{ kind, path, label, hint?, text }]，按传入顺序返回命中的：
 * { kind, path, label, hint, count, snippets }。每个词都要在正文或名字里出现；snippets 是最多 3 行含关键词的正文。
 */
export function searchDocs(docs, query) {
	const terms = searchTerms(query);
	if (terms.length === 0) return [];
	const hits = [];
	for (const doc of docs ?? []) {
		if (typeof doc?.text !== "string") continue;
		const lower = doc.text.toLowerCase();
		const name = `${doc.label ?? ""}\n${String(doc.path ?? "").split("/").pop()}`.toLowerCase();
		if (!terms.every((t) => lower.includes(t) || name.includes(t))) continue;
		const count = terms.reduce((sum, t) => sum + countOf(lower, t), 0);
		const snippets = [];
		for (const line of doc.text.split("\n")) {
			if (snippets.length >= SNIPPET_MAX) break;
			const lowerLine = line.toLowerCase();
			if (terms.some((t) => lowerLine.includes(t))) {
				const snippet = snippetOf(line, terms);
				if (snippet !== "") snippets.push(snippet);
			}
		}
		hits.push({ kind: doc.kind, path: doc.path, label: doc.label, hint: doc.hint, count, snippets });
	}
	return hits;
}

/** 把一行文字切成 [{ text, hit }]，hit 段是关键词（不分大小写），用来加高亮。 */
export function highlightParts(text, terms) {
	const source = String(text ?? "");
	const words = (terms ?? []).filter(Boolean);
	const lower = source.toLowerCase();
	if (words.length === 0 || lower.length !== source.length) return source === "" ? [] : [{ text: source, hit: false }];
	const parts = [];
	let plain = 0;
	let at = 0;
	while (at < source.length) {
		const term = words.filter((t) => lower.startsWith(t, at)).sort((a, b) => b.length - a.length)[0];
		if (term === undefined) {
			at += 1;
			continue;
		}
		if (at > plain) parts.push({ text: source.slice(plain, at), hit: false });
		parts.push({ text: source.slice(at, at + term.length), hit: true });
		at += term.length;
		plain = at;
	}
	if (plain < source.length) parts.push({ text: source.slice(plain), hit: false });
	return parts;
}

/** 搜索面板顶上的一行：读取进度、命中数。 */
export function searchSummary({ status, scope, query, hits }) {
	const scopeLabel = normalizeScope(scope) === "ledger" ? `最近 ${SEARCH_LEDGER_DAYS} 天账本` : normalizeScope(scope) === "memory" ? "全部记忆" : `最近 ${SEARCH_LEDGER_DAYS} 天账本和全部记忆`;
	if (status === "no-router") return "主会话还没加载";
	if (status === "error") return "读取失败，稍后再试";
	if (status === "loading") return `正在读取${scopeLabel}…`;
	if (searchTerms(query).length === 0) return `在${scopeLabel}里搜索，多个词用空格隔开`;
	const list = hits ?? [];
	if (list.length === 0) return "没有找到";
	const ledger = list.filter((hit) => hit.kind === "ledger").length;
	const memory = list.length - ledger;
	return [ledger > 0 ? `账本 ${ledger} 天` : "", memory > 0 ? `记忆 ${memory} 条` : ""].filter(Boolean).join(" · ");
}
