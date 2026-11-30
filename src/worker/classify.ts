/*
 * Telling test and owner exports apart from real ones (see isTestExport in exports.ts):
 *  - The User-Agent rule (non-browser and headless UAs are tests).
 *  - IP parsing and matching for the internal_ips table (exact IPv4 / IPv6, or an IPv6 /64 prefix),
 *    with the list cached per isolate for INTERNAL_IPS_TTL_MS.
 *  - The owner-device cookie: xps_owner=<deviceId>.<HMAC(deviceId) keyed with ADMIN_TOKEN>.
 * Pure helpers are exported for the unit checks in scripts/classify-test.mjs.
 */

/* ------------------------------------------------------------ User-Agent */

/** Every browser's User-Agent starts with "Mozilla/"; node, curl, python-requests and an empty UA don't. Headless Chrome counts as a test too. */
export function isTestUserAgent(ua: string | null | undefined): boolean {
  const s = (ua ?? "").trim();
  return !s.startsWith("Mozilla/") || /HeadlessChrome/.test(s);
}

/* ------------------------------------------------------------------- IPs */

export interface ParsedIp {
  v: 4 | 6;
  bytes: Uint8Array; // 4 or 16 bytes
}

function parseIpv4(s: string): Uint8Array | null {
  const m = s.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const out = new Uint8Array(4);
  for (let i = 0; i < 4; i++) {
    const n = Number(m[i + 1]);
    if (n > 255) return null;
    out[i] = n;
  }
  return out;
}

function parseIpv6(s: string): Uint8Array | null {
  if (!/^[0-9a-fA-F:.]+$/.test(s)) return null;
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const groups = (part: string): number[] | null => {
    if (part === "") return [];
    const out: number[] = [];
    const items = part.split(":");
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (i === items.length - 1 && it.includes(".")) {
        const v4 = parseIpv4(it);
        if (!v4) return null;
        out.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
      } else {
        if (!/^[0-9a-fA-F]{1,4}$/.test(it)) return null;
        out.push(parseInt(it, 16));
      }
    }
    return out;
  };
  const head = groups(halves[0]);
  const tail = halves.length === 2 ? groups(halves[1]) : [];
  if (!head || !tail) return null;
  // An embedded IPv4 may only end the address.
  if (halves.length === 2 && halves[0].includes(".")) return null;
  let all: number[];
  if (halves.length === 2) {
    const fill = 8 - head.length - tail.length;
    if (fill < 1) return null;
    all = [...head, ...new Array<number>(fill).fill(0), ...tail];
  } else {
    if (head.length !== 8) return null;
    all = head;
  }
  const out = new Uint8Array(16);
  all.forEach((g, i) => {
    out[i * 2] = g >> 8;
    out[i * 2 + 1] = g & 0xff;
  });
  return out;
}

/** Parses an IPv4 or IPv6 address (brackets and a zone id are ignored; IPv4-mapped IPv6 becomes IPv4). */
export function parseIp(raw: string | null | undefined): ParsedIp | null {
  if (!raw) return null;
  const s = raw.trim().replace(/^\[(.*)\]$/, "$1").replace(/%.*$/, "");
  if (!s) return null;
  const v4 = parseIpv4(s);
  if (v4) return { v: 4, bytes: v4 };
  const v6 = parseIpv6(s);
  if (!v6) return null;
  // ::ffff:a.b.c.d is an IPv4 client.
  if (v6.slice(0, 10).every((b) => b === 0) && v6[10] === 0xff && v6[11] === 0xff) return { v: 4, bytes: v6.slice(12) };
  return { v: 6, bytes: v6 };
}

/** Canonical text: dotted IPv4, or RFC 5952 IPv6 (lowercase, longest zero run compressed). */
export function formatIp(ip: ParsedIp): string {
  if (ip.v === 4) return Array.from(ip.bytes).join(".");
  const g: number[] = [];
  for (let i = 0; i < 16; i += 2) g.push((ip.bytes[i] << 8) | ip.bytes[i + 1]);
  let best = -1, bestLen = 0;
  for (let i = 0; i < 8; ) {
    if (g[i] !== 0) { i++; continue; }
    let j = i;
    while (j < 8 && g[j] === 0) j++;
    if (j - i > bestLen && j - i >= 2) { best = i; bestLen = j - i; }
    i = j;
  }
  const hex = (a: number[]) => a.map((x) => x.toString(16)).join(":");
  if (best < 0) return hex(g);
  return `${hex(g.slice(0, best))}::${hex(g.slice(best + bestLen))}`;
}

export interface IpRule {
  /** Canonical key as stored in internal_ips.ip: "1.2.3.4", "2600:…::1" or "2600:4040:a33a:a300::/64". */
  key: string;
  v: 4 | 6;
  bytes: Uint8Array;
  /** Leading bits that must match: 32 / 128 for an exact address, 64 for a /64. */
  bits: number;
}

