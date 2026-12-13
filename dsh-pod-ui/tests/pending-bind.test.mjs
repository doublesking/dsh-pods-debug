import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../src/client.src.js", import.meta.url), "utf8");
const bindHook = source.slice(source.indexOf("function usePendingBind("), source.indexOf("function finishAutoReturn("));

function fixture() {
	let finish;
	let calls = 0;
	const pending = { kind: "main", dir: "/work", known: new Set(), since: Date.now() };
	const context = vm.createContext({
		pendingBind: pending, PENDING_TTL_MS: 60_000, pinnedSessions: new Set(), console,
		useEffect: (effect) => effect(), mainViewSessionId: () => "new",
		endPending: () => { context.pendingBind = null; }
	});
	vm.runInContext(bindHook, context);
	const bound = new Promise((resolve) => { finish = resolve; });
	const run = () => context.usePendingBind({ new: { cwd: "/work", blank: false } }, () => {
		calls += 1;
		return bound;
	});
	return { context, pending, run, finish, calls: () => calls };
}

test("a main handoff remains pending through rename/pin and binds only once", async () => {
	const f = fixture();
	f.run();
	assert.equal(f.context.pendingBind, f.pending);
	f.run();
	assert.equal(f.calls(), 1);
	f.finish();
	await new Promise(setImmediate);
	assert.equal(f.context.pendingBind, null);
});

test("finishing an old handoff does not clear a newly requested destination", async () => {
	const f = fixture();
	f.run();
	const next = { kind: "module", name: "Todo" };
	f.context.pendingBind = next;
	f.finish();
	await new Promise(setImmediate);
	assert.equal(f.context.pendingBind, next);
});
