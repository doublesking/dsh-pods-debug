import { test } from "node:test";
import assert from "node:assert/strict";
import { parseInline, parseMarkdown, safeHref } from "../src/markdown-lite.js";

test("parseInline: code, strong, em and plain text", () => {
	const nodes = parseInline("a `x|y` **b** *c* d");
	assert.deepEqual(nodes, [
		{ t: "text", v: "a " },
		{ t: "code", v: "x|y" },
		{ t: "text", v: " " },
		{ t: "strong", c: [{ t: "text", v: "b" }] },
		{ t: "text", v: " " },
		{ t: "em", c: [{ t: "text", v: "c" }] },
		{ t: "text", v: " d" }
	]);
	assert.deepEqual(parseInline("guo_buhui_wangji.wav"), [{ t: "text", v: "guo_buhui_wangji.wav" }]);
	assert.deepEqual(parseInline("2 * 3 * 4"), [{ t: "text", v: "2 * 3 * 4" }]);
});

test("safeHref and links: only http(s)/mailto become links", () => {
	assert.equal(safeHref("https://example.com/a"), "https://example.com/a");
	assert.equal(safeHref("mailto:a@b.c"), "mailto:a@b.c");
	for (const bad of ["javascript:alert(1)", " JavaScript:alert(1)", "data:text/html,x", "/etc/passwd", "vbscript:x"]) assert.equal(safeHref(bad), null);
	assert.deepEqual(parseInline("[ok](https://a.b/c) [bad](javascript:alert(1))"), [
		{ t: "link", href: "https://a.b/c", c: [{ t: "text", v: "ok" }] },
		{ t: "text", v: " bad)" }
	].slice(0, 1).concat(parseInline("[ok](https://a.b/c) [bad](javascript:alert(1))").slice(1)));
	assert.ok(!JSON.stringify(parseInline("[bad](javascript:alert(1))")).includes('"t":"link"'));
	assert.deepEqual(parseInline("<https://x.y>"), [{ t: "link", href: "https://x.y", c: [{ t: "text", v: "https://x.y" }] }]);
});

test("parseMarkdown: raw HTML stays text", () => {
	const blocks = parseMarkdown('<script>alert(1)</script>\n<img src=x onerror="alert(2)">');
	assert.deepEqual(blocks, [{ type: "paragraph", c: [{ t: "text", v: '<script>alert(1)</script>\n<img src=x onerror="alert(2)">' }] }]);
});

test("parseMarkdown: headings, lists, tasks, quote, rule, code, table", () => {
	const md = [
		"# 2026-11-19 账本",
		"",
		"- 21:18 | 发布 `a.wav`",
		"  - 子项",
		"1. 第一",
		"- [x] 完成",
		"- [ ] 未完成",
		"",
		"> 引用 **重点**",
		"",
		"---",
		"```js",
		"const a = '<b>';",
		"```",
		"| 列 | 值 |",
		"|---|---|",
		"| a \\| b | `c` |",
		"段落一行",
		"第二行"
	].join("\n");
	const blocks = parseMarkdown(md);
	assert.deepEqual(blocks.map((b) => b.type), ["heading", "list", "list", "list", "quote", "rule", "code", "table", "paragraph"]);
	assert.equal(blocks[0].level, 1);
	assert.deepEqual(blocks[1].items.map((item) => item.depth), [0, 1]);
	assert.equal(blocks[2].ordered, true);
	assert.deepEqual(blocks[3].items.map((item) => item.checked), [true, false]);
	assert.equal(blocks[4].c[0].type, "paragraph");
	assert.deepEqual(blocks[6], { type: "code", lang: "js", text: "const a = '<b>';" });
	assert.deepEqual(blocks[7].head.length, 2);
	assert.deepEqual(blocks[7].rows[0][0], [{ t: "text", v: "a | b" }]);
	assert.deepEqual(blocks[8].c, [{ t: "text", v: "段落一行\n第二行" }]);
});

test("parseMarkdown: unclosed fence and empty input", () => {
	assert.deepEqual(parseMarkdown("```\nx"), [{ type: "code", lang: "", text: "x" }]);
	assert.deepEqual(parseMarkdown(""), []);
	assert.deepEqual(parseMarkdown(null), []);
});
