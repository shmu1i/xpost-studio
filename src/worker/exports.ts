import type { ExportListResponse, ExportRecord, ExportRequest, ExportResponse, ExportStatsResponse, InternalIp } from "../shared/types";
import {
  internalIpRules,
  invalidateInternalIps,
  isTestUserAgent,
  matchIp,
  newDeviceId,
  ownerClearCookie,
  ownerCookieValue,
  ownerDevice,
  ownerSetCookie,
  parseIp,
  parseIpRule,
  prefix64,
  type IpRule,
} from "./classify";

/*
 * Export fingerprint log (D1 table `exports`, see migrations/).
 * POST /api/exports records who exported what and returns a stamp the client embeds in the image.
 * GET /api/admin/exports and /api/admin/stats read it back (bearer ADMIN_TOKEN).
 * Test exports (is_test = 1) are left out of both unless `includeTests=1` (see isTestExport), and the
 * owner's own exports (is_owner = 1, from a browser with the xps_owner cookie) unless `includeOwner=1`.
 * /api/admin/internal-ips manages the IPs whose exports are tests; /api/admin/owner-device sets the cookie.
 */

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_PER_WINDOW = 30;
const RATE_MAX_PER_DAY = 1000;
const MAX_BODY_BYTES = 4096;
const ID_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

type JsonHeaders = Record<string, string>;

function json(body: unknown, status: number, headers: JsonHeaders = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}
const fail = (error: string, status: number, headers: JsonHeaders = {}) => json({ ok: false, error, status }, status, headers);

/** 12 chars from a 64-symbol alphabet = 72 random bits, URL-safe. */
export function newExportId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  let s = "";
  for (const b of bytes) s += ID_ALPHABET[b & 63];
  return s;
}

function b64url(buf: ArrayBuffer): string {
  let bin = "";
  for (const b of new Uint8Array(buf)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Stamp = "XS1-<exportId>-<6-char HMAC>". The HMAC (keyed with STAMP_SECRET, or ADMIN_TOKEN when
 * that is not set) lets the owner tell a genuine stamp from a made-up one. 23 ASCII chars.
 */
export async function makeStamp(exportId: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(exportId));
  return `XS1-${exportId}-${b64url(mac).slice(0, 6)}`;
}

const stampSecret = (env: Env): string => (env as Env & { STAMP_SECRET?: string }).STAMP_SECRET || env.ADMIN_TOKEN || "xpost-studio-unkeyed";

/* --------------------------------------------------------- validation */

const cleanStr = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  // strip control characters; keep it short
  const s = v.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return s ? s.slice(0, max) : null;
};
const cleanNum = (v: unknown, min: number, max: number): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};

function parseViewport(v: unknown): { width: number; height: number } | null {
  if (typeof v === "string") {
    const m = v.match(/^\s*(\d{1,5})\s*[x×,]\s*(\d{1,5})\s*$/);
    return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
  }
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    const w = cleanNum(o.width ?? o.w, 1, 100_000);
    const h = cleanNum(o.height ?? o.h, 1, 100_000);
    return w != null && h != null ? { width: Math.round(w), height: Math.round(h) } : null;
  }
  return null;
}

function validate(body: unknown): { ok: true; value: ExportRequest } | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Body must be a JSON object" };
  const b = body as Record<string, unknown>;
  let postId: string | null = null;
  if (b.postId != null && b.postId !== "") {
    const s = String(b.postId);
    if (!/^\d{1,25}$/.test(s)) return { ok: false, error: "postId must be a numeric post id or null" };
    postId = s;
  }
  const format = cleanStr(b.format, 16)?.toLowerCase() ?? null;
  if (!format || !/^[a-z0-9+-]{1,16}$/.test(format)) return { ok: false, error: "format is required (e.g. png, jpeg, webp, zip)" };
  const scale = cleanNum(b.scale, 0.05, 20);
  if (scale == null) return { ok: false, error: "scale must be a number between 0.05 and 20" };
  const width = cleanNum(b.width, 1, 100_000);
  const height = cleanNum(b.height, 1, 100_000);
  if (width == null || height == null) return { ok: false, error: "width and height must be positive numbers" };
  const c = b.client && typeof b.client === "object" ? (b.client as Record<string, unknown>) : {};
  return {
    ok: true,
    value: {
      postId,
      format,
      scale,
      width: Math.round(width),
      height: Math.round(height),
      theme: cleanStr(b.theme, 64),
      client: { lang: cleanStr(c.lang, 35), tz: cleanStr(c.tz, 64), viewport: parseViewport(c.viewport) },
    },
  };
}

