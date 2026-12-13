export const MASCOT_FRAME_ASPECT = 136 / 200;
export const MASCOT_ACTIVITIES = Object.freeze({
	auto: "自动",
	work: "工作",
	refine: "完善",
	learn: "学习",
	eat: "干饭",
	music: "听音乐",
	sleep: "睡觉"
});

const MASCOT_ACTIVITY_KEY = "cc-pet-activity";
export function readMascotActivity(storage) {
	try {
		const value = storage?.getItem(MASCOT_ACTIVITY_KEY);
		return Object.hasOwn(MASCOT_ACTIVITIES, value) ? value : "auto";
	} catch { return "auto"; }
}

export function saveMascotActivity(storage, activity) {
	try { storage?.setItem(MASCOT_ACTIVITY_KEY, activity); } catch {}
}

// 装扮只在空闲时生效，真实任务状态始终优先，不能把工作中的 Pod 画成在休息。
export function chatPetPresentation(status, activity = "auto") {
	if (status === "dispatch") return { activity: "work", label: "分工中", busy: true };
	if (status === "thinking") return { activity: "work", label: "工作中", busy: true };
	if (status === "done") return { activity: "refine", label: "完成啦", busy: false };
	const selected = Object.hasOwn(MASCOT_ACTIVITIES, activity) ? activity : "auto";
	return { activity: selected, label: selected === "auto" ? "待命中" : `${MASCOT_ACTIVITIES[selected]} · 待命`, busy: false };
}

// 只读公开聊天视图的任务和阶段，不展示思维链、命令参数或工具输出。
export function chatPetWork(chat, running, submission) {
	if (!running || !chat) return "";
	const prompt = (chat.nodes ?? []).findLast((node) => node.kind === "user");
	let turnStart = 0;
	for (const timing of chat.turnTimings?.values() ?? []) turnStart = Math.max(turnStart, timing.startTime);
	const incoming = submission && submission.time > (prompt?.time ?? -Infinity);
	const text = incoming ? submission.text : (prompt?.time < turnStart ? [] : prompt?.content ?? [])
		.filter((block) => block.type === "text").map((block) => block.text).join(" ");
	const task = Array.from(text.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()).slice(0, 100).join("");
	const call = incoming ? null : chat.runningCalls?.at(-1);
	let stage = "正在处理";
	if (incoming) stage = "正在接收任务";
	else if (call) {
		const name = String(call.name ?? "").toLowerCase();
		stage = /subagent|delegate/.test(name) ? "正在分工"
			: /search|browse|fetch/.test(name) ? "正在查找资料"
				: /edit|write|patch/.test(name) ? "正在修改文件"
					: /read|view|list/.test(name) ? "正在查看资料"
						: /bash|shell|exec|command/.test(name) ? "正在执行任务" : "正在使用工具";
	} else if (chat.partial?.blocks?.some((block) => block.kind === "text" && block.text)) stage = "正在回复";
	else if (chat.partial?.blocks?.some((block) => block.kind === "reasoning")) stage = "正在思考";
	return task ? `${stage} · ${task}` : stage;
}

export function chatPetBubble(status, activity, { work = "", progress = "", helpers = "", pending = false, failed = false } = {}) {
	if (pending) return "等待你确认";
	if (status === "thinking" || status === "dispatch") {
		if (progress && progress !== "运行中") return progress;
		return work || (helpers ? `等待帮手 · ${helpers}` : chatPetPresentation(status, activity).label);
	}
	if (status !== "done" && failed) return "遇到问题，等待重试";
	return chatPetPresentation(status, activity).label;
}

export function petOverlaps(pet, messages, viewport = pet) {
	const left = Math.max(pet.left, viewport.left), right = Math.min(pet.right, viewport.right);
	const top = Math.max(pet.top, viewport.top), bottom = Math.min(pet.bottom, viewport.bottom);
	if (left >= right || top >= bottom) return false;
	return messages.some((r) => r.right > left && r.left < right && r.bottom > top && r.top < bottom);
}
export const MASCOT_SPRITES = Object.freeze({
	idle: { frames: 6, ms: 1800 },
	waiting: { frames: 6, ms: 1200 },
	running: { frames: 6, ms: 780 },
	review: { frames: 6, ms: 1200 },
	jumping: { frames: 5, ms: 750 },
	waving: { frames: 4, ms: 800 },
	failed: { frames: 8, ms: 1440 }
});
export const MASCOT_SPRITE_FOR_POSE = Object.freeze({
	idle: "idle",
	thinking: "waiting",
	eat: "running",
	happy: "review",
	angry: "jumping",
	shy: "waving",
	surprise: "waving",
	error: "failed",
	sleep: "idle"
});

export const MASCOT_POSE_MS = Object.freeze({ eat: 1300, happy: 1500, angry: 2800, shy: 2200, surprise: 1100, error: 4900 });
export const MASCOT_SLEEP_MS = 28000;
const CLICK_POSES = ["shy", "angry"];

export function mascotPoseForStatus(status) {
	return status === "dispatch" ? "eat" : status;
}

export function initialMascot(status) {
	return { status, pose: mascotPoseForStatus(status), clicks: 0, lastClick: -Infinity };
}

export function mascotTransition(view, action) {
	const { status, pose } = view;
	switch (action.type) {
		case "status": {
			const next = action.status;
			if (next === status) return view;
			const nextPose = pose === "error" ? pose
				: next === "idle" ? "happy"
					: next === "dispatch" || status === "idle" || pose === "eat" ? "eat" : "thinking";
			return { ...initialMascot(next), pose: nextPose };
		}
		case "error":
			return { ...view, pose: "error" };
		case "timeout":
			return pose === action.pose ? { ...view, pose: status === "dispatch" ? "thinking" : status } : view;
		case "sleep":
			return pose === "idle" ? { ...view, pose: "sleep" } : view;
		case "activity":
			return pose === "sleep" ? { ...initialMascot(status), pose: "surprise" } : view;
		case "click": {
			if (pose === "sleep") return mascotTransition(view, { type: "activity" });
			if (status !== "idle" || pose === "error" || pose === "surprise") return view;
			const clicks = action.now - view.lastClick > 3000 ? 0 : view.clicks;
			return { ...view, pose: CLICK_POSES[clicks], clicks: (clicks + 1) % CLICK_POSES.length, lastClick: action.now };
		}
		default:
			return view;
	}
}
