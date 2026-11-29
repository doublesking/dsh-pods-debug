import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { POD_CONFIG_ROUTE, POD_DEFAULT_MODULES, moduleSlugOf, resolvePodConfig } from "../lib/config.js";
import { apply, podConfigResponse } from "../lib/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("resolvePodConfig: zero config keeps the built-in modules under $HOME/work", () => {
	const cfg = resolvePodConfig({}, "/home/alice");
	assert.equal(cfg.workDir, "/home/alice/work");
	assert.deepEqual(cfg.modules.map((m) => m.name), POD_DEFAULT_MODULES.map((m) => m.name));
	assert.equal(cfg.modules.find((m) => m.name === "Inbox").dir, "/home/alice/work/modules/inbox");
	assert.equal(cfg.modules.find((m) => m.name === "Cinema").dir, null);
	assert.deepEqual(cfg.externalBoards, { gemini: true, muse: true });
});

test("resolvePodConfig: falls back to /home/dsh when $HOME is unknown or relative", () => {
	assert.equal(resolvePodConfig(undefined, null).workDir, "/home/dsh/work");
	assert.equal(resolvePodConfig({ workDir: "relative/work" }, "home").workDir, "/home/dsh/work");
});

test("resolvePodConfig: custom workDir, module list and board switches", () => {
	const cfg = resolvePodConfig({
		workDir: "/srv/pod/work/",
		modules: ["Todo", { name: "Notes", desc: "笔记", dir: "modules/notes" }, { name: "Abs", dir: "/data/abs/" }, { name: "Todo" }, { name: "TooLongName" }, { name: "Esc", dir: "../etc" }],
		externalBoards: { muse: false }
	}, "/home/alice");
	assert.equal(cfg.workDir, "/srv/pod/work");
	assert.deepEqual(cfg.modules, [
		{ name: "Todo", desc: "待办事项", dir: "/srv/pod/work/modules/todo" },
		{ name: "Notes", desc: "笔记", dir: "/srv/pod/work/modules/notes" },
		{ name: "Abs", desc: null, dir: "/data/abs" },
		{ name: "Esc", desc: null, dir: null }
	]);
	assert.deepEqual(cfg.externalBoards, { gemini: true, muse: false });
	assert.deepEqual(resolvePodConfig({ externalBoards: false }, "/h").externalBoards, { gemini: false, muse: false });
});

test("resolvePodConfig is idempotent on its own output (browser re-resolves the route body)", () => {
	const once = resolvePodConfig({ workDir: "/srv/w", modules: [{ name: "Cinema" }, { name: "X", dir: "x" }] }, "/h");
	assert.deepEqual(resolvePodConfig(once, null), once);
});

test("moduleSlugOf follows the configured workDir", () => {
	assert.equal(moduleSlugOf("/srv/w/modules/surf/muse", "/srv/w"), "surf");
	assert.equal(moduleSlugOf("/srv/w/modules/", "/srv/w"), null);
	assert.equal(moduleSlugOf("/home/dsh/work/modules/surf", "/srv/w"), null);
	assert.equal(moduleSlugOf(undefined, "/srv/w"), null);
});

test("host half registers a read-only GET route with the resolved config", async () => {
	const routes = [];
	const ctx = { inject: (deps, fn) => { assert.deepEqual(deps, ["connection"]); fn({ connection: { fetch: { register: (r) => routes.push(r) } } }); } };
	apply(ctx, { workDir: "/srv/w", externalBoards: false });
	assert.equal(routes.length, 1);
	assert.equal(routes[0].path, POD_CONFIG_ROUTE);
	assert.deepEqual(routes[0].methods, ["GET"]);
	assert.equal(routes[0].requestBody, "buffered");
	const res = routes[0].fetch(new Request("http://x" + POD_CONFIG_ROUTE));
	assert.equal(res.headers.get("cache-control"), "no-store");
	const body = await res.json();
	assert.equal(body.workDir, "/srv/w");
	assert.deepEqual(body.externalBoards, { gemini: false, muse: false });
	assert.ok((await podConfigResponse({ a: 1 }).json()).a === 1);
});

test("host half tolerates a host without the connection service", () => {
	assert.doesNotThrow(() => apply({}, {}));
	assert.doesNotThrow(() => apply({ inject: (d, fn) => fn({}) }));
});

test("built client embeds the config module and carries no personal absolute paths", () => {
	const src = readFileSync(join(root, "src", "client.src.js"), "utf8");
	const built = readFileSync(join(root, "lib", "client.js"), "utf8");
	assert.ok(!src.includes("/home/dsh/work"));
	assert.ok(!/home\\\/dsh/.test(src));
	assert.ok(built.includes("function resolvePodConfig("));
	assert.ok(!built.includes("/*__POD_CONFIG__*/"));
	assert.ok(!/^export /m.test(built.slice(built.indexOf("function resolvePodConfig(") - 4000, built.indexOf("function resolvePodConfig("))));
	assert.ok(/if \(loaded\.externalBoards\.gemini\) startGeminiBoard/.test(built));
	assert.ok(/if \(loaded\.externalBoards\.muse\) startMuseBoard/.test(built));
});

test("resolvePodConfig: the main session title cannot be a module", () => {
	const { modules } = resolvePodConfig({ modules: ["Pod", "Inbox"] }, "/home/x");
	assert.deepEqual(modules.map((m) => m.name), ["Inbox"]);
});

test("bundle: Muse visibility follows the Surf module's directory", () => {
	const bundle = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
	assert.match(bundle, /entry\.name === "Surf"\)\?\.dir/);
	assert.match(bundle, /files\.read\(routerId, museBoardPath\(\)/);
	assert.doesNotMatch(bundle, /"modules\/surf\/muse\/board\.json"/);
	assert.doesNotMatch(bundle, /=== "surf"/);
});
