// Gemini 沙箱的出站代理（2026-11-11，改进实施文档 W-3 B1）
// sandbox.sh 在沙箱外启动本脚本，监听一个只挂进沙箱的 unix 套接字；沙箱里的 agy 通过 HTTPS_PROXY 走它。
// 规则：只接受 CONNECT，只放行 443 端口；目标域名解析出的地址只要有一个落在本机、内网、tailnet、
// 链路本地、云元数据等网段，就整条拒绝；放行时直接连已解析出的公网地址（不再二次解析，防 DNS 重绑定）。
// 用法：node egress-proxy.mjs <unix 套接字路径>
import net from "node:net";
import dns from "node:dns/promises";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BLOCKED_V4 = [
	["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
	["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]
];
const toInt = (ip) => ip.split(".").reduce((a, b) => (a << 8) + Number(b), 0) >>> 0;
const inV4 = (ip, [base, bits]) => bits === 0 || (toInt(ip) >>> (32 - bits)) === (toInt(base) >>> (32 - bits));

export function parseIPv6(raw) {
	const cleaned = String(raw || "").toLowerCase().split("%")[0];
	if (!cleaned) return null;
	let input = cleaned;
	const lastColon = input.lastIndexOf(":");
	if (lastColon >= 0 && input.slice(lastColon + 1).includes(".")) {
		const v4 = input.slice(lastColon + 1);
		if (net.isIP(v4) !== 4) return null;
		const n = toInt(v4);
		input = `${input.slice(0, lastColon + 1)}${((n >>> 16) & 0xffff).toString(16)}:${(n & 0xffff).toString(16)}`;
	}
	const halves = input.split("::");
	if (halves.length > 2) return null;
	const left = halves[0] ? halves[0].split(":") : [];
	const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
	const missing = 8 - (left.length + right.length);
	if (halves.length === 1 ? missing !== 0 : missing < 0) return null;
	const parts = halves.length === 2 ? [...left, ...Array(missing).fill("0"), ...right] : left;
	if (parts.length !== 8) return null;
	const words = new Uint16Array(8);
	for (let i = 0; i < 8; i++) {
		if (!/^[0-9a-f]{1,4}$/.test(parts[i])) return null;
		words[i] = parseInt(parts[i], 16);
	}
	return words;
}

const wordsToV4 = (hi, lo) => `${(hi >>> 8) & 0xff}.${hi & 0xff}.${(lo >>> 8) & 0xff}.${lo & 0xff}`;

export function isBlocked(address, family) {
	if (family === 4) return net.isIP(address) !== 4 || BLOCKED_V4.some((r) => inV4(address, r));
	const w = parseIPv6(address);
	if (!w) return true;
	const zero0to5 = w[0] === 0 && w[1] === 0 && w[2] === 0 && w[3] === 0 && w[4] === 0 && w[5] === 0;
	if (zero0to5 && w[6] === 0 && (w[7] === 0 || w[7] === 1)) return true;
	// ::ffff:0:0/96 (IPv4-mapped)
	if (w[0] === 0 && w[1] === 0 && w[2] === 0 && w[3] === 0 && w[4] === 0 && w[5] === 0xffff) {
		return isBlocked(wordsToV4(w[6], w[7]), 4);
	}
	// ::ffff:0:0:0/96 (IPv4-translated)
	if (w[0] === 0 && w[1] === 0 && w[2] === 0 && w[3] === 0 && w[4] === 0xffff && w[5] === 0) {
		return isBlocked(wordsToV4(w[6], w[7]), 4);
	}
	// 64:ff9b::/96 and 64:ff9b:1::/48 (NAT64)
	if (w[0] === 0x0064 && w[1] === 0xff9b && (w[2] === 0x0001 || (w[2] === 0 && w[3] === 0 && w[4] === 0 && w[5] === 0))) return true;
	// 100::/64 (discard-only)
	if (w[0] === 0x0100 && w[1] === 0 && w[2] === 0 && w[3] === 0) return true;
	// 2001:db8::/32 (documentation)
	if (w[0] === 0x2001 && w[1] === 0x0db8) return true;
	// 2002::/16 (6to4)
	if (w[0] === 0x2002) return isBlocked(wordsToV4(w[1], w[2]), 4);
	// fc00::/7 (ULA), fe80::/10 (link-local), ff00::/8 (multicast)
	return (w[0] & 0xfe00) === 0xfc00 || (w[0] & 0xffc0) === 0xfe80 || (w[0] & 0xff00) === 0xff00;
}

function reply(sock, code, text) {
	sock.end(`HTTP/1.1 ${code} ${text}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
}

async function handle(client) {
	client.setTimeout(30000, () => client.destroy());
	let head = Buffer.alloc(0);
	const onData = async (chunk) => {
		head = Buffer.concat([head, chunk]);
		const end = head.indexOf("\r\n\r\n");
		if (end < 0) {
			if (head.length > 8192) client.destroy();
			return;
		}
		client.off("data", onData);
		client.pause();
		const rest = head.subarray(end + 4);
		const line = head.subarray(0, head.indexOf("\r\n")).toString("latin1");
		const m = /^CONNECT \[?([A-Za-z0-9.\-:]+?)\]?:(\d+) HTTP\/1\.[01]$/.exec(line);
		if (!m) return reply(client, 405, "Only CONNECT");
		const [, host, port] = m;
		if (port !== "443") return reply(client, 403, "Port Not Allowed");
		let addrs;
		try {
			addrs = net.isIP(host) ? [{ address: host, family: net.isIP(host) }] : await dns.lookup(host, { all: true });
		} catch {
			return reply(client, 502, "DNS Failed");
		}
		if (addrs.length === 0 || addrs.some((a) => isBlocked(a.address, a.family))) return reply(client, 403, "Destination Not Allowed");
		const upstream = net.connect({ host: addrs[0].address, port: 443, family: addrs[0].family });
		upstream.setTimeout(0);
		upstream.once("connect", () => {
			client.setTimeout(0);
			client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
			if (rest.length) upstream.write(rest);
			client.pipe(upstream);
			upstream.pipe(client);
			client.resume();
		});
		upstream.on("error", () => (client.writable ? reply(client, 502, "Upstream Failed") : client.destroy()));
		client.on("error", () => upstream.destroy());
		client.on("close", () => upstream.destroy());
		upstream.on("close", () => client.destroy());
	};
	client.on("data", onData);
	client.on("error", () => {});
}

const isEntrypoint = (() => {
	if (!process.argv[1]) return false;
	try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); }
	catch { return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url); }
})();

if (isEntrypoint) {
	const SOCK = process.argv[2];
	if (!SOCK) {
		console.error("egress-proxy: 缺少套接字路径");
		process.exit(2);
	}
	try { fs.unlinkSync(SOCK); } catch {}
	const server = net.createServer(handle);
	server.listen(SOCK, () => fs.chmodSync(SOCK, 0o600));
	for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, () => { server.close(); try { fs.unlinkSync(SOCK); } catch {} process.exit(0); });
}
