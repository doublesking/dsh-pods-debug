// 构建 lib/client.js：把 assets/ 中的立绘、lib/config.js 与 theme-pour 等模块内嵌进 src/client.src.js，输出 lib/client.js（dsh ModuleLoader 格式）。
// 用法：node tools/build.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { POD_ONBOARDING } from "../src/onboarding.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const assetsDir = join(root, "assets");
const required = [
	...["idle-body", "idle-tail", "idle-blink-eyes", "think-body", "think-tail", "dispatch-body", "dispatch-tail"].map((key) => [key, "png"]),
	...Object.values(POD_ONBOARDING).map(({ portrait }) => [portrait, "webp"])
];
const assets = Object.fromEntries(required.map(([key, format]) => [
	key, `data:image/${format};base64,${readFileSync(join(assetsDir, `${key}.${format}`)).toString("base64")}`
]));

function stripEsmExports(code) {
	return code
		.replace(/^export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, "")
		.replace(/^export\s*\{[^}]*\};?\s*$/gm, "");
}

const bundledPour = stripEsmExports(readFileSync(join(root, "src", "theme-pour.js"), "utf8"));
const bundledKeeper = stripEsmExports(readFileSync(join(root, "src", "attachment-keeper.js"), "utf8"));
const bundledAccountMenu = stripEsmExports(readFileSync(join(root, "src", "account-menu.js"), "utf8"));
const bundledConfig = stripEsmExports(readFileSync(join(root, "lib", "config.js"), "utf8"));
const bundledMarkdown = stripEsmExports(readFileSync(join(root, "src", "markdown-lite.js"), "utf8"));
const bundledOnboarding = stripEsmExports(readFileSync(join(root, "src", "onboarding.js"), "utf8"));

const source = readFileSync(join(root, "src", "client.src.js"), "utf8");
if (source.split("/*__ASSETS__*/").length !== 2) throw new Error("expected exactly one /*__ASSETS__*/ placeholder");
if (source.split("/*__THEME_POUR__*/").length !== 2) throw new Error("expected exactly one /*__THEME_POUR__*/ placeholder");
if (source.split("/*__ATTACHMENT_KEEPER__*/").length !== 2) throw new Error("expected exactly one /*__ATTACHMENT_KEEPER__*/ placeholder");
if (source.split("/*__ACCOUNT_MENU__*/").length !== 2) throw new Error("expected exactly one /*__ACCOUNT_MENU__*/ placeholder");
if (source.split("/*__POD_CONFIG__*/").length !== 2) throw new Error("expected exactly one /*__POD_CONFIG__*/ placeholder");
if (source.split("/*__MARKDOWN_LITE__*/").length !== 2) throw new Error("expected exactly one /*__MARKDOWN_LITE__*/ placeholder");
if (source.split("/*__ONBOARDING__*/").length !== 2) throw new Error("expected exactly one /*__ONBOARDING__*/ placeholder");

const out = source
	.replace("/*__ASSETS__*/", JSON.stringify(assets))
	.replace("/*__THEME_POUR__*/", () => bundledPour)
	.replace("/*__ATTACHMENT_KEEPER__*/", () => bundledKeeper)
	.replace("/*__ACCOUNT_MENU__*/", () => bundledAccountMenu)
	.replace("/*__MARKDOWN_LITE__*/", () => bundledMarkdown)
	.replace("/*__ONBOARDING__*/", () => bundledOnboarding)
	.replace("/*__POD_CONFIG__*/", () => bundledConfig);

writeFileSync(join(root, "lib", "client.js"), out);
process.stdout.write(`lib/client.js ${(out.length / 1024).toFixed(0)} KB, assets: ${Object.keys(assets).join(", ")}\n`);