/* -------------------------------------------------------- POST /exports */

export async function handleCreateExport(request: Request, env: Env, cors: JsonHeaders): Promise<Response> {
  // Compare the MIME essence: "text/plain; x=application/json" (a CORS-safelisted type) must not pass.
  const mime = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (mime !== "application/json") return fail("Content-Type must be application/json", 415, cors);
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return fail("Body too large", 413, cors);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return fail("Invalid JSON", 400, cors);
  }
  const v = validate(body);
  if (!v.ok) return fail(v.error, 400, cors);

  const now = Date.now();
  const ip = request.headers.get("CF-Connecting-IP") ?? null;
  const [{ isTest, trusted }, owner] = await Promise.all([isTestExport(request, env, ip), ownerDevice(request, env)]);
  // Rate limit per IP, counted from the log itself (indexed on ip, created_at). Only test runs that
  // prove themselves with the admin token are exempt; a headless browser alone is not.
  if (ip && !trusted) {
    const row = await env.DB.prepare(
      "SELECT SUM(CASE WHEN created_at > ?2 THEN 1 ELSE 0 END) AS minute, COUNT(*) AS day FROM exports WHERE ip = ?1 AND created_at > ?3",
    )
      .bind(ip, now - RATE_WINDOW_MS, now - 86_400_000)
      .first<{ minute: number | null; day: number }>();
    if ((row?.minute ?? 0) >= RATE_MAX_PER_WINDOW || (row?.day ?? 0) >= RATE_MAX_PER_DAY) {
      return fail("Too many exports from this address. Try again in a minute.", 429, { ...cors, "Retry-After": "60" });
    }
  }

  const cf = (request.cf ?? {}) as Record<string, unknown>;
  const cfStr = (k: string) => (typeof cf[k] === "string" ? (cf[k] as string) : null);
  const exportId = newExportId();
  const stamp = await makeStamp(exportId, stampSecret(env));
  const e = v.value;
  await env.DB.prepare(
    `INSERT INTO exports (id, stamp, created_at, ip, country, region, city, asn, as_org, user_agent, referer, origin,
       post_id, format, scale, width, height, theme, client_lang, client_tz, viewport_w, viewport_h, is_test, is_owner)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24)`,
  )
    .bind(
      exportId,
      stamp,
      now,
      ip,
      cfStr("country"),
      cfStr("region"),
      cfStr("city"),
      typeof cf.asn === "number" ? cf.asn : null,
      cfStr("asOrganization"),
      request.headers.get("User-Agent")?.slice(0, 512) ?? null,
      request.headers.get("Referer")?.slice(0, 1024) ?? null,
      request.headers.get("Origin")?.slice(0, 256) ?? null,
      e.postId,
      e.format,
      e.scale,
      e.width,
      e.height,
      e.theme,
      e.client?.lang ?? null,
      e.client?.tz ?? null,
      e.client?.viewport?.width ?? null,
      e.client?.viewport?.height ?? null,
      isTest ? 1 : 0,
      owner ? 1 : 0,
    )
    .run();
  const out: ExportResponse = { ok: true, exportId, stamp };
  return json(out, 201, cors);
}

/**
 * Test exports still get a real id and stamp (watermark tests decode them), but don't count in the
 * admin stats. A request is a test when
 *  - it sends `X-XPS-Test: 1` together with the admin bearer token (`trusted`: also skips the rate limit),
 *  - its User-Agent is not a browser's: every browser's starts with "Mozilla/" (node, curl,
 *    python-requests and an empty UA do not), or it is a headless Chrome (Playwright/Puppeteer),
 *  - or it comes from an internal IP / IPv6 /64 (internal_ips, cached per isolate for a minute).
 * Nobody else can hide their exports: all of these are either admin-controlled or non-browser traffic.
 */
async function isTestExport(request: Request, env: Env, ip: string | null): Promise<{ isTest: boolean; trusted: boolean }> {
  const trusted = request.headers.get("X-XPS-Test")?.trim() === "1" && (await authorized(request, env));
  if (trusted || isTestUserAgent(request.headers.get("User-Agent"))) return { isTest: true, trusted };
  return { isTest: !!matchIp(await internalIpRules(env), ip), trusted };
}

/* -------------------------------------------------------------- admin */

