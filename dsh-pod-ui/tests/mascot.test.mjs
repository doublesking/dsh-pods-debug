import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { initialMascot, MASCOT_SPRITES, MASCOT_SPRITE_FOR_POSE, mascotPoseForStatus, mascotTransition, MASCOT_ACTIVITIES, chatPetPresentation, petOverlaps, readMascotActivity, saveMascotActivity } from "../src/mascot.js";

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

test("the pet fades only when a message intersects its artwork", () => {
	const pet = { left: 100, right: 180, top: 80, bottom: 196 };
	assert.equal(petOverlaps(pet, []), false);
	assert.equal(petOverlaps(pet, [{ left: 0, right: 300, top: 196, bottom: 250 }]), false);
	assert.equal(petOverlaps(pet, [{ left: 0, right: 100, top: 80, bottom: 196 }]), false);
	assert.equal(petOverlaps(pet, [{ left: 0, right: 300, top: 100, bottom: 220 }]), true);
	assert.equal(petOverlaps(pet, [{ left: 120, right: 140, top: 100, bottom: 120 }]), true);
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
