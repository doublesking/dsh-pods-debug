// Pods ↔ Gemini 中转（2026-11-10）
// dsh 的 dsh-subagent-acp 每次委派都 spawn run.sh → 本脚本；本脚本再 spawn 沙箱里的 agy（sandbox.sh），
// 夹在两者之间转发 ACP 消息，只多做三件事：
//   1. 一个任务目录 = 一个 Gemini 会话：第一次 session/new 记下会话号，之后同目录的委派改发 session/load 接回原会话。
//   2. 按档位选模型：派单第一行写「@gemini 档位=轻|标准|重 标题=…」，读走后从任务里删掉；不写就沿用上次（新任务默认标准）。
//   3. 状态板：每个任务的状态写进 ~/work/gemini/_board/board.json（Gemini 在沙箱里看不到），Pod 界面读它画气泡和运行标识。
// 本脚本跑在沙箱外（要写状态板）；agy 本身仍只看得见任务目录和 ~/.gemini。
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const AGY_DIR = "/home/dsh/agy";
const SANDBOX = (() => {
	const wanted = process.env.PODS_GEMINI_SANDBOX ?? `${AGY_DIR}/sandbox.sh`;
	return path.dirname(path.resolve(wanted)) === AGY_DIR ? path.resolve(wanted) : `${AGY_DIR}/sandbox.sh`;
})();
const BOARD_DIR = "/home/dsh/work/gemini/_board";
const BOARD = `${BOARD_DIR}/board.json`;
const LOCK = `${BOARD_DIR}/.lock`;
const HEARTBEAT_MS = 30_000;
const DOING_FLUSH_MS = 3_000;
const BUSY_STALE_MS = 2 * 60_000;

// Antigravity 账号里能用的模型（configOption "model" 的取值；思考强度另用 thought_level 设，只有 Flash 提供，Claude 两款没有这个选项）。
// 2026-11-19 按 `agy models` 实测更新：Argon 已不在账号里；GPT-OSS 120B 与 Claude 共用额度池，暂不入档。
export const MODELS = { flash: "gemini-3.8-flash", sonnet: "claude-sonnet-4-6", opus: "claude-opus-4-6-thinking" };
const KNOWN_MODELS = new Set(Object.values(MODELS));
export const TIERS = {
	light: { tier: "light", model: MODELS.flash, effort: "low" },
	standard: { tier: "standard", model: MODELS.flash, effort: "medium" },
	heavy: { tier: "heavy", model: MODELS.flash, effort: "high" },
	code: { tier: "code", model: MODELS.sonnet, effort: "medium" },
	expert: { tier: "expert", model: MODELS.opus, effort: "high" }
};
const TIER_ALIASES = {
	轻: "light", 标准: "standard", 重: "heavy", 代码: "code", 难题: "expert",
	light: "light", standard: "standard", heavy: "heavy", code: "code", expert: "expert"
};
// 「模型=」「思考=」可以盖过档位的默认值
const MODEL_ALIASES = { flash: MODELS.flash, sonnet: MODELS.sonnet, opus: MODELS.opus };
const EFFORT_ALIASES = { 低: "low", 中: "medium", 高: "high", low: "low", medium: "medium", high: "high" };
export const describe = ({ model, effort }) => (effort ? `${model}（${effort}）` : model);
// 额度用完（或模型设不上）时往下退：Claude → Flash 高 → Flash 中。Opus 与 Sonnet 同一个额度池，互退没有意义。
export function quotaFallback({ model, effort }) {
	if (model === MODELS.opus || model === MODELS.sonnet) return { model: MODELS.flash, effort: "high" };
	if (model === MODELS.flash && effort === "high") return { model: MODELS.flash, effort: "medium" };
	return null;
}
const QUOTA_RE = /quota|exhaust|rate.?limit|resource.?exhausted|429|capacity|额度|配额/i;
// 卡住：这么久没收到 agy 的任何消息就中断这一轮，换另一家的模型重做一次（Argon 曾连续 8 次 5 分钟无响应，白等 44 分钟）。
// agy 正在跑命令（tool_call 未结束）时放宽，免得把正常的长构建当成卡住。测试时可用环境变量调短（dsh 启动时不会带）。
const envMs = (name, fallback) => {
	const value = Number(process.env[name]);
	return Number.isFinite(value) && value >= 10_000 ? value : fallback;
};
const STALL_MS = envMs("PODS_GEMINI_STALL_MS", 5 * 60_000);
const TOOL_STALL_MS = envMs("PODS_GEMINI_TOOL_STALL_MS", 15 * 60_000);
const CANCEL_GRACE_MS = 30_000;
const LOAD_TIMEOUT_MS = 60_000;
const duration = (ms) => (ms >= 60_000 ? `${Math.round(ms / 60_000)} 分钟` : `${Math.round(ms / 1000)} 秒`);
// 卡住时换另一家：Flash（或不知道在跑什么）→ Sonnet；Claude → Flash 高
export function stallFallback(model, effort) {
	if (model === MODELS.sonnet || model === MODELS.opus) return { model: MODELS.flash, effort: "high" };
	return { model: MODELS.sonnet, effort };
}
const RETRY_PREFIX = "（上一次尝试中途卡住、已被中断，换了一个模型接手。请从头完成这一轮任务；目录里已有的半成品可以参考，也可以覆盖。）";

