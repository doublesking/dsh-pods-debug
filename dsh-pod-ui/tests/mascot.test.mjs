import test from "node:test";
import assert from "node:assert/strict";
import { initialMascot, MASCOT_PORTRAITS, mascotPoseForStatus, mascotTransition } from "../src/mascot.js";

test("hero states and perch reactions use distinct Xingling portraits", () => {
	assert.deepEqual(["idle", "thinking", "dispatch"].map(mascotPoseForStatus), ["idle", "thinking", "eat"]);
	assert.deepEqual(MASCOT_PORTRAITS, {
		idle: "xingling-heart",
		thinking: "xingling-ponder",
		eat: "xingling-eat",
		happy: "xingling-cheer",
		angry: "xingling-angry",
		shy: "xingling-shy",
		surprise: "xingling-surprise",
		error: "xingling-dizzy",
		sleep: "xingling-sleep"
	});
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
		[{ type: "click", now: 500 }, "happy"],
		[{ type: "click", now: 1000 }, "angry"],
		[{ type: "click", now: 5000 }, "shy"]
	]) {
		view = mascotTransition(view, action);
		assert.equal(view.pose, pose);
	}
	const busy = initialMascot("thinking");
	assert.equal(mascotTransition(busy, { type: "sleep" }), busy);
	assert.equal(mascotTransition(busy, { type: "click", now: 5000 }), busy);
});
