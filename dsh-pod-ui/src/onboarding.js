// 模块新手引导：第一次进入内置模块时，吉祥物在输入框上方给出这一步该做什么，「带我设置」把引导话术填进输入框交给模块自己去做。
// 不依赖 DOM 和 node:*，单测直接导入；构建时内嵌进 lib/client.js。
export const ONBOARDING_KEY_PREFIX = "pod-ui:onboarded:";

export const POD_ONBOARDING = Object.freeze({
	Inbox: Object.freeze({
		portrait: "xingling-wave",
		title: "连接邮箱",
		say: "嗨，我是 Inbox！先把邮箱连上，我才能帮你看新邮件、整理待办、起草回复～",
		steps: Object.freeze([
			"安装时勾选了邮件插件（dsh-email）才有邮件工具",
			"在 dsh 设置的邮件页里添加账号，授权码只填在设置页",
			"回来点「带我设置」，我检查一遍还差哪一步"
		]),
		prompt: "帮我完成邮箱初始化：先用 email_health 检查邮件插件和账号状态，告诉我还差哪一步、去哪里填。没有 email_* 工具就告诉我邮件插件没装、怎么装。账号密码和授权码我自己在设置页里填，不要让我发在聊天里。"
	}),
	Todo: Object.freeze({
		portrait: "xingling-thumbs-up",
		title: "记下第一条待办",
		say: "我是 Todo，你的待办都记在 todo.md 里，到点我会提醒你～",
		steps: Object.freeze([
			"直接说「明天 10 点交周报」，我就记下",
			"说「看看待办」随时查看、完成、改期",
			"来点「带我设置」，我们先记一条试试"
		]),
		prompt: "帮我初始化 Todo：没有 todo.md 就按你的准则建一份，然后用三句话告诉我怎么加待办、怎么设提醒，再帮我加一条试试：「明天上午 10 点 熟悉一下 DSH Pods」。"
	}),
	Ops: Object.freeze({
		portrait: "xingling-ponder",
		title: "做一次体检",
		say: "我是 Ops，管这台机器的健康：磁盘、内存、服务，有异常我先说～",
		steps: Object.freeze([
			"我默认只读，改系统的事只出操作单",
			"先做一次体检，认识一下这台机器",
			"之后说「巡检一下」随时再查"
		]),
		prompt: "帮我做一次初始体检：只读查看这台机器的系统版本、CPU、内存、磁盘和 dsh 服务状态，用 5 行以内告诉我结果和需要注意的地方，不改任何东西。"
	}),
	Surf: Object.freeze({
		portrait: "xingling-laptop",
		title: "装好 Pod 浏览器",
		say: "我是 Surf，用一台专属的 Chromium 帮你打开网页、找信息、填表～先把浏览器装好吧！",
		steps: Object.freeze([
			"浏览器跑在容器里，经 Playwright MCP 交给我",
			"需要 root 的安装步骤我只出操作单，你来执行",
			"装好后我打开一个网页验证"
		]),
		prompt: "帮我装好 Pod 浏览器：先检查有没有可用的浏览器工具（Playwright MCP）。没有就对照 https://github.com/doublesking/dsh-pods-debug/tree/main/deploy/browser 的说明，列出这台机器还缺的安装步骤，需要 root 的命令只给我操作单，不要自己执行；装好后打开 https://example.com 验证。"
	}),
	Radar: Object.freeze({
		portrait: "xingling-cheer",
		title: "配置 AI HOT",
		say: "我是 Radar，盯着 AI 圈的新闻和热点。我的消息源是 AI HOT 的 MCP 工具，先把它接上～",
		steps: Object.freeze([
			"在 dsh 设置里添加名为 aihot 的 MCP 服务器（aihot.news）",
			"工具名以 mcp__aihot__ 开头就说明接好了",
			"回来点「带我设置」，我调一次热点榜验证"
		]),
		prompt: "帮我配置 AI HOT MCP：先检查有没有 mcp__aihot__ 开头的工具。没有就告诉我在 dsh 里怎么添加名为 aihot 的 MCP 服务器、要填什么（不知道的地方如实说，不要编地址）；有的话调用 aihot_get_hot_topics 验证，给我前 3 条。"
	})
});

export function onboardingFor(name) {
	return typeof name === "string" && Object.hasOwn(POD_ONBOARDING, name) ? POD_ONBOARDING[name] : null;
}

export function onboardingDone(storage, name) {
	try {
		return storage?.getItem(`${ONBOARDING_KEY_PREFIX}${name}`) === "1";
	} catch {
		return false;
	}
}

export function markOnboardingDone(storage, name) {
	try {
		storage?.setItem(`${ONBOARDING_KEY_PREFIX}${name}`, "1");
	} catch {
		// 隐私模式等存不进：这次会话里照样关掉，下次再提示
	}
}