/** Validates and normalizes an internal_ips entry: an exact IP, or an IPv6 /64 prefix. */
export function parseIpRule(raw: string): IpRule | { error: string } {
  const s = String(raw ?? "").trim();
  const slash = s.indexOf("/");
  if (slash < 0) {
    const ip = parseIp(s);
    if (!ip) return { error: "Not a valid IPv4 or IPv6 address" };
    return { key: formatIp(ip), v: ip.v, bytes: ip.bytes, bits: ip.v === 4 ? 32 : 128 };
  }
  const ip = parseIp(s.slice(0, slash));
  const len = s.slice(slash + 1);
  if (!ip || ip.v !== 6 || len !== "64") return { error: "Only IPv6 /64 prefixes are supported (e.g. 2600:4040:a33a:a300::/64)" };
  const net = new Uint8Array(16);
  net.set(ip.bytes.slice(0, 8));
  return { key: `${formatIp({ v: 6, bytes: net })}/64`, v: 6, bytes: net, bits: 64 };
}

export function ipMatches(rule: IpRule, ip: ParsedIp): boolean {
  if (rule.v !== ip.v) return false;
  const full = rule.bits >> 3;
  for (let i = 0; i < full; i++) if (rule.bytes[i] !== ip.bytes[i]) return false;
  const rest = rule.bits & 7;
  if (rest) {
    const mask = (0xff << (8 - rest)) & 0xff;
    if ((rule.bytes[full] & mask) !== (ip.bytes[full] & mask)) return false;
  }
  return true;
}

/** The first rule matching `ip`, or null. */
export function matchIp(rules: IpRule[], ip: string | null | undefined): IpRule | null {
  const p = parseIp(ip);
  if (!p) return null;
  return rules.find((r) => ipMatches(r, p)) ?? null;
}

/** The /64 rule key covering an IPv6 address, or null for IPv4 / invalid input. */
export function prefix64(ip: string | null | undefined): string | null {
  const p = parseIp(ip);
  if (!p || p.v !== 6) return null;
  const r = parseIpRule(`${formatIp(p)}/64`);
  return "key" in r ? r.key : null;
}

/* ------------------------------------------------ internal_ips (cached) */

export const INTERNAL_IPS_TTL_MS = 60_000;
let cache: { at: number; rules: IpRule[] } | null = null;

export function invalidateInternalIps(): void {
  cache = null;
}

/** The internal_ips rules, read from D1 at most once a minute per isolate (`fresh` skips the cache). */
export async function internalIpRules(env: Env, fresh = false): Promise<IpRule[]> {
  const now = Date.now();
  if (!fresh && cache && now - cache.at < INTERNAL_IPS_TTL_MS) return cache.rules;
  try {
    const { results } = await env.DB.prepare("SELECT ip FROM internal_ips").all<{ ip: string }>();
    const rules = results.map((r) => parseIpRule(r.ip)).filter((r): r is IpRule => "key" in r);
    cache = { at: now, rules };
    return rules;
  } catch (e) {
    // Table missing (migration 0003 not applied yet) or D1 hiccup: classify without it.
    console.error(JSON.stringify({ msg: "internal_ips read failed", error: e instanceof Error ? e.message : String(e) }));
    return cache?.rules ?? [];
  }
}

/* --------------------------------------------------------- owner device */

export const OWNER_COOKIE = "xps_owner";
/** Browsers cap cookie lifetimes at 400 days. */
export const OWNER_COOKIE_MAX_AGE = 400 * 86_400;

function b64url(buf: ArrayBuffer | Uint8Array): string {
  let bin = "";
  for (const b of buf instanceof Uint8Array ? buf : new Uint8Array(buf)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export const newDeviceId = (): string => b64url(crypto.getRandomValues(new Uint8Array(16)));

/** HMAC-SHA256 of the device id keyed with the admin token (domain-separated from export stamps). */
export async function ownerMac(deviceId: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`xps-owner-device:${deviceId}`)));
}

export async function ownerCookieValue(deviceId: string, secret: string): Promise<string> {
  return `${deviceId}.${await ownerMac(deviceId, secret)}`;
}

export function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

/** The device id of a valid xps_owner cookie, or null (no cookie, forged, or ADMIN_TOKEN not set / rotated). */
export async function verifyOwnerCookie(value: string | null, secret: string | undefined): Promise<string | null> {
  if (!value || !secret) return null;
  const m = value.match(/^([A-Za-z0-9_-]{16,64})\.([A-Za-z0-9_-]{43})$/);
  if (!m) return null;
  const enc = new TextEncoder();
  const expected = await ownerMac(m[1], secret);
  const [a, b] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(m[2])), crypto.subtle.digest("SHA-256", enc.encode(expected))]);
  return crypto.subtle.timingSafeEqual(a, b) ? m[1] : null;
}

export const ownerDevice = (request: Request, env: Env): Promise<string | null> => verifyOwnerCookie(readCookie(request, OWNER_COOKIE), env.ADMIN_TOKEN);

export function ownerSetCookie(value: string): string {
  return `${OWNER_COOKIE}=${value}; Path=/; Max-Age=${OWNER_COOKIE_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`;
}
export const ownerClearCookie = (): string => `${OWNER_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
