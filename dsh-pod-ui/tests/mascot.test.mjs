import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { initialMascot, MASCOT_SPRITES, MASCOT_SPRITE_FOR_POSE, mascotPoseForStatus, mascotTransition } from "../src/mascot.js";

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
