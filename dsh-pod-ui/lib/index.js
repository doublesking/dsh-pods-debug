/**
 * Pod 唯一入口 UI，宿主半侧：读行配置，经一条只读路由把模块目录与外援面板开关交给浏览器半侧（exports["./client"]）。
 */
import os from "node:os";
import { POD_CONFIG_ROUTE, resolvePodConfig } from "./config.js";

export const name = "dsh-pod-ui";
export const inject = [];

export function podConfigResponse(resolved) {
	return new Response(JSON.stringify(resolved), {
		status: 200,
		headers: { "content-type": "application/json;charset=utf-8", "cache-control": "no-store" }
	});
}

export function apply(ctx, config = {}) {
	const resolved = resolvePodConfig(config, os.homedir());
	ctx.inject?.(["connection"], (host) => host.connection?.fetch?.register?.({
		path: POD_CONFIG_ROUTE,
		methods: ["GET"],
		requestBody: "buffered",
		fetch: () => podConfigResponse(resolved)
	}));
}
