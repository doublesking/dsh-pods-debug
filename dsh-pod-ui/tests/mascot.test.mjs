import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { initialMascot, MASCOT_SPRITES, MASCOT_SPRITE_FOR_POSE, mascotPoseForStatus, mascotTransition, MASCOT_ACTIVITIES, chatPetPresentation, chatPetWork, chatPetBubble, petOverlaps, readMascotActivity, saveMascotActivity } from "../src/mascot.js";

test("live work follows the latest task and stage, without copying reasoning or tool output", () => {
	const chat = { nodes: [
		{ kind: "user", content: [{ type: "text", text: "旧任务" }] },
		{ kind: "user", content: [{ type: "text", text: "整理\n 本周计划" }, { type: "image", text: "不显示" }] }
	], partial: { blocks: [{ kind: "reasoning", text: "private reasoning" }] }, runningCalls: [] };
	assert.equal(chatPetWork(chat, true), "正在思考 · 整理 本周计划");
	chat.runningCalls = [{ name: "web_search", argsRaw: "private tool args" }];
	assert.equal(chatPetWork(chat, true), "正在查找资料 · 整理 本周计划");
	chat.runningCalls = [];
	chat.partial.blocks = [{ kind: "text", text: "本周安排如下" }];
	assert.equal(chatPetWork(chat, true), "正在回复 · 整理 本周计划");
	assert.equal(chatPetWork(chat, false), "");
	assert.equal(chatPetWork(undefined, true), "");
	chat.nodes = [{ kind: "user", content: [{ type: "text", text: "铃".repeat(1000) }] }];
	assert.equal(Array.from(chatPetWork(chat, true).split(" · ")[1]).length, 100);
});

test("bubble prioritizes current progress and waiting states, then returns to selected idle costume", () => {
	const live = { work: "正在回复 · 本周计划", progress: "正在核对日程" };
	assert.equal(chatPetBubble("thinking", "sleep", live), "正在核对日程");
	assert.equal(chatPetBubble("thinking", "sleep", { work: live.work }), live.work);
	assert.equal(chatPetBubble("thinking", "sleep", { helpers: "2 个 Worker" }), "等待帮手 · 2 个 Worker");
	assert.equal(chatPetBubble("thinking", "sleep", { ...live, pending: true }), "等待你确认");
	assert.equal(chatPetBubble("done", "sleep", live), "完成啦");
	assert.equal(chatPetBubble("idle", "sleep", live), "睡觉 · 待命");
	assert.equal(chatPetBubble("idle", "sleep", { failed: true }), "遇到问题，等待重试");
	assert.equal(chatPetBubble("thinking", "sleep"), "工作中");
});

test("an accepted next prompt replaces the previous task before durable chat events arrive", () => {
	const chat = { nodes: [{ kind: "user", time: 100, content: [{ type: "text", text: "旧任务" }] }], runningCalls: [] };
	assert.equal(chatPetWork(chat, true, { time: 200, text: "新任务" }), "正在接收任务 · 新任务");
	chat.turnTimings = new Map([[2, { startTime: 190 }]]);
	assert.equal(chatPetWork(chat, true), "正在处理");
	chat.nodes.push({ kind: "user", time: 210, content: [{ type: "text", text: "新任务" }] });
	assert.equal(chatPetWork(chat, true, { time: 200, text: "新任务" }), "正在处理 · 新任务");
});

test("idle costume survives hero-to-session remount and unavailable storage", () => {
	const data = new Map();
	const storage = { getItem: (key) => data.get(key), setItem: (key, value) => data.set(key, value) };
	assert.equal(readMascotActivity(storage), "auto");
	saveMascotActivity(storage, "music");
	assert.equal(readMascotActivity(storage), "music");
	assert.equal(chatPetPresentation("thinking", readMascotActivity(storage)).activity, "work");
	assert.equal(readMascotActivity(storage), "music");
	saveMascotActivity(storage, "sleep");
	assert.equal(readMascotActivity(storage), "sleep");
	assert.equal(chatPetPresentation("thinking", "sleep").activity, "work");
	saveMascotActivity(storage, "invalid");
	assert.equal(readMascotActivity(storage), "auto");
	const blocked = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
	assert.equal(readMascotActivity(blocked), "auto");
	assert.doesNotThrow(() => saveMascotActivity(blocked, "eat"));
	assert.equal(readMascotActivity(null), "auto");
});

