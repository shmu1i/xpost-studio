// Unit checks for src/worker/classify.ts (IP rules, /64 matching, owner cookie) and the User-Agent
// rule of isTestExport. No server needed: node scripts/classify-test.mjs (Node 23.6+ runs the .ts directly).
import { timingSafeEqual } from "node:crypto";
import {
  formatIp,
  isTestUserAgent,
  matchIp,
  ownerCookieValue,
  parseIp,
  parseIpRule,
  prefix64,
  readCookie,
  verifyOwnerCookie,
} from "../src/worker/classify.ts";

// Workers-only API used by verifyOwnerCookie.
crypto.subtle.timingSafeEqual ??= (a, b) => a.byteLength === b.byteLength && timingSafeEqual(new Uint8Array(a), new Uint8Array(b));

let failed = 0;
function check(name, ok, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail !== "" ? ` :: ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
}
const key = (s) => { const r = parseIpRule(s); return "key" in r ? r.key : `ERROR: ${r.error}`; };
const rules = (...s) => s.map((x) => parseIpRule(x)).filter((r) => "key" in r);

// Parsing and canonical form
check("IPv4 canonical", key("203.0.113.7") === "203.0.113.7");
check("IPv4 with spaces", key(" 203.0.113.7 ") === "203.0.113.7");
check("IPv4 out of range rejected", key("256.1.1.1").startsWith("ERROR"));
check("IPv6 compressed lowercase", key("2600:4040:A33A:A300:0000:0000:0000:0001") === "2600:4040:a33a:a300::1", key("2600:4040:A33A:A300:0000:0000:0000:0001"));
check("IPv6 longest zero run compressed", formatIp(parseIp("2001:db8:0:0:1:0:0:0")) === "2001:db8:0:0:1::", formatIp(parseIp("2001:db8:0:0:1:0:0:0")));
check("IPv6 single zero group not compressed", formatIp(parseIp("2001:db8:0:1:1:1:1:1")) === "2001:db8:0:1:1:1:1:1");
check("IPv6 brackets and zone id ignored", formatIp(parseIp("[fe80::1%eth0]")) === "fe80::1");
check("IPv4-mapped IPv6 is IPv4", key("::ffff:198.51.100.9") === "198.51.100.9");
check("bad IPv6 rejected", ["1:2:3:4:5:6:7:8:9", "1::2::3", "12345::", "g::1", "1:2:3"].every((s) => key(s).startsWith("ERROR")));
check("/64 normalized to its network", key("2600:4040:a33a:a300:1234:5678:9abc:def0/64") === "2600:4040:a33a:a300::/64", key("2600:4040:a33a:a300:1234:5678:9abc:def0/64"));
check("/64 key from the docs round-trips", key("2600:4040:a33a:a300::/64") === "2600:4040:a33a:a300::/64");
check("other prefix lengths rejected", key("2600:4040::/48").startsWith("ERROR") && key("10.0.0.0/24").startsWith("ERROR"));
check("IPv4 /64 rejected", key("10.0.0.1/64").startsWith("ERROR"));

// Matching
const r = rules("203.0.113.7", "2600:4040:a33a:a300::/64", "2001:db8::42");
check("exact IPv4 matches", matchIp(r, "203.0.113.7")?.key === "203.0.113.7");
check("other IPv4 does not match", matchIp(r, "203.0.113.8") === null);
check("IPv4-mapped form matches the IPv4 rule", matchIp(r, "::ffff:203.0.113.7")?.key === "203.0.113.7");
check("address inside the /64 matches", matchIp(r, "2600:4040:a33a:a300:dead:beef:1:2")?.key === "2600:4040:a33a:a300::/64");
check("uncompressed / uppercase form inside the /64 matches", matchIp(r, "2600:4040:A33A:A300:0:0:0:1")?.key === "2600:4040:a33a:a300::/64");
check("neighbouring /64 does not match", matchIp(r, "2600:4040:a33a:a301::1") === null);
check("exact IPv6 matches in another textual form", matchIp(r, "2001:0db8:0000:0000:0000:0000:0000:0042")?.key === "2001:db8::42");
check("exact IPv6 does not cover its /64", matchIp(r, "2001:db8::43") === null);
check("null / garbage IP matches nothing", matchIp(r, null) === null && matchIp(r, "unknown") === null);
check("prefix64 of an IPv6 address", prefix64("2600:4040:a33a:a300:1:2:3:4") === "2600:4040:a33a:a300::/64");
check("prefix64 of IPv4 is null", prefix64("203.0.113.7") === null);

// User-Agent rule
const browser = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
check("node / curl / python / empty UAs are tests", ["node", "curl/8.5.0", "python-requests/2.32", "", null, "  ", "Go-http-client/2.0"].every(isTestUserAgent));
check("browser UA is not a test", !isTestUserAgent(browser) && !isTestUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"));
check("headless Chrome is a test", isTestUserAgent(browser.replace("Chrome/", "HeadlessChrome/")));

// Owner cookie
const secret = "test-secret-for-unit-checks";
const value = await ownerCookieValue("AbCdEfGhIjKlMnOpQrStUv", secret);
check("cookie value is <deviceId>.<43-char mac>", /^AbCdEfGhIjKlMnOpQrStUv\.[A-Za-z0-9_-]{43}$/.test(value), value.replace(/\..*/, ".…"));
check("valid cookie verifies", (await verifyOwnerCookie(value, secret)) === "AbCdEfGhIjKlMnOpQrStUv");
check("wrong secret fails", (await verifyOwnerCookie(value, secret + "x")) === null);
check("tampered device id fails", (await verifyOwnerCookie(value.replace(/^A/, "B"), secret)) === null);
check("tampered mac fails", (await verifyOwnerCookie(value.slice(0, -1) + (value.endsWith("A") ? "B" : "A"), secret)) === null);
check("no secret fails", (await verifyOwnerCookie(value, undefined)) === null);
check("garbage fails", (await verifyOwnerCookie("nope", secret)) === null && (await verifyOwnerCookie("", secret)) === null);
const req = new Request("https://x.test/", { headers: { Cookie: `a=1; xps_owner=${value}; b=2` } });
check("cookie is read from the Cookie header", readCookie(req, "xps_owner") === value);

console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
