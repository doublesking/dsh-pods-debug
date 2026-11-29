// 仓库级检查：每个插件包都按同一套 dsh 插件约定打包，可以直接 `dsh plugin add` 安装。
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, dirname, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PLUGINS = ["dsh-pod-ui", "pod-muse-nudge"];
const CAPABILITIES = new Set(["fs:read", "fs:write", "shell", "subprocess", "network:egress", "network:ingress", "credentials:read", "credentials:list", "credentials:provider", "llm:adapter", "sessions:read", "system-prompt:write", "tools:register", "remote:expose", "plugin:install"]);
const read = (dir, file) => readFileSync(join(root, dir, file), "utf8");
const manifest = (dir) => JSON.parse(read(dir, "package.json"));

for (const dir of PLUGINS) {
	test(`${dir}: manifest follows the shared plugin conventions`, () => {
		const pkg = manifest(dir);
		assert.equal(pkg.name, dir);
		assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
		assert.equal(pkg.type, "module");
		assert.equal(typeof pkg.description, "string");
		assert.ok(pkg.keywords.includes("dsh-plugin") && pkg.keywords.includes("deepseek-harness") && pkg.keywords.includes("dsh-pods"));
		assert.equal(pkg.engines.node, "^22.19.0 || >=24.0.0");
		assert.equal(pkg.engines.dsh, pkg.peerDependencies["@deepseek-ai/dsh"]);
		assert.equal(pkg.peerDependenciesMeta["@deepseek-ai/dsh"].optional, true);
		assert.equal(pkg.repository.directory, dir);
		assert.equal(pkg.exports["."], "./lib/index.js");
		assert.equal(pkg.exports["./cordis.patch.yml"], "./cordis.patch.yml");
		assert.equal(pkg.exports["./package.json"], "./package.json");
		assert.equal(pkg.dsh.manifestVersion, 1);
		assert.equal(pkg.dsh.bundle.patch, "./cordis.patch.yml");
		assert.ok(Array.isArray(pkg.dsh.labels));
		for (const cap of pkg.dsh.capabilities) assert.ok(CAPABILITIES.has(cap), cap);
		assert.equal(typeof pkg.scripts.test, "string");
		assert.equal(typeof pkg.scripts.check, "string");
		for (const file of ["cordis.patch.yml", "README.md", "CHANGELOG.md", "icon.svg"]) {
			assert.ok(pkg.files.includes(file), `files lists ${file}`);
			assert.ok(existsSync(join(root, dir, file)), `${file} exists`);
		}
		for (const target of Object.values(pkg.exports)) assert.ok(existsSync(join(root, dir, target)), target);
		assert.equal(normalize(pkg.dsh.icon), "icon.svg");
	});

	test(`${dir}: bundle patch inserts one row named after the package`, () => {
		const patch = read(dir, "cordis.patch.yml");
		const names = [...patch.matchAll(/^\s+name:\s*['"]?([^'"\s]+)/gm)].map((m) => m[1]);
		assert.deepEqual(names, [dir]);
		assert.ok(!/path:|\/home\//.test(patch), "no absolute paths in the bundle patch");
	});

	test(`${dir}: changelog and README mention the current version`, () => {
		const { version } = manifest(dir);
		assert.match(read(dir, "CHANGELOG.md"), new RegExp(`## ${version.replaceAll(".", "\\.")}`));
		assert.ok(read(dir, "README.md").includes(`dsh plugin --profile <profile> add`));
	});
}

test("dsh-pod-ui declares its browser face", () => {
	const pkg = manifest("dsh-pod-ui");
	assert.equal(pkg.dsh.kind, "client");
	assert.equal(pkg.dsh.client.platform, "web");
	assert.equal(pkg.exports["./client"], "./lib/client.js");
	assert.ok(pkg.files.includes("lib/client.js") && pkg.files.includes("lib/config.js"));
});