test("actual work overrides every idle costume and completion is visible", () => {
	for (const activity of [...Object.keys(MASCOT_ACTIVITIES), "invalid"]) {
		assert.deepEqual(chatPetPresentation("thinking", activity), { activity: "work", label: "工作中", busy: true });
		assert.deepEqual(chatPetPresentation("dispatch", activity), { activity: "work", label: "分工中", busy: true });
		assert.deepEqual(chatPetPresentation("done", activity), { activity: "refine", label: "完成啦", busy: false });
	}
	assert.equal(chatPetPresentation("idle", "music").activity, "music");
	assert.equal(chatPetPresentation("idle", "music").label, "听音乐 · 待命");
	assert.equal(chatPetPresentation("idle", "invalid").activity, "auto");
});

test("only messages intersecting the pet region should be dimmed", () => {
	const pet = { left: 100, right: 180, top: 80, bottom: 196 };
	assert.equal(petOverlaps(pet, []), false);
	assert.equal(petOverlaps(pet, [{ left: 0, right: 300, top: 196, bottom: 250 }]), false);
	assert.equal(petOverlaps(pet, [{ left: 0, right: 100, top: 80, bottom: 196 }]), false);
	assert.equal(petOverlaps(pet, [{ left: 0, right: 300, top: 100, bottom: 220 }]), true);
	assert.equal(petOverlaps(pet, [{ left: 120, right: 140, top: 100, bottom: 120 }]), true);
	const message = { left: 0, right: 300, top: 100, bottom: 400 };
	assert.equal(petOverlaps(pet, [message], { left: 0, right: 300, top: 210, bottom: 600 }), false);
	assert.equal(petOverlaps(pet, [message], { left: 0, right: 300, top: 120, bottom: 600 }), true);
});

test("all activity costumes including sleep are transparent bundled WebP assets", () => {
	for (const activity of Object.keys(MASCOT_ACTIVITIES).filter((key) => key !== "auto")) {
		const asset = readFileSync(new URL(`../assets/xingling-activity-${activity}.webp`, import.meta.url));
		assert.equal(asset.toString("ascii", 0, 4), "RIFF");
		assert.equal(asset.toString("ascii", 8, 12), "WEBP");
		assert.ok(asset.includes(Buffer.from("ALPH")), `${activity} needs transparency`);
	}
});

test("hero states and perch reactions select the original Xingling sprite strips", () => {
	assert.deepEqual(["idle", "thinking", "dispatch"].map(mascotPoseForStatus), ["idle", "thinking", "eat"]);
	assert.deepEqual(MASCOT_SPRITE_FOR_POSE, {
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
	const { rows } = JSON.parse(readFileSync(new URL("../assets-src/xingling/pet_request.json", import.meta.url)));
	const used = [...new Set(Object.values(MASCOT_SPRITE_FOR_POSE))].sort();
	assert.deepEqual(Object.keys(MASCOT_SPRITES).sort(), used);
	for (const state of used) assert.equal(MASCOT_SPRITES[state].frames, rows.find((row) => row.state === state).frames);
});

test("work makes the perch eat, think, and then celebrate", () => {
	let view = initialMascot("idle");
	for (const [action, pose] of [
		[{ type: "status", status: "thinking" }, "eat"],
		[{ type: "timeout", pose: "eat" }, "thinking"],
		[{ type: "status", status: "dispatch" }, "eat"],
		[{ type: "status", status: "thinking" }, "eat"],
		[{ type: "timeout", pose: "eat" }, "thinking"],
		[{ type: "status", status: "idle" }, "happy"],
		[{ type: "timeout", pose: "happy" }, "idle"]
	]) {
		view = mascotTransition(view, action);
		assert.equal(view.pose, pose);
	}
});

test("an error takes priority until it times out and restores the current task state", () => {
	let view = initialMascot("thinking");
	view = mascotTransition(view, { type: "error" });
	view = mascotTransition(view, { type: "status", status: "idle" });
	assert.equal(view.pose, "error");
	assert.equal(mascotTransition(view, { type: "timeout", pose: "happy" }), view);
	assert.equal(mascotTransition(view, { type: "timeout", pose: "error" }).pose, "idle");
});

test("the perch wakes in surprise and cycles through click expressions while idle", () => {
	let view = initialMascot("idle");
	for (const [action, pose] of [
		[{ type: "sleep" }, "sleep"],
		[{ type: "activity" }, "surprise"],
		[{ type: "click", now: 10 }, "surprise"],
		[{ type: "timeout", pose: "surprise" }, "idle"],
		[{ type: "click", now: 20 }, "shy"],
		[{ type: "click", now: 500 }, "angry"],
		[{ type: "click", now: 1000 }, "shy"],
		[{ type: "click", now: 5000 }, "shy"]
	]) {
		view = mascotTransition(view, action);
		assert.equal(view.pose, pose);
	}
	const busy = initialMascot("thinking");
	assert.equal(mascotTransition(busy, { type: "sleep" }), busy);
	assert.equal(mascotTransition(busy, { type: "click", now: 5000 }), busy);
});
