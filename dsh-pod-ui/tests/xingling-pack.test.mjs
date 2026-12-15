import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { MASCOT_ACTIVITIES, MASCOT_SPRITES } from "../src/mascot.js";
import { POD_ONBOARDING } from "../src/onboarding.js";

const pack = new URL("../../xingling/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", pack)));
const spec = JSON.parse(readFileSync(new URL("../assets-src/xingling/pet_request.json", import.meta.url)));
const sort = (items) => items.slice().sort();

test("Xingling pack covers every source sprite state, look angle, activity, and onboarding pose", () => {
	const ids = (group) => sort(manifest.states.filter((state) => state.group === group).map((state) => state.id));
	assert.deepEqual(ids("state"), sort(spec.rows.filter((row) => !row.directions).map((row) => row.state)));
	for (const state of Object.keys(MASCOT_SPRITES)) assert.ok(ids("state").includes(state));
	assert.deepEqual(ids("activity"), sort(Object.keys(MASCOT_ACTIVITIES).filter((id) => id !== "auto").map((id) => `activity-${id}`)));
	assert.deepEqual(ids("portrait"), sort(Object.values(POD_ONBOARDING).map(({ portrait }) => portrait.replace("xingling-", "portrait-"))));
	const directions = spec.rows.flatMap((row) => row.directions ?? []);
	assert.deepEqual(ids("look"), sort(directions.map((angle) => `look-${angle.replace(".", "-")}`)));
	assert.deepEqual(manifest.states.filter((state) => state.group === "look").map((state) => state.directionDegrees), directions.map(Number));
	assert.ok(ids("state").includes(manifest.defaultState));
});

test("Xingling manifest points to all and only the bundled RGBA PNGs at their declared sizes", () => {
	assert.deepEqual(sort(manifest.states.map((state) => state.file)), sort(readdirSync(new URL("states/", pack)).map((file) => `states/${file}`)));
	const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
	for (const state of manifest.states) {
		assert.equal(state.file, `states/${state.id}.png`);
		assert.ok(state.label.trim() && state.usage.trim(), state.id);
		const png = readFileSync(new URL(state.file, pack));
		assert.deepEqual(png.subarray(0, 8), pngSignature, state.id);
		assert.equal(png[25], 6, state.id);
		assert.equal(png.readUInt32BE(16), state.width, state.id);
		assert.equal(png.readUInt32BE(20), state.height, state.id);
	}
	assert.deepEqual(readFileSync(new URL(manifest.sheet, pack)).subarray(0, 8), pngSignature);
});
