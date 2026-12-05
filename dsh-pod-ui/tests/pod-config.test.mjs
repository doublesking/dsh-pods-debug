import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { POD_CONFIG_ROUTE, POD_DEFAULT_MODULES, POD_ENSURE_DIR_ROUTE, ensurableDirs, moduleSlugOf, resolvePodConfig } from "../lib/config.js";
import { apply, ensureDirResponse, podConfigResponse } from "../lib/index.js";

const noMkdir = () => Promise.resolve();

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("resolvePodConfig: zero config keeps the built-in modules under $HOME/work", () => {
	const cfg = resolvePodConfig({}, "/home/alice");
	assert.equal(cfg.workDir, "/home/alice/work");
	assert.deepEqual(cfg.modules.map((m) => m.name), POD_DEFAULT_MODULES.map((m) => m.name));
	assert.equal(cfg.modules.find((m) => m.name === "Inbox").dir, "/home/alice/work/modules/inbox");
	assert.deepEqual(cfg.modules.map((m) => m.name), ["Inbox", "Todo", "Ops", "Surf", "Radar"]);
	assert.deepEqual(cfg.externalBoards, { gemini: false, muse: false });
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
	assert.deepEqual(cfg.externalBoards, { gemini: false, muse: false });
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
	apply(ctx, { workDir: "/srv/w", externalBoards: false }, noMkdir);
	assert.equal(routes.length, 2);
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

test("optional built-in modules can be added back by name", () => {
	const cfg = resolvePodConfig({ modules: ["Inbox", "NAS", "Cinema"] }, "/home/alice");
	assert.deepEqual(cfg.modules, [
		{ name: "Inbox", desc: "邮件管家", dir: "/home/alice/work/modules/inbox" },
		{ name: "NAS", desc: "NAS 助手", dir: "/home/alice/work/modules/nas" },
		{ name: "Cinema", desc: "影视推荐", dir: null }
	]);
	assert.deepEqual(resolvePodConfig({ externalBoards: { gemini: true } }, "/h").externalBoards, { gemini: true, muse: false });
	assert.deepEqual(resolvePodConfig({ externalBoards: true }, "/h").externalBoards, { gemini: true, muse: true });
});

test("apply creates the work and module directories up front", async () => {
	const made = [];
	apply({}, { workDir: "/srv/w" }, (dir, opts) => { made.push([dir, opts.recursive]); return Promise.resolve(); });
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.deepEqual(made.map(([dir]) => dir), ["/srv/w", ...["inbox", "todo", "ops", "surf", "radar"].map((m) => `/srv/w/modules/${m}`)]);
	assert.ok(made.every(([, recursive]) => recursive === true));
});

test("ensure-dir route creates a missing module directory and refuses anything else", async () => {
	const resolved = resolvePodConfig({ workDir: "/srv/w" }, "/h");
	assert.deepEqual(ensurableDirs(resolved).slice(0, 2), ["/srv/w", "/srv/w/modules/inbox"]);
	const made = [];
	const post = (body) => new Request("http://x" + POD_ENSURE_DIR_ROUTE, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });
	const ok = await ensureDirResponse(post({ dir: "/srv/w/modules/inbox/" }), resolved, (dir) => { made.push(dir); return Promise.resolve(); });
	assert.equal(ok.status, 200);
	assert.deepEqual(await ok.json(), { ok: true, dir: "/srv/w/modules/inbox" });
	assert.deepEqual(made, ["/srv/w/modules/inbox"]);
	for (const bad of [{ dir: "/etc" }, { dir: "/srv/w/modules/../x" }, { dir: "/srv/w/modules/nas" }, {}, "nope"]) {
		assert.equal((await ensureDirResponse(post(bad), resolved, () => assert.fail("must not mkdir"))).status, 400);
	}
	const failed = await ensureDirResponse(post({ dir: "/srv/w" }), resolved, () => Promise.reject(Object.assign(new Error("x"), { code: "EACCES" })));
	assert.equal(failed.status, 500);
	assert.equal((await failed.json()).error, "EACCES");
});

test("host half registers the ensure-dir POST route", async () => {
	const routes = [];
	apply({ inject: (deps, fn) => fn({ connection: { fetch: { register: (r) => routes.push(r) } } }) }, { workDir: "/srv/w" }, noMkdir);
	const route = routes.find((r) => r.path === POD_ENSURE_DIR_ROUTE);
	assert.deepEqual(route.methods, ["POST"]);
	const res = await route.fetch(new Request("http://x" + POD_ENSURE_DIR_ROUTE, { method: "POST", body: JSON.stringify({ dir: "/srv/w/modules/todo" }) }));
	assert.equal(res.status, 200);
});

test("host half tolerates a host without the connection service", () => {
	assert.doesNotThrow(() => apply({}, {}, noMkdir));
	assert.doesNotThrow(() => apply({ inject: (d, fn) => fn({}) }, {}, noMkdir));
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
