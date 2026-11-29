// 账本 / 记忆阅读页用的极简 Markdown 解析：只产出数据结构，由 React 当文本渲染，原文里的 HTML 和脚本一律当普通字符显示，从不执行。
// 支持：标题、段落、无序/有序/任务列表（缩进分层）、引用、围栏代码、分隔线、表格、行内代码、粗体、斜体、链接（只放行 http/https/mailto）。

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+-]*)\s*$/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^ {0,3}>\s?(.*)$/;
const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TASK = /^\[([ xX])\]\s+(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

/** 只放行 http(s) 和 mailto 链接；其他（javascript:、data:、相对路径）都不当链接。 */
export function safeHref(url) {
	if (typeof url !== "string") return null;
	const trimmed = url.trim();
	return /^(https?:\/\/|mailto:)/i.test(trimmed) ? trimmed : null;
}

const INLINE = /(`+)([\s\S]*?[^`])\1(?!`)|\*\*(?=\S)([\s\S]*?\S)\*\*|\*(?=[^\s*])([^*]*?[^\s*])\*|\[([^\]]+)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)|<((?:https?:\/\/|mailto:)[^>\s]+)>/;

/** 行内：[{ t: "text"|"code"|"strong"|"em"|"link", ... }]。 */
export function parseInline(text) {
	const out = [];
	const pushText = (value) => {
		if (value === "") return;
		const last = out.at(-1);
		if (last?.t === "text") last.v += value;
		else out.push({ t: "text", v: value });
	};
	let at = 0;
	// 每次调用用新的正则：粗体/斜体/链接里面会递归调用，共用一个 lastIndex 会互相打乱
	const pattern = new RegExp(INLINE.source, "g");
	const source = String(text ?? "");
	for (let m = pattern.exec(source); m !== null; m = pattern.exec(source)) {
		pushText(source.slice(at, m.index));
		at = m.index + m[0].length;
		if (m[1] !== undefined) out.push({ t: "code", v: m[2].replace(/^ (.*) $/, "$1") });
		else if (m[3] !== undefined) out.push({ t: "strong", c: parseInline(m[3]) });
		else if (m[4] !== undefined) out.push({ t: "em", c: parseInline(m[4]) });
		else if (m[5] !== undefined) {
			const href = safeHref(m[6]);
			if (href === null) pushText(m[5]);
			else out.push({ t: "link", href, c: parseInline(m[5]) });
		} else if (m[7] !== undefined) out.push({ t: "link", href: m[7], c: [{ t: "text", v: m[7] }] });
	}
	pushText(source.slice(at));
	return out;
}

function splitRow(line) {
	let row = line.trim();
	if (row.startsWith("|")) row = row.slice(1);
	if (row.endsWith("|") && !row.endsWith("\\|")) row = row.slice(0, -1);
	return row.split(/(?<!\\)\|/).map((cell) => parseInline(cell.trim().replace(/\\\|/g, "|")));
}

function startsBlock(line, next) {
	return FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || LIST_ITEM.test(line) || (line.includes("|") && next !== undefined && TABLE_SEP.test(next) && next.includes("-"));
}

/** 块级：[{ type: "heading"|"paragraph"|"list"|"quote"|"code"|"rule"|"table", ... }]。 */
export function parseMarkdown(text) {
	const lines = String(text ?? "").replace(/\r\n?/g, "\n").split("\n");
	const blocks = [];
	let i = 0;
	while (i < lines.length) {
		const line = lines[i];
		if (line.trim() === "") {
			i += 1;
			continue;
		}
		const fence = line.match(FENCE);
		if (fence) {
			const body = [];
			i += 1;
			while (i < lines.length && !(lines[i].trim().startsWith(fence[1][0].repeat(fence[1].length)) && lines[i].trim().replace(/[`~]/g, "") === "")) body.push(lines[i++]);
			i += 1;
			blocks.push({ type: "code", lang: fence[2], text: body.join("\n") });
			continue;
		}
		const heading = line.match(HEADING);
		if (heading) {
			blocks.push({ type: "heading", level: heading[1].length, c: parseInline(heading[2]) });
			i += 1;
			continue;
		}
		if (RULE.test(line)) {
			blocks.push({ type: "rule" });
			i += 1;
			continue;
		}
		if (QUOTE.test(line)) {
			const body = [];
			while (i < lines.length && QUOTE.test(lines[i])) body.push(lines[i++].match(QUOTE)[1]);
			blocks.push({ type: "quote", c: parseMarkdown(body.join("\n")) });
			continue;
		}
		if (LIST_ITEM.test(line)) {
			const ordered = /\d/.test(line.match(LIST_ITEM)[2]);
			const items = [];
			while (i < lines.length) {
				const item = lines[i].match(LIST_ITEM);
				if (item && item[1].length < 2 && /\d/.test(item[2]) !== ordered) break;
				if (item) {
					const indent = item[1].replace(/\t/g, "    ").length;
					const task = item[3].match(TASK);
					items.push({ depth: Math.min(Math.floor(indent / 2), 4), checked: task ? task[1] !== " " : undefined, raw: task ? task[2] : item[3] });
					i += 1;
				} else if (lines[i].trim() !== "" && /^\s{2,}/.test(lines[i]) && items.length > 0) {
					items.at(-1).raw += ` ${lines[i].trim()}`;
					i += 1;
				} else break;
			}
			blocks.push({ type: "list", ordered, items: items.map(({ raw, ...rest }) => ({ ...rest, c: parseInline(raw) })) });
			continue;
		}
		if (line.includes("|") && TABLE_SEP.test(lines[i + 1] ?? "") && (lines[i + 1] ?? "").includes("-")) {
			const head = splitRow(line);
			i += 2;
			const rows = [];
			while (i < lines.length && lines[i].trim() !== "" && lines[i].includes("|")) rows.push(splitRow(lines[i++]));
			blocks.push({ type: "table", head, rows });
			continue;
		}
		const body = [line.trim()];
		i += 1;
		while (i < lines.length && lines[i].trim() !== "" && !startsBlock(lines[i], lines[i + 1])) body.push(lines[i++].trim());
		blocks.push({ type: "paragraph", c: parseInline(body.join("\n")) });
	}
	return blocks;
}
