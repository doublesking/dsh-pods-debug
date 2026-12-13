import test from "node:test";
import assert from "node:assert/strict";
import { isBlocked } from "../egress-proxy.mjs";

test("blocks loopback, private, tailnet and cloud metadata IPv4 addresses", () => {
	for (const ip of [
		"0.0.0.0",
		"10.0.0.1",
		"100.64.0.1",
		"100.64.0.6",
		"127.0.0.1",
		"169.254.169.254",
		"172.16.0.1",
		"192.168.1.1",
		"198.18.0.1",
		"224.0.0.1"
	]) {
		assert.equal(isBlocked(ip, 4), true, `expected ${ip} to be blocked`);
	}
	for (const ip of ["1.1.1.1", "8.8.8.8", "142.250.190.46"]) {
		assert.equal(isBlocked(ip, 4), false, `expected ${ip} to be allowed`);
	}
});

test("blocks expanded, zero-padded, IPv4-mapped, NAT64 and 6to4 private IPv6 addresses", () => {
	for (const ip of [
		"::",
		"0:0:0:0:0:0:0:0",
		"::1",
		"0:0:0:0:0:0:0:1",
		"0000:0000:0000:0000:0000:0000:0000:0001",
		"::ffff:127.0.0.1",
		"0:0:0:0:0:ffff:127.0.0.1",
		"::ffff:7f00:1",
		"0:0:0:0:0:ffff:a9fe:a9fe",
		"::ffff:0:127.0.0.1",
		"64:ff9b::127.0.0.1",
		"0064:ff9b::8.8.8.8",
		"64:ff9b:1::1",
		"100::1",
		"2001:db8::1",
		"2002:7f00:0001::1",
		"2002:a9fe:a9fe::1",
		"fc00::1",
		"fd7a:115c:a1e0::1",
		"fe80::1",
		"fe80::1%eth0",
		"ff02::1",
		"not-an-ip"
	]) {
		assert.equal(isBlocked(ip, 6), true, `expected ${ip} to be blocked`);
	}
});

test("allows public IPv6 and public IPv4-mapped IPv6 addresses", () => {
	for (const ip of [
		"2606:4700:4700::1111",
		"2001:4860:4860::8888",
		"::ffff:1.1.1.1",
		"0:0:0:0:0:ffff:0101:0101"
	]) {
		assert.equal(isBlocked(ip, 6), false, `expected ${ip} to be allowed`);
	}
});
