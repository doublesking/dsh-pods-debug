import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { computePourGeometry, countPathPoints, resolveOrigin, createThemePour } from "../src/theme-pour.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("computePourGeometry covers 4 phases (pour/splash/rise/settle) for both dark and light directions", () => {
	for (const direction of ["dark", "light"]) {
		for (const [w, h, ox, oy] of [[1440, 900, 1360, 48], [390, 844, 352, 46]]) {
			const pPour = computePourGeometry(0.08, w, h, ox, oy, direction);
			const pSplash = computePourGeometry(0.20, w, h, ox, oy, direction);
			const pRise = computePourGeometry(0.55, w, h, ox, oy, direction);
			const pSettle = computePourGeometry(0.92, w, h, ox, oy, direction);
			const pEnd = computePourGeometry(1.0, w, h, ox, oy, direction);

			assert.equal(pPour.phase, "pour");
			assert.equal(pSplash.phase, "splash");
			assert.equal(pRise.phase, "rise");
			assert.equal(pSettle.phase, "settle");
			assert.equal(pEnd.phase, "settle");

			assert.ok(pPour.pathData.startsWith("M "));
			assert.ok(pSplash.pathData.includes("C "));
			assert.ok(pRise.meniscusPath.startsWith("M 0 "));
			assert.ok(pEnd.levelY < 0);
			assert.ok(pEnd.pathData.startsWith("M -8 -36 "));
		}
	}
});

test("computePourGeometry is a pure function and strictly caps path points <= 220", () => {
	for (const t of [0, 0.05, 0.15, 0.22, 0.35, 0.55, 0.75, 0.90, 1.0]) {
		const a = computePourGeometry(t, 1440, 900, 1360, 48, "dark");
		const b = computePourGeometry(t, 1440, 900, 1360, 48, "dark");
		assert.equal(a.pathData, b.pathData);
		assert.ok(a.pointCount <= 220, `pointCount ${a.pointCount} exceeded 220 at p=${t}`);
		assert.equal(a.pointCount, countPathPoints(a.pathData));
	}
});

test("resolveOrigin uses button bottom edge and falls back to bottom-left when element is null", () => {
	const fakeBtn = { getBoundingClientRect: () => ({ left: 334, width: 36, top: 10, height: 36, bottom: 46 }) };
	const btnOrigin = resolveOrigin(fakeBtn, 390, 844);
	assert.equal(btnOrigin.x, 352);
	assert.equal(btnOrigin.y, 56);

	const fallback = resolveOrigin(null, 1280, 800);
	assert.ok(fallback.x <= 40);
	assert.ok(fallback.y > 700);
});

test("createThemePour degrades cleanly when View Transitions API is unavailable", async () => {
	const pour = createThemePour();
	let applied = false;
	const res = await pour.pour({
		direction: "dark",
		applyTheme: () => {
			applied = true;
		}
	});
	assert.equal(applied, true);
	assert.equal(res.ok, true);
	assert.equal(res.degraded, true);
	assert.equal(pour.isAnimating(), false);
});

test("audio module and sound icons are completely removed from codebase and bundle", () => {
	assert.equal(existsSync(join(root, "src", "theme-pour-audio.js")), false);
	const built = readFileSync(join(root, "lib", "client.js"), "utf8");
	assert.ok(built.includes("function createThemePour("));
	assert.ok(built.includes("function syncThemeDomAttribute("));
	assert.equal(built.includes("createPourAudio"), false);
	assert.equal(built.includes("SOUND_ON_ICON"), false);
	assert.equal(built.includes("pourAudio"), false);
});
