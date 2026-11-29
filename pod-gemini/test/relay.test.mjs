import { test } from "node:test";
import assert from "node:assert/strict";
import { MODELS, TIERS, applyWithFallback, quotaFallback, resolveSettings, stallFallback, takeDirective } from "../relay.mjs";

const none = { tier: null, model: null, effort: null };

// setOption 替身：fails 里列出的 "configId=value" 返回错误，其余成功；calls 记下调用顺序。
// 和实测的 agy 一样：切到 Claude 后 configOptions 里没有 thought_level；offered=false 模拟拿不到 configOptions。
function fakeAgy(fails = [], { offered = true } = {}) {
	const calls = [];
	let model = MODELS.flash;
	const setOption = async (configId, value) => {
		calls.push(`${configId}=${value}`);
		if (fails.includes(`${configId}=${value}`)) return { error: "Invalid value", offered: null };
		if (configId === "model") model = value;
		if (!offered) return { error: null, offered: null };
		return { error: null, offered: model === MODELS.flash ? ["model", "thought_level", "mode"] : ["model", "mode"] };
	};
	return { calls, setOption };
}

test("五档映射到新账号的模型 id", () => {
	assert.deepEqual(MODELS, { flash: "gemini-3.8-flash", sonnet: "claude-sonnet-4-6", opus: "claude-opus-4-6-thinking" });
	assert.deepEqual(
		Object.fromEntries(Object.entries(TIERS).map(([name, t]) => [name, `${t.model}/${t.effort}`])),
		{
			light: "gemini-3.8-flash/low",
			standard: "gemini-3.8-flash/medium",
			heavy: "gemini-3.8-flash/high",
			code: "claude-sonnet-4-6/medium",
			expert: "claude-opus-4-6-thinking/high"
		}
	);
});

test("派单首行的档位与模型别名", () => {
	const d = takeDirective([{ type: "text", text: "@gemini 档位=代码 模型=opus 思考=低 标题=修 bug\n正文" }]);
	assert.equal(d.tier, "code");
	assert.equal(d.model, MODELS.opus);
	assert.equal(d.effort, "low");
	assert.equal(d.label, "修 bug");
	assert.equal(d.prompt[0].text, "正文");
	assert.equal(takeDirective([{ type: "text", text: "@gemini 模型=argon\nx" }]).model, null);
});

test("resolveSettings：新任务默认标准档", () => {
	assert.deepEqual(resolveSettings(none, {}), TIERS.standard);
});

test("resolveSettings：档位优先，模型/思考可以覆盖", () => {
	assert.deepEqual(resolveSettings({ tier: "expert", model: null, effort: null }, { model: MODELS.flash }), TIERS.expert);
	assert.deepEqual(resolveSettings({ tier: null, model: MODELS.sonnet, effort: null }, {}), { tier: "custom", model: MODELS.sonnet, effort: "medium" });
});

test("resolveSettings：沿用上一轮请求的模型，而不是回退后实际跑的", () => {
	const stored = { tier: "code", model: MODELS.flash, effort: "high", requestedModel: MODELS.sonnet, requestedEffort: "medium" };
	assert.deepEqual(resolveSettings(none, stored), TIERS.code);
});

test("resolveSettings：换号前的旧模型名按档位重取默认值", () => {
	assert.deepEqual(resolveSettings(none, { tier: "heavy", model: "gemini-4-argon", effort: "high" }), TIERS.heavy);
	assert.deepEqual(resolveSettings(none, { tier: "expert", model: "claude-opus-5-5" }), TIERS.expert);
	assert.deepEqual(resolveSettings(none, { tier: "custom", model: "claude-sonnet-5-5" }), TIERS.standard);
});

test("额度回退链：Claude → Flash 高 → Flash 中 → 到底", () => {
	assert.deepEqual(quotaFallback({ model: MODELS.opus, effort: "high" }), { model: MODELS.flash, effort: "high" });
	assert.deepEqual(quotaFallback({ model: MODELS.sonnet, effort: "medium" }), { model: MODELS.flash, effort: "high" });
	assert.deepEqual(quotaFallback({ model: MODELS.flash, effort: "high" }), { model: MODELS.flash, effort: "medium" });
	assert.equal(quotaFallback({ model: MODELS.flash, effort: "medium" }), null);
	assert.equal(quotaFallback({ model: MODELS.flash, effort: "low" }), null);
});

