import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "..", "install.sh");
const run = (...args) => execFileSync("bash", [script, "--dry-run", ...args], { encoding: "utf8", env: { ...process.env, HOME: "/home/u", DSH_PROFILE: "web" }, stdio: ["ignore", "pipe", "pipe"] });

test("default install: UI plugin and five modules only, optional parts off", () => {
	const out = run("--yes");
	assert.match(out, /dsh plugin --profile web add link:\/home\/u\/plugins\/dsh-pod-ui/);
	for (const m of ["inbox", "todo", "ops", "surf", "radar"]) assert.match(out, new RegExp(`mkdir -p /home/u/work/modules/${m}\\n`));
	assert.doesNotMatch(out, /modules\/nas|muse-nudge|dsh-auth-gate|dsh-email|\/agy/);
	assert.match(out, /login=0 email=0 agy=0/);
	assert.match(out, /cp \S+\/deploy\/dsh\/AGENTS\.md \/home\/u\/\.dsh\/AGENTS\.md/);
	assert.match(out, /- id: agent-instructions\n\s+disabled: false\n\s+config:\n\s+maxBytes: 65536/);
});

test("optional login, email and AGY are installed only when chosen", () => {
	const out = run("--yes", "--with-auth", "--with-email", "--with-agy", "--profile", "p2");
	assert.match(out, /--profile p2 add dsh-auth-gate@0\.23\.1/);
	assert.match(out, /telemetry: false\n\s+cookieSecure: true/);
	assert.match(out, /dsh-auth-gate@0\.23\.1: patches\/dsh-auth-gate@0\.23\.1\.patch/);
	assert.match(run("--yes", "--with-auth", "--auth-http"), /cookieSecure: false/);
	assert.match(run("--yes", "--with-auth", "--auth-origin", "http://10.0.0.1:3083"), /cookieSecure: true\n\s+publicHost: "http:\/\/10\.0\.0\.1:3083"/);
	assert.doesNotMatch(out, /publicHost/);
	assert.match(out, /--profile p2 add dsh-email/);
	assert.match(out, /cp -R .*pod-gemini\/\. \/home\/u\/agy\//);
	assert.match(out, /login=1 email=1 agy=1/);
	assert.match(run("--yes", "--with-email").toString(), /login=0 email=1 agy=0/);
});

test("non-interactive stdin never blocks on questions", () => {
	assert.match(run(), /login=0 email=0 agy=0/);
});

test("only a top-level [] counts as dsh's empty patch list", async () => {
	const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
	const { tmpdir } = await import("node:os");
	const home = mkdtempSync(join(tmpdir(), "pod-install-"));
	const patch = join(home, ".dsh/profiles/web/cordis.patch.yml");
	mkdirSync(dirname(patch), { recursive: true });
	const dry = () => execFileSync("bash", [script, "--dry-run", "--yes"], { encoding: "utf8", env: { ...process.env, HOME: home, DSH_PROFILE: "web" }, stdio: ["ignore", "pipe", "pipe"] });
	writeFileSync(patch, "- id: dsh-pod-ui\n  config:\n    modules:\n      []\n");
	assert.doesNotMatch(dry(), /drop the empty list/);
	writeFileSync(patch, "[]");
	assert.match(dry(), /drop the empty list[\s\S]*- id: agent-instructions/);
});