/** True when the request carries the admin bearer token. */
export async function authorized(request: Request, env: Env): Promise<boolean> {
  const token = env.ADMIN_TOKEN;
  if (!token) return false;
  const m = (request.headers.get("Authorization") ?? "").match(/^Bearer\s+(.+)$/i);
  if (!m) return false;
  const enc = new TextEncoder();
  // Compare digests so the comparison is constant-time regardless of length.
  const [a, b] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(m[1].trim())), crypto.subtle.digest("SHA-256", enc.encode(token))]);
  return crypto.subtle.timingSafeEqual(a, b);
}

interface ExportRow {
  id: string;
  stamp: string;
  created_at: number;
  ip: string | null;
  country: string | null;
  region: string | null;
  city: string | null;
  asn: number | null;
  as_org: string | null;
  user_agent: string | null;
  referer: string | null;
  origin: string | null;
  post_id: string | null;
  format: string;
  scale: number;
  width: number;
  height: number;
  theme: string | null;
  client_lang: string | null;
  client_tz: string | null;
  viewport_w: number | null;
  viewport_h: number | null;
  is_test: number;
  is_owner: number;
}

const toRecord = (r: ExportRow): ExportRecord => ({
  exportId: r.id,
  stamp: r.stamp,
  createdAt: r.created_at,
  ip: r.ip,
  country: r.country,
  region: r.region,
  city: r.city,
  asn: r.asn,
  asOrganization: r.as_org,
  userAgent: r.user_agent,
  referer: r.referer,
  origin: r.origin,
  postId: r.post_id,
  format: r.format,
  scale: r.scale,
  width: r.width,
  height: r.height,
  theme: r.theme,
  clientLang: r.client_lang,
  clientTz: r.client_tz,
  viewportWidth: r.viewport_w,
  viewportHeight: r.viewport_h,
  isTest: r.is_test === 1,
  isOwner: r.is_owner === 1,
});

const encodeCursor = (createdAt: number, id: string) => btoa(`${createdAt}:${id}`).replace(/=+$/, "");
function decodeCursor(c: string): { createdAt: number; id: string } | null {
  try {
    const [t, id] = atob(c).split(":");
    const createdAt = Number(t);
    return Number.isFinite(createdAt) && id ? { createdAt, id } : null;
  } catch {
    return null;
  }
}