test("卡住换另一家", () => {
	assert.deepEqual(stallFallback(MODELS.flash, "low"), { model: MODELS.sonnet, effort: "low" });
	assert.deepEqual(stallFallback(null, "medium"), { model: MODELS.sonnet, effort: "medium" });
	assert.deepEqual(stallFallback(MODELS.sonnet, "medium"), { model: MODELS.flash, effort: "high" });
	assert.deepEqual(stallFallback(MODELS.opus, "high"), { model: MODELS.flash, effort: "high" });
});

test("applyWithFallback：Flash 设模型再设强度", async () => {
	const agy = fakeAgy();
	const { applied, notes } = await applyWithFallback(agy.setOption, TIERS.heavy, null);
	assert.deepEqual(applied, { model: MODELS.flash, effort: "high" });
	assert.deepEqual(notes, []);
	assert.deepEqual(agy.calls, ["model=gemini-3.8-flash", "thought_level=high"]);
});

test("applyWithFallback：Claude 不提供 thought_level 就不设强度、不提示", async () => {
	const agy = fakeAgy();
	const { applied, notes } = await applyWithFallback(agy.setOption, TIERS.code, null);
	assert.deepEqual(applied, { model: MODELS.sonnet, effort: null, effortOffered: false });
	assert.deepEqual(notes, []);
	assert.deepEqual(agy.calls, ["model=claude-sonnet-4-6"]);
});

test("applyWithFallback：同一 Claude 模型下一轮不再重设", async () => {
	const agy = fakeAgy();
	const current = { model: MODELS.opus, effort: null, effortOffered: false };
	const { applied } = await applyWithFallback(agy.setOption, TIERS.expert, current);
	assert.equal(applied, current);
	assert.deepEqual(agy.calls, []);
});

test("applyWithFallback：拿不到 configOptions 时照常设强度", async () => {
	const agy = fakeAgy([], { offered: false });
	const { applied } = await applyWithFallback(agy.setOption, TIERS.code, null);
	assert.deepEqual(applied, { model: MODELS.sonnet, effort: "medium" });
	assert.deepEqual(agy.calls, ["model=claude-sonnet-4-6", "thought_level=medium"]);
});

test("applyWithFallback：和当前一致就不再设置", async () => {
	const agy = fakeAgy();
	const current = { model: MODELS.flash, effort: "medium" };
	const { applied } = await applyWithFallback(agy.setOption, TIERS.standard, current);
	assert.equal(applied, current);
	assert.deepEqual(agy.calls, []);
});

test("applyWithFallback：模型设不上就提示并沿回退链换下一个", async () => {
	const agy = fakeAgy(["model=claude-opus-4-6-thinking"]);
	const { applied, notes } = await applyWithFallback(agy.setOption, TIERS.expert, null);
	assert.deepEqual(applied, { model: MODELS.flash, effort: "high" });
	assert.equal(notes.length, 1);
	assert.match(notes[0], /claude-opus-4-6-thinking 失败.*改用 gemini-3\.8-flash（high）/);
	assert.deepEqual(agy.calls, ["model=claude-opus-4-6-thinking", "model=gemini-3.8-flash", "thought_level=high"]);
});

test("applyWithFallback：所有模型都设不上时沿用当前模型并说明", async () => {
	const agy = fakeAgy(["model=claude-sonnet-4-6", "model=gemini-3.8-flash"]);
	const current = { model: MODELS.flash, effort: "low" };
	const { applied, notes } = await applyWithFallback(agy.setOption, TIERS.code, current);
	assert.equal(applied, current);
	assert.equal(notes.length, 2);
	assert.match(notes[1], /没有可退的模型了/);
	assert.deepEqual(agy.calls, ["model=claude-sonnet-4-6", "model=gemini-3.8-flash"]);
});

test("applyWithFallback：一个都没设上且不知道当前模型时记 null", async () => {
	const agy = fakeAgy(["model=gemini-3.8-flash"]);
	const { applied, notes } = await applyWithFallback(agy.setOption, TIERS.standard, null);
	assert.equal(applied, null);
	assert.equal(notes.length, 1);
});

test("applyWithFallback：提供了强度却设不上时保留模型，effort 记 null", async () => {
	const agy = fakeAgy(["thought_level=high"]);
	const { applied, notes } = await applyWithFallback(agy.setOption, TIERS.heavy, null);
	assert.deepEqual(applied, { model: MODELS.flash, effort: null });
	assert.equal(notes.length, 1);
	assert.match(notes[0], /思考强度 high 失败.*按默认强度跑/);
});