const cwd = process.cwd();
const owner = cwd.match(/^\/home\/dsh\/work\/modules\/([^/]+)\/gemini\//)?.[1] ?? "main";
const taskName = path.basename(cwd);

// ---------- 状态板（多个中转进程同时写：目录锁 + 先写临时文件再改名） ----------
function sleep(ms) {
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
function withBoard(mutate) {
	fs.mkdirSync(BOARD_DIR, { recursive: true });
	for (let i = 0; ; i++) {
		try {
			fs.mkdirSync(LOCK);
			break;
		} catch (error) {
			if (error.code !== "EEXIST") throw error;
			try {
				if (Date.now() - fs.statSync(LOCK).mtimeMs > 10_000) fs.rmdirSync(LOCK);
			} catch { /* 别的进程刚好释放了锁 */ }
			if (i > 100) throw new Error("状态板锁等待超时");
			sleep(50);
		}
	}
	try {
		let board = { version: 1, tasks: {} };
		try {
			board = JSON.parse(fs.readFileSync(BOARD, "utf8"));
		} catch (error) {
			if (error.code !== "ENOENT") process.stderr.write(`gemini-relay: 状态板损坏，重建：${error.message}\n`);
		}
		const result = mutate(board);
		const tmp = `${BOARD}.${process.pid}.tmp`;
		fs.writeFileSync(tmp, JSON.stringify(board, null, 1));
		fs.renameSync(tmp, BOARD);
		return result;
	} finally {
		fs.rmdirSync(LOCK);
	}
}
function patchTask(fields) {
	try {
		withBoard((board) => {
			const prev = board.tasks[cwd] ?? { cwd, owner, task: taskName, turns: 0 };
			board.tasks[cwd] = { ...prev, ...fields };
		});
		lastBoardWrite = Date.now();
	} catch (error) {
		process.stderr.write(`gemini-relay: 写状态板失败：${error.message}\n`);
	}
}
function alive(pid) {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

// ---------- 进程与消息 ----------
let agy = null;
const toClient = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
const toAgent = (msg) => agy?.stdin.writable && agy.stdin.write(`${JSON.stringify(msg)}\n`);
let ownId = 0;
const pending = new Map();
function ask(method, params, timeoutMs = 0) {
	const id = `pods-relay-${++ownId}`;
	return new Promise((resolve) => {
		pending.set(id, resolve);
		toAgent({ jsonrpc: "2.0", id, method, params });
		if (timeoutMs > 0) {
			setTimeout(() => {
				if (!pending.has(id)) return;
				pending.delete(id);
				resolve({ jsonrpc: "2.0", id, error: { code: -32002, message: `${method} 超过 ${Math.round(timeoutMs / 1000)} 秒没有回应` } });
			}, timeoutMs);
		}
	});
}

let sessionId = null;
let loading = false;
let applied = null;
let running = false;
let userCancelled = false;
let heartbeat = null;
let ended = false;
let lastActivity = Date.now();
// 最近一步在做什么（工具调用的标题），随心跳或 3 秒节流写进状态板，界面拿它显示进度
let doing = null;
let lastBoardWrite = 0;
let doingTimer = null;
const openTools = new Set();
function flushDoing() {
	if (!running) return;
	const wait = DOING_FLUSH_MS - (Date.now() - lastBoardWrite);
	if (wait <= 0) {
		clearTimeout(doingTimer);
		doingTimer = null;
		patchTask({ heartbeatAt: Date.now(), activityAt: lastActivity, doing });
	} else if (doingTimer === null) {
		doingTimer = setTimeout(() => {
			doingTimer = null;
			if (running) patchTask({ heartbeatAt: Date.now(), activityAt: lastActivity, doing });
		}, wait);
		doingTimer.unref?.();
	}
}

function readLines(stream, onMessage) {
	let buf = "";
	stream.on("data", (chunk) => {
		buf += chunk;
		let i;
		while ((i = buf.indexOf("\n")) >= 0) {
			const line = buf.slice(0, i);
			buf = buf.slice(i + 1);
			if (line.trim() === "") continue;
			let msg;
			try {
				msg = JSON.parse(line);
			} catch {
				process.stderr.write("gemini-relay: 丢弃一行无法解析的消息\n");
				continue;
			}
			onMessage(msg).catch((error) => process.stderr.write(`gemini-relay: ${error.stack ?? error}\n`));
		}
	});
}

/** 第一段文字的第一行若是「@gemini …」就读出档位、模型、思考、标题，并从任务里删掉这一行。 */
export function takeDirective(prompt) {
	const first = Array.isArray(prompt) ? prompt.findIndex((block) => block?.type === "text") : -1;
	const none = { prompt, tier: null, model: null, effort: null, label: null };
	if (first < 0) return none;
	const text = prompt[first].text;
	const match = text.match(/^\s*@gemini\b([^\n]*)\n?/);
	if (match === null) return none;
	// 标题放最后，吃掉本行剩下的全部文字；其它键只认标题之前的部分
	const [head, title] = match[1].split(/(?:标题|title)\s*[=:：]/);
	const word = (re) => head.match(re)?.[1]?.toLowerCase();
	const rest = text.slice(match[0].length).replace(/^\s*\n/, "");
	const next = prompt.slice();
	next[first] = { ...prompt[first], text: rest };
	return {
		prompt: next,
		tier: TIER_ALIASES[word(/(?:档位|tier)\s*[=:：]\s*(\S+)/)] ?? null,
		model: MODEL_ALIASES[word(/(?:模型|model)\s*[=:：]\s*(\S+)/)] ?? null,
		effort: EFFORT_ALIASES[word(/(?:思考|effort)\s*[=:：]\s*(\S+)/)] ?? null,
		label: title?.trim() || null
	};
}

/**
 * 这一轮用什么设置：写了档位按档位；只写模型/思考就在上一轮请求的基础上改；什么都没写就沿用上一轮请求（新任务默认标准档）。
 * 上一轮记下的模型已不在账号里（换号前的旧名）时，按它的档位重新取默认值。
 */
export function resolveSettings({ tier, model, effort }, stored) {
	const lastModel = stored.requestedModel ?? stored.model;
	const lastEffort = stored.requestedEffort ?? stored.effort;
	const base = tier !== null
		? TIERS[tier]
		: KNOWN_MODELS.has(lastModel)
			? { tier: stored.tier ?? "custom", model: lastModel, effort: lastEffort ?? "medium" }
			: TIERS[stored.tier] ?? TIERS.standard;
	return { tier: model !== null || effort !== null ? (tier ?? "custom") : base.tier, model: model ?? base.model, effort: effort ?? base.effort };
}

function nextModel(settings) {
	let next = quotaFallback(settings);
	while (next !== null && next.model === settings.model) next = quotaFallback(next);
	return next;
}

/**
 * 把 wanted 设到 agy 上。setOption(configId, value) 返回 { error, offered }：error 成功时为 null；
 * offered 是设置后 agy 报出的 configOptions id 列表（拿不到时为 null）。
 * 模型设不上就按 quotaFallback 换下一个模型再试，直到设上或无路可退。
 * 切到的模型不提供 thought_level（Claude 两款）就不设强度、也不提示；提供了却设不上，只记一笔，模型照用。
 * 返回 { applied, notes }：applied 是 agy 实际在用的 { model, effort }（effort 为 null 表示按模型默认强度跑；
 * 一个模型都没设上时沿用 current，current 也没有就是 null，表示不知道在跑什么）；notes 是要告诉用户的话。
 */
export async function applyWithFallback(setOption, wanted, current) {
	if (current?.model === wanted.model && (current.effort === wanted.effort || current.effortOffered === false)) return { applied: current, notes: [] };
	const notes = [];
	let target = wanted;
	while (target !== null) {
		const { error: modelError, offered } = await setOption("model", target.model);
		if (modelError !== null) {
			const next = nextModel(target);
			notes.push(`设置模型 ${target.model} 失败（${modelError}）${next ? `，改用 ${describe(next)}` : "，没有可退的模型了"}`);
			target = next;
			continue;
		}
		if (offered !== null && !offered.includes("thought_level")) return { applied: { model: target.model, effort: null, effortOffered: false }, notes };
		const { error: effortError } = await setOption("thought_level", target.effort);
		if (effortError !== null) {
			notes.push(`设置思考强度 ${target.effort} 失败（${effortError}），${target.model} 按默认强度跑`);
			return { applied: { model: target.model, effort: null }, notes };
		}
		return { applied: { model: target.model, effort: target.effort }, notes };
	}
	return { applied: current ?? null, notes };
}

async function onSessionNew(msg) {
	const busy = withBoard((board) => {
		const task = board.tasks[cwd];
		const fresh = task && Date.now() - (task.heartbeatAt ?? 0) < BUSY_STALE_MS;
		if (task && (task.state === "running" || task.state === "starting") && fresh && task.pid !== process.pid && alive(task.pid)) return true;
		board.tasks[cwd] = { ...(task ?? { cwd, owner, task: taskName, turns: 0 }), state: "starting", pid: process.pid, heartbeatAt: Date.now() };
		return false;
	});
	if (busy) {
		toClient({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: `Gemini 任务「${taskName}」正在跑上一轮，等它结束再续派，或换一个任务目录` } });
		return;
	}
	const known = withBoard((board) => board.tasks[cwd]?.sessionId ?? null);
	if (known !== null) {
		loading = true;
		const res = await ask("session/load", { sessionId: known, cwd: msg.params?.cwd ?? cwd, mcpServers: msg.params?.mcpServers ?? [] }, LOAD_TIMEOUT_MS);
		loading = false;
		if (!res.error) {
			sessionId = known;
			patchTask({ resumedAt: Date.now() });
			toClient({ jsonrpc: "2.0", id: msg.id, result: { ...res.result, sessionId } });
			return;
		}
		process.stderr.write(`gemini-relay: 接回会话 ${known} 失败（${res.error.message}），改开新会话\n`);
	}
	const res = await ask("session/new", msg.params ?? { cwd, mcpServers: [] });
	if (res.error) {
		patchTask({ state: "error", error: `新建会话失败：${res.error.message}`, endedAt: Date.now() });
		toClient({ jsonrpc: "2.0", id: msg.id, error: res.error });
		return;
	}
	sessionId = res.result.sessionId;
	patchTask({ sessionId, createdAt: Date.now(), turns: 0 });
	toClient({ jsonrpc: "2.0", id: msg.id, result: res.result });
}

/**
 * 发一轮 session/prompt 并看门：超过 STALL_MS（跑命令时 TOOL_STALL_MS）没有任何动静就发 session/cancel。
 * 返回 { res, stalled, hung, quiet }：stalled 表示被看门中断；hung 表示连 cancel 都没回应（进程已经不动了）；quiet 是触发中断的静默时长。
 */
async function promptWatched(params) {
	lastActivity = Date.now();
	openTools.clear();
	const id = `pods-relay-${++ownId}`;
	let stalled = false;
	let hung = false;
	let quiet = 0;
	const done = new Promise((resolve) => {
		pending.set(id, resolve);
		toAgent({ jsonrpc: "2.0", id, method: "session/prompt", params });
	});
	const watch = setInterval(() => {
		const limit = openTools.size > 0 ? TOOL_STALL_MS : STALL_MS;
		if (stalled || Date.now() - lastActivity < limit) return;
		stalled = true;
		quiet = limit;
		process.stderr.write(`gemini-relay: ${duration(limit)}没有动静，中断这一轮\n`);
		toAgent({ jsonrpc: "2.0", method: "session/cancel", params: { sessionId } });
		setTimeout(() => {
			if (!pending.has(id)) return;
			hung = true;
			const resolve = pending.get(id);
			pending.delete(id);
			resolve({ jsonrpc: "2.0", id, error: { code: -32001, message: "Gemini 进程卡死，中断后也没有回应" } });
		}, CANCEL_GRACE_MS);
	}, Math.min(15_000, STALL_MS / 4));
	const res = await done;
	clearInterval(watch);
	return { res, stalled, hung, quiet };
}

async function onPrompt(msg) {
	const { prompt, tier, model, effort, label } = takeDirective(msg.params?.prompt);
	const stored = withBoard((board) => board.tasks[cwd] ?? {});
	const settings = resolveSettings({ tier, model, effort }, stored);
	let note = null;
	const tell = (change) => {
		note = note === null ? change : `${note}；${change}`;
		toClient({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `（${change}）\n\n` } } } });
	};
	const setOption = async (configId, value) => {
		const res = await ask("session/set_config_option", { sessionId, configId, value });
		if (res.error) return { error: String(res.error.message ?? "出错"), offered: null };
		const options = res.result?.configOptions;
		return { error: null, offered: Array.isArray(options) ? options.map((option) => option?.id) : null };
	};
	const switchTo = async (wanted) => {
		const result = await applyWithFallback(setOption, wanted, applied);
		applied = result.applied;
		for (const change of result.notes) {
			process.stderr.write(`gemini-relay: ${change}\n`);
			tell(change);
		}
	};
	await switchTo(settings);
	running = true;
	userCancelled = false;
	doing = null;
	clearTimeout(doingTimer);
	doingTimer = null;
	// model/effort 记 agy 实际在用的；requestedModel/requestedEffort 记这一轮请求的，下一轮「沿用」按请求来
	patchTask({
		state: "running", pid: process.pid, tier: settings.tier, model: applied?.model ?? null, effort: applied?.effort ?? null,
		requestedModel: settings.model, requestedEffort: settings.effort,
		label: label ?? stored.label ?? taskName, turns: (stored.turns ?? 0) + 1, runStartedAt: Date.now(), heartbeatAt: Date.now(), activityAt: Date.now(), doing: null,
		endedAt: null, stopReason: null, error: null, note
	});
	heartbeat = setInterval(() => patchTask({ heartbeatAt: Date.now(), activityAt: lastActivity, doing }), HEARTBEAT_MS);
	let { res, stalled, hung, quiet } = await promptWatched({ ...msg.params, prompt });
	// 卡住：换另一家的模型重做一次；进程连 cancel 都不理就不重试了（再发也是石沉大海）
	if (stalled && !hung) {
		const from = applied?.model ?? "当前模型";
		const to = stallFallback(applied?.model ?? null, settings.effort);
		tell(`${from} 超过 ${duration(quiet)}没有任何输出，已中断；本轮改用 ${describe(to)} 重做`);
		await switchTo(to);
		patchTask({ model: applied?.model ?? null, effort: applied?.effort ?? null, note });
		({ res, stalled, hung } = await promptWatched({ ...msg.params, prompt: [{ type: "text", text: RETRY_PREFIX }, ...prompt] }));
		if (stalled) {
			tell(`${describe(to)} 也卡住了，本轮放弃`);
			res = { error: { code: -32001, message: "换了模型重做也卡住，本轮已中断" } };
		}
	} else if (hung) {
		tell("Gemini 进程卡死，本轮放弃");
	}
	// 额度用完就按 Claude → Flash 高 → Flash 中 往下退，最多退两次
	for (let step = 0; step < 2 && res.error && QUOTA_RE.test(res.error.message ?? ""); step++) {
		const next = quotaFallback(applied ?? settings);
		if (next === null) break;
		tell(`${describe(applied ?? settings)} 额度不足，本轮改用 ${describe(next)}`);
		await switchTo(next);
		patchTask({ model: applied?.model ?? null, effort: applied?.effort ?? null, note });
		({ res } = await promptWatched({ ...msg.params, prompt }));
	}
	clearInterval(heartbeat);
	clearTimeout(doingTimer);
	doingTimer = null;
	running = false;
	const stopReason = userCancelled ? "cancelled" : (res.result?.stopReason ?? null);
	patchTask({
		state: !userCancelled && (res.error || stopReason === "refusal") ? "error" : "idle", endedAt: Date.now(), heartbeatAt: Date.now(), stopReason,
		error: !userCancelled && res.error ? String(res.error.message ?? "出错").slice(0, 300) : null, note, model: applied?.model ?? null, effort: applied?.effort ?? null
	});
	toClient(res.error ? { jsonrpc: "2.0", id: msg.id, error: res.error } : { jsonrpc: "2.0", id: msg.id, result: res.result });
}

