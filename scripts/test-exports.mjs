// The one way test scripts touch the export log (POST /api/exports), so test runs never count in
// the owner's admin stats. Used by scripts/*.mjs and compose-app/scripts/*.mjs.
//
// Every test export carries `X-XPS-Test: 1`, plus `Authorization: Bearer $ADMIN_TOKEN` when the
// ADMIN_TOKEN env var is set: with the token the worker marks the export as a test (is_test = 1)
// and skips the per-IP rate limit. Without it the worker still flags Node's own User-Agent, headless
// Chrome and internal IPs, but a script spoofing a phone UA from another network would be counted:
// set ADMIN_TOKEN for every test run against a deployment.
//
//   import { markTestExports, postTestExport } from "./test-exports.mjs";
//   await markTestExports(context);              // Playwright: every export the context's pages make
//   const r = await postTestExport(BASE, body);  // Node: one export (or a deliberately bad request)

export const EXPORTS_ROUTE = /\/api\/exports(?:[?#]|$)/;

/** Headers that mark a request to /api/exports as a test. */
export function testExportHeaders(token = process.env.ADMIN_TOKEN) {
  return token ? { "X-XPS-Test": "1", Authorization: `Bearer ${token}` } : { "X-XPS-Test": "1" };
}

/**
 * Marks every POST /api/exports made by a Playwright BrowserContext (or Page) as a test export.
 * Adds the test headers, and "HeadlessChrome" to the User-Agent of that request only (contexts that
 * emulate a phone or desktop UA would otherwise look like a real browser when no token is set).
 * Uses route.fallback(), so a page-level route that counts or inspects exports can still run first
 * and call route.fallback() itself.
 */
export async function markTestExports(target, token = process.env.ADMIN_TOKEN) {
  await target.route(EXPORTS_ROUTE, (route) => {
    const headers = { ...route.request().headers() };
    const ua = headers["user-agent"] ?? "";
    if (!/HeadlessChrome/.test(ua)) headers["user-agent"] = `${ua} HeadlessChrome`.trim();
    for (const [k, v] of Object.entries(testExportHeaders(token))) headers[k.toLowerCase()] = v;
    return route.fallback({ headers });
  });
}

/**
 * POST /api/exports from Node with the test headers. `body` is an object (sent as JSON) or a raw
 * string; `init.headers` can override Content-Type for negative tests. Returns the fetch Response.
 */
export function postTestExport(base, body, init = {}) {
  const url = `${String(base).replace(/\/$/, "")}/api/exports`;
  return fetch(url, {
    method: "POST",
    ...init,
    headers: { "Content-Type": "application/json", ...testExportHeaders(), ...(init.headers ?? {}) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
