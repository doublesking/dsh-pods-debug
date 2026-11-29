import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = readFileSync(join(root, "src", "client.src.js"), "utf8");

test("native elements are not matched by Chinese aria-label text (breaks in English UI)", () => {
	const hits = source.split("\n").map((line, i) => [i + 1, line]).filter(([, line]) => /aria-label[*^$|~]?=["'][^"']*[\u4e00-\u9fff]/.test(line));
	assert.deepEqual(hits, []);
});

test("every text-matched native label lists both the zh and en dsh strings", () => {
	const block = source.match(/const TEXT = \{([\s\S]*?)\n\t\t\};/);
	assert.ok(block, "TEXT table not found");
	const entries = [...block[1].matchAll(/(\w+): \[([^\]]*)\]/g)];
	assert.ok(entries.length >= 4);
	for (const [, key, list] of entries) {
		const texts = [...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
		assert.ok(texts.some((t) => /[\u4e00-\u9fff]/.test(t)), `${key} has no zh text`);
		assert.ok(texts.some((t) => /^[\x20-\x7e]+$/.test(t)), `${key} has no en text`);
	}
});