export async function handleAdmin(request: Request, env: Env, pathname: string, cors: JsonHeaders): Promise<Response> {
  if (!env.ADMIN_TOKEN) return fail("Admin API is not configured", 503, cors);
  if (!(await authorized(request, env))) return fail("Unauthorized", 401, { ...cors, "WWW-Authenticate": 'Bearer realm="xpost-studio-admin"' });
  const url = new URL(request.url);
  const includeTests = url.searchParams.get("includeTests") === "1";
  const includeOwner = url.searchParams.get("includeOwner") === "1";
  const method = request.method;
  const only = (...allowed: string[]) => (allowed.includes(method) ? null : fail("Method not allowed", 405, { ...cors, Allow: [...allowed, "OPTIONS"].join(", ") }));

  if (pathname === "/api/admin/internal-ips" || pathname.startsWith("/api/admin/internal-ips/")) return handleInternalIps(request, env, pathname, cors);
  if (pathname === "/api/admin/owner-device") return handleOwnerDevice(request, env, cors);
  if (pathname === "/api/admin/whoami-ip") {
    const bad = only("GET");
    if (bad) return bad;
    const ip = request.headers.get("CF-Connecting-IP");
    const p = parseIp(ip);
    const rule = matchIp(await internalIpRules(env, true), ip);
    return json(
      { ok: true, ip, family: p ? (p.v === 4 ? "ipv4" : "ipv6") : null, prefix64: prefix64(ip), internal: rule?.key ?? null, ownerDevice: !!(await ownerDevice(request, env)) },
      200,
      cors,
    );
  }
  {
    const bad = only("GET");
    if (bad) return bad;
  }

  if (pathname === "/api/admin/exports") {
    const limit = Math.min(200, Math.max(1, Math.floor(Number(url.searchParams.get("limit") ?? 50)) || 50));
    const where: string[] = [];
    const binds: unknown[] = [];
    const cursorParam = url.searchParams.get("cursor");
    if (cursorParam) {
      const c = decodeCursor(cursorParam);
      if (!c) return fail("Invalid cursor", 400, cors);
      where.push("(created_at < ? OR (created_at = ? AND id < ?))");
      binds.push(c.createdAt, c.createdAt, c.id);
    }
    // Optional filters: look up a stamp found in an image, or everything for one post / ip.
    const stamp = url.searchParams.get("stamp");
    const exportId = url.searchParams.get("exportId") ?? (stamp?.match(/^XS1-([A-Za-z0-9_-]{12})-/)?.[1] ?? null);
    if (exportId) {
      where.push("id = ?");
      binds.push(exportId);
    }
    // A lookup of one stamp / export id always finds it (test images must verify too).
    if (!includeTests && !exportId) where.push("is_test = 0");
    if (!includeOwner && !exportId) where.push("is_owner = 0");
    for (const [param, col] of [
      ["postId", "post_id"],
      ["ip", "ip"],
      ["country", "country"],
    ] as const) {
      const v = url.searchParams.get(param);
      if (v) {
        where.push(`${col} = ?`);
        binds.push(v);
      }
    }
    const sql = `SELECT * FROM exports ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY created_at DESC, id DESC LIMIT ?`;
    const { results } = await env.DB.prepare(sql)
      .bind(...binds, limit + 1)
      .all<ExportRow>();
    const rows = results.slice(0, limit);
    const last = rows[rows.length - 1];
    const out: ExportListResponse & { stampValid?: boolean } = {
      ok: true,
      items: rows.map(toRecord),
      nextCursor: results.length > limit && last ? encodeCursor(last.created_at, last.id) : null,
    };
    if (stamp) out.stampValid = !!rows[0] && rows[0].stamp === stamp && (await makeStamp(rows[0].id, stampSecret(env))) === stamp;
    return json(out, 200, cors);
  }

  if (pathname === "/api/admin/stats") {
    const days = Math.min(366, Math.max(1, Math.floor(Number(url.searchParams.get("days") ?? 30)) || 30));
    const since = Date.now() - days * 86_400_000;
    const top = Math.min(100, Math.max(1, Math.floor(Number(url.searchParams.get("top") ?? 20)) || 20));
    const real = (includeTests ? "" : " AND is_test = 0") + (includeOwner ? "" : " AND is_owner = 0"); // constants, never user input
    const [total, inRange, perDay, posts, countries, formats] = await env.DB.batch([
      env.DB.prepare(`SELECT COUNT(*) AS n FROM exports WHERE 1 = 1${real}`),
      env.DB.prepare(`SELECT COUNT(*) AS n FROM exports WHERE created_at >= ?${real}`).bind(since),
      env.DB.prepare(
        `SELECT strftime('%Y-%m-%d', created_at / 1000, 'unixepoch') AS day, COUNT(*) AS count FROM exports WHERE created_at >= ?${real} GROUP BY day ORDER BY day DESC`,
      ).bind(since),
      env.DB.prepare(
        `SELECT post_id AS postId, COUNT(*) AS count FROM exports WHERE created_at >= ? AND post_id IS NOT NULL${real} GROUP BY post_id ORDER BY count DESC, post_id LIMIT ?`,
      ).bind(since, top),
      env.DB.prepare(
        `SELECT COALESCE(country, 'unknown') AS country, COUNT(*) AS count FROM exports WHERE created_at >= ?${real} GROUP BY country ORDER BY count DESC LIMIT ?`,
      ).bind(since, top),
      env.DB.prepare(`SELECT format, COUNT(*) AS count FROM exports WHERE created_at >= ?${real} GROUP BY format ORDER BY count DESC`).bind(since),
    ]);
    const n = (r: D1Result) => Number((r.results[0] as { n?: number } | undefined)?.n ?? 0);
    const out: ExportStatsResponse = {
      ok: true,
      days,
      includeTests,
      includeOwner,
      total: n(total),
      totalInRange: n(inRange),
      perDay: perDay.results as ExportStatsResponse["perDay"],
      topPosts: posts.results as ExportStatsResponse["topPosts"],
      countries: countries.results as ExportStatsResponse["countries"],
      formats: formats.results as ExportStatsResponse["formats"],
    };
    return json(out, 200, cors);
  }

  return fail("Not found", 404, cors);
}

/* ------------------------------------------------------- internal IPs */

interface InternalIpRow {
  ip: string;
  label: string | null;
  created_at: number | null;
}
const toInternalIp = (r: InternalIpRow): InternalIp => ({ ip: r.ip, label: r.label, createdAt: r.created_at });

/**
 * Marks the existing exports from `rule` as tests and returns how many changed. Matching runs in
 * JS on the distinct IPs (so any textual form of an IPv6 address matches), then updates by exact ip.
 */
