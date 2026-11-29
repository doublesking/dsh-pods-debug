// Gemini 沙箱的出站代理（2026-11-11，改进实施文档 W-3 B1）
// sandbox.sh 在沙箱外启动本脚本，监听一个只挂进沙箱的 unix 套接字；沙箱里的 agy 通过 HTTPS_PROXY 走它。
// 规则：只接受 CONNECT，只放行 443 端口；目标域名解析出的地址只要有一个落在本机、内网、tailnet、
// 链路本地、云元数据等网段，就整条拒绝；放行时直接连已解析出的公网地址（不再二次解析，防 DNS 重绑定）。
// 用法：node egress-proxy.mjs <unix 套接字路径>
import net from "node:net";
import dns from "node:dns/promises";
import fs from "node:fs";

const SOCK = process.argv[2];
if (!SOCK) {
	console.error("egress-proxy: 缺少套接字路径");
	process.exit(2);
}

const BLOCKED_V4 = [
	["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
	["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]
];
const toInt = (ip) => ip.split(".").reduce((a, b) => (a << 8) + Number(b), 0) >>> 0;
const inV4 = (ip, [base, bits]) => bits === 0 || (toInt(ip) >>> (32 - bits)) === (toInt(base) >>> (32 - bits));

function isBlocked(address, family) {
	if (family === 4) return BLOCKED_V4.some((r) => inV4(address, r));
	const a = address.toLowerCase();
	if (a === "::" || a === "::1") return true;
	if (a.startsWith("::ffff:")) return isBlocked(a.slice(7), 4);
	return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(a) || a.startsWith("64:ff9b:") || a.startsWith("2001:db8");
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

try { fs.unlinkSync(SOCK); } catch {}
const server = net.createServer(handle);
server.listen(SOCK, () => fs.chmodSync(SOCK, 0o600));
for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, () => { server.close(); try { fs.unlinkSync(SOCK); } catch {} process.exit(0); });
