/**
 * Pod 唯一入口 UI，宿主半侧：读行配置，经只读路由把模块目录与外援面板开关交给浏览器半侧（exports["./client"]），
 * 并替浏览器建出还不存在的工作目录和模块目录（dsh 只能在已存在的目录上登记工作区）。
 */
import { mkdir } from "node:fs/promises";
import os from "node:os";
import { POD_CONFIG_ROUTE, POD_ENSURE_DIR_ROUTE, ensurableDirs, resolvePodConfig } from "./config.js";

export const name = "dsh-pod-ui";
export const inject = [];

const json = (status, body) => new Response(JSON.stringify(body), {
	status,
	headers: { "content-type": "application/json;charset=utf-8", "cache-control": "no-store" }
});

export function podConfigResponse(resolved) {
	return json(200, resolved);
}

/** 只建配置里出现过的目录（工作目录、各模块目录），其余一律拒绝。 */
export async function ensureDirResponse(request, resolved, make = mkdir) {
	let dir = null;
	try {
		dir = (await request.json())?.dir;
	} catch {
		// 不是 JSON：按缺参数处理
	}
	const target = typeof dir === "string" && dir.length > 1 ? dir.replace(/\/+$/, "") : null;
	if (target === null || !ensurableDirs(resolved).includes(target)) return json(400, { ok: false, error: "dir not allowed" });
	try {
		await make(target, { recursive: true, mode: 0o750 });
	} catch (error) {
		return json(500, { ok: false, error: String(error?.code ?? error?.message ?? error) });
	}
	return json(200, { ok: true, dir: target });
}

export function apply(ctx, config = {}, make = mkdir) {
	const resolved = resolvePodConfig(config, os.homedir());
	for (const dir of ensurableDirs(resolved)) Promise.resolve().then(() => make(dir, { recursive: true, mode: 0o750 })).catch(() => {});
	ctx.inject?.(["connection"], (host) => {
		const register = host.connection?.fetch?.register;
		if (typeof register !== "function") return;
		register.call(host.connection.fetch, {
			path: POD_CONFIG_ROUTE,
			methods: ["GET"],
			requestBody: "buffered",
			fetch: () => podConfigResponse(resolved)
		});
		register.call(host.connection.fetch, {
			path: POD_ENSURE_DIR_ROUTE,
			methods: ["POST"],
			requestBody: "buffered",
			fetch: (request) => ensureDirResponse(request, resolved, make)
		});
	});
}