function finish(code) {
	if (ended) return;
	ended = true;
	clearInterval(heartbeat);
	clearTimeout(doingTimer);
	doingTimer = null;
	patchTask(running ? { state: "error", error: "Gemini 进程中途退出", endedAt: Date.now() } : {});
	withBoardSafeRelease();
	process.exit(code);
}
function withBoardSafeRelease() {
	try {
		withBoard((board) => {
			const task = board.tasks[cwd];
			if (task && task.state === "starting" && task.pid === process.pid) task.state = "idle";
		});
	} catch { /* 退出路径上尽力而为 */ }
}
function main() {
	agy = spawn(SANDBOX, [], { cwd, stdio: ["pipe", "pipe", "inherit"] });
	readLines(process.stdin, async (msg) => {
		if (msg.method === "session/new" && msg.id != null) return onSessionNew(msg);
		if (msg.method === "session/prompt" && msg.id != null) return onPrompt(msg);
		if (msg.method === "session/cancel") userCancelled = true;
		toAgent(msg);
	});
	readLines(agy.stdout, async (msg) => {
		lastActivity = Date.now();
		const update = msg.method === "session/update" ? msg.params?.update : null;
		if (update?.toolCallId && (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update")) {
			if (update.status === "completed" || update.status === "failed") openTools.delete(update.toolCallId);
			else openTools.add(update.toolCallId);
			const title = String(update.title ?? update.kind ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
			if (!loading && title !== "" && title !== doing) {
				doing = title;
				flushDoing();
			}
		}
		if (msg.id != null && !msg.method && pending.has(msg.id)) {
			const resolve = pending.get(msg.id);
			pending.delete(msg.id);
			resolve(msg);
			return;
		}
		// session/load 会把整段历史重放成 session/update，别让它混进这一轮的输出
		if (loading && msg.method === "session/update") return;
		toClient(msg);
	});
	process.stdin.on("end", () => agy.stdin.end());
	agy.on("exit", (code, signal) => finish(code ?? (signal ? 1 : 0)));
	for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, () => agy.kill(sig));
}

// 被 run.sh 直接执行时才启动；单测 import 本文件只拿纯函数
const self = fileURLToPath(import.meta.url);
if (process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(self)) main();
