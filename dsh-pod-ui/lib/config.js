// Pod 配置：服务端半侧读 cordis 行配置算出结果，经 GET /api/dsh-pod-ui/config 交给浏览器半侧；构建时同一份代码内嵌进 lib/client.js。
// 不依赖 node:*，浏览器也能跑。
export const POD_CONFIG_ROUTE = "/api/dsh-pod-ui/config";
export const POD_ENSURE_DIR_ROUTE = "/api/dsh-pod-ui/ensure-dir";
export const POD_MODULE_NAME_MAX = 6;
export const POD_MODULE_LIMIT = 12;
export const POD_FALLBACK_HOME = "/home/dsh";
export const POD_MAIN_TITLE = "Pod";

// 内置模块：英文身份名 + 中文说明；dir 相对 workDir（null 表示在主目录开会话）。
export const POD_DEFAULT_MODULES = Object.freeze([
	Object.freeze({ name: "Inbox", desc: "邮件管家", dir: "modules/inbox" }),
	Object.freeze({ name: "Todo", desc: "待办事项", dir: "modules/todo" }),
	Object.freeze({ name: "Ops", desc: "系统运维", dir: "modules/ops" }),
	Object.freeze({ name: "Surf", desc: "浏览器", dir: "modules/surf" }),
	Object.freeze({ name: "Radar", desc: "AI 热点", dir: "modules/radar" })
]);

/** 不默认显示、但可以在 modules 里按名字点名加回来的内置模块。 */
export const POD_OPTIONAL_MODULES = Object.freeze([
	Object.freeze({ name: "NAS", desc: "NAS 助手", dir: "modules/nas" }),
	Object.freeze({ name: "Cinema", desc: "影视推荐", dir: null })
]);

const trimSlash = (value) => (value.length > 1 ? value.replace(/\/+$/, "") : value);
const isAbsolute = (value) => typeof value === "string" && value.startsWith("/") && !value.split("/").includes("..");

function resolveDir(dir, workDir) {
	if (dir == null || dir === "") return null;
	if (typeof dir !== "string") return null;
	if (dir.startsWith("/")) return isAbsolute(dir) ? trimSlash(dir) : null;
	const rel = dir.replace(/^\.\/+/, "");
	if (rel.split("/").includes("..")) return null;
	return trimSlash(`${workDir}/${rel}`);
}

function resolveModules(list, workDir) {
	const source = Array.isArray(list) ? list : POD_DEFAULT_MODULES;
	const seen = new Set();
	const out = [];
	for (const raw of source) {
		const entry = typeof raw === "string" ? [...POD_DEFAULT_MODULES, ...POD_OPTIONAL_MODULES].find((m) => m.name === raw) ?? { name: raw } : raw;
		const name = typeof entry?.name === "string" ? entry.name.trim() : "";
		if (name === "" || name === POD_MAIN_TITLE || [...name].length > POD_MODULE_NAME_MAX || seen.has(name)) continue;
		seen.add(name);
		const desc = typeof entry.desc === "string" && entry.desc.trim() !== "" ? entry.desc.trim() : null;
		out.push({ name, desc, dir: resolveDir(entry.dir, workDir) });
		if (out.length >= POD_MODULE_LIMIT) break;
	}
	return out;
}

function resolveBoards(value) {
	if (value === false) return { gemini: false, muse: false };
	if (value === true) return { gemini: true, muse: true };
	if (value == null || typeof value !== "object") return { gemini: false, muse: false };
	return { gemini: value.gemini === true, muse: value.muse === true };
}

/**
 * 把行配置补全成浏览器要的形状。
 * config: { workDir?: string, modules?: Array<string | {name, desc?, dir?}>, externalBoards?: boolean | {gemini?, muse?} }
 */
export function resolvePodConfig(config, home) {
	const cfg = config != null && typeof config === "object" ? config : {};
	const base = isAbsolute(home) ? trimSlash(home) : POD_FALLBACK_HOME;
	const workDir = isAbsolute(cfg.workDir) ? trimSlash(cfg.workDir) : `${base === "/" ? "" : base}/work`;
	return { workDir, modules: resolveModules(cfg.modules, workDir), externalBoards: resolveBoards(cfg.externalBoards) };
}

/** cwd 落在哪个模块目录下（取 workDir/modules/<x> 的 x），不在则 null。 */
export function moduleSlugOf(cwd, workDir) {
	if (typeof cwd !== "string" || typeof workDir !== "string") return null;
	const prefix = `${workDir}/modules/`;
	if (!cwd.startsWith(prefix)) return null;
	const slug = cwd.slice(prefix.length).split("/")[0];
	return slug === "" ? null : slug;
}

/** 允许宿主替浏览器建的目录：工作目录和各模块目录（首次打开模块时目录可能还不存在）。 */
export function ensurableDirs(resolved) {
	const dirs = [resolved?.workDir, ...(resolved?.modules ?? []).map((m) => m.dir)];
	return [...new Set(dirs.filter((dir) => typeof dir === "string" && isAbsolute(dir)))];
}
