import test from "node:test";
import assert from "node:assert/strict";

import { POD_DEFAULT_MODULES } from "../lib/config.js";
import { ONBOARDING_KEY_PREFIX, markOnboardingDone, onboardingDone, onboardingFor } from "../src/onboarding.js";

const memoryStorage = () => {
	const map = new Map();
	return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), map };
};

test("every default module has a mascot guide with steps and a starter prompt", () => {
	for (const { name } of POD_DEFAULT_MODULES) {
		const guide = onboardingFor(name);
		assert.ok(guide, name);
		assert.ok(guide.title && guide.say && guide.prompt, name);
		assert.ok(guide.steps.length >= 2 && guide.steps.length <= 4, name);
	}
	assert.equal(onboardingFor("NAS"), null);
	assert.equal(onboardingFor("toString"), null);
	assert.equal(onboardingFor(undefined), null);
});

test("guides point at the initialisation each module needs", () => {
	assert.match(onboardingFor("Inbox").prompt, /email_health/);
	assert.match(onboardingFor("Surf").prompt, /deploy\/browser/);
	assert.match(onboardingFor("Radar").prompt, /mcp__aihot__/);
});

test("each module guide uses its own Xingling pose", () => {
	assert.deepEqual(Object.fromEntries(POD_DEFAULT_MODULES.map(({ name }) => [name, onboardingFor(name).portrait])), {
		Inbox: "xingling-wave",
		Todo: "xingling-thumbs-up",
		Ops: "xingling-ponder",
		Surf: "xingling-laptop",
		Radar: "xingling-cheer"
	});
});

test("dismissal is remembered per module and survives a broken storage", () => {
	const storage = memoryStorage();
	assert.equal(onboardingDone(storage, "Inbox"), false);
	markOnboardingDone(storage, "Inbox");
	assert.equal(storage.map.get(`${ONBOARDING_KEY_PREFIX}Inbox`), "1");
	assert.equal(onboardingDone(storage, "Inbox"), true);
	assert.equal(onboardingDone(storage, "Surf"), false);
	const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
	assert.equal(onboardingDone(broken, "Inbox"), false);
	assert.doesNotThrow(() => markOnboardingDone(broken, "Inbox"));
	assert.equal(onboardingDone(null, "Inbox"), false);
});