async function flagExistingExports(env: Env, rule: IpRule): Promise<number> {
  const family = rule.v === 6 ? "instr(ip, ':') > 0" : "instr(ip, '.') > 0";
  const { results } = await env.DB.prepare(`SELECT DISTINCT ip FROM exports WHERE is_test = 0 AND ip IS NOT NULL AND ${family}`).all<{ ip: string }>();
  const ips = results.map((r) => r.ip).filter((ip) => matchIp([rule], ip));
  let changed = 0;
  for (let i = 0; i < ips.length; i += 90) {
    const chunk = ips.slice(i, i + 90); // D1 allows 100 bound parameters per statement
    const r = await env.DB.prepare(`UPDATE exports SET is_test = 1 WHERE is_test = 0 AND ip IN (${chunk.map(() => "?").join(",")})`)
      .bind(...chunk)
      .run();
    changed += r.meta.changes ?? 0;
  }
  return changed;
}

async function handleInternalIps(request: Request, env: Env, pathname: string, cors: JsonHeaders): Promise<Response> {
  const base = "/api/admin/internal-ips";
  if (pathname === base && request.method === "GET") {
    const { results } = await env.DB.prepare("SELECT ip, label, created_at FROM internal_ips ORDER BY created_at DESC, ip").all<InternalIpRow>();
    return json({ ok: true, items: results.map(toInternalIp) }, 200, cors);
  }
  if (pathname === base && request.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return fail("Invalid JSON", 400, cors);
    }
    const rule = parseIpRule(typeof body?.ip === "string" ? body.ip : "");
    if ("error" in rule) return fail(rule.error, 400, cors);
    const label = cleanStr(body.label, 100);
    const existing = await env.DB.prepare("SELECT ip FROM internal_ips WHERE ip = ?").bind(rule.key).first();
    await env.DB.prepare("INSERT INTO internal_ips (ip, label, created_at) VALUES (?1, ?2, ?3) ON CONFLICT (ip) DO UPDATE SET label = COALESCE(excluded.label, internal_ips.label)")
      .bind(rule.key, label, Date.now())
      .run();
    invalidateInternalIps();
    const flagged = await flagExistingExports(env, rule);
    const row = await env.DB.prepare("SELECT ip, label, created_at FROM internal_ips WHERE ip = ?").bind(rule.key).first<InternalIpRow>();
    return json({ ok: true, created: !existing, item: row ? toInternalIp(row) : null, flagged }, existing ? 200 : 201, cors);
  }
  if (pathname.startsWith(base + "/") && request.method === "DELETE") {
    let raw: string;
    try {
      raw = decodeURIComponent(pathname.slice(base.length + 1));
    } catch {
      return fail("Invalid IP", 400, cors);
    }
    const rule = parseIpRule(raw);
    const key = "key" in rule ? rule.key : raw;
    // Removing an IP does not un-flag its exports: they were made from that IP while it was internal.
    const r = await env.DB.prepare("DELETE FROM internal_ips WHERE ip = ?").bind(key).run();
    invalidateInternalIps();
    if (!r.meta.changes) return fail("No such internal IP", 404, cors);
    return json({ ok: true, removed: key }, 200, cors);
  }
  return fail("Method not allowed", 405, { ...cors, Allow: pathname === base ? "GET, POST, OPTIONS" : "DELETE, OPTIONS" });
}

/* ------------------------------------------------------- owner device */

/**
 * GET: is this browser marked as the owner's? POST: mark it (sets the HttpOnly xps_owner cookie;
 * an existing valid one keeps its device id). DELETE: unmark it (clears the cookie).
 * Exports from a marked browser get is_owner = 1. The cookie is keyed with ADMIN_TOKEN, so rotating
 * the token unmarks every device.
 */
async function handleOwnerDevice(request: Request, env: Env, cors: JsonHeaders): Promise<Response> {
  const current = await ownerDevice(request, env);
  if (request.method === "GET") return json({ ok: true, ownerDevice: !!current }, 200, cors);
  if (request.method === "POST") {
    const deviceId = current ?? newDeviceId();
    return json({ ok: true, ownerDevice: true }, 200, { ...cors, "Set-Cookie": ownerSetCookie(await ownerCookieValue(deviceId, env.ADMIN_TOKEN)) });
  }
  if (request.method === "DELETE") return json({ ok: true, ownerDevice: false }, 200, { ...cors, "Set-Cookie": ownerClearCookie() });
  return fail("Method not allowed", 405, { ...cors, Allow: "GET, POST, DELETE, OPTIONS" });
}
