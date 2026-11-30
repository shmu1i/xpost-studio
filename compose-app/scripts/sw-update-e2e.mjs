// Deploy-update test for the service worker and HTTP caching: a returning visitor must run the NEW
// build after a deploy (on that visit, or after one automatic reload), even when their HTTP cache
// still holds the old build's loaders; offline must still work; /?fresh=1 must reset cleanly.
//
// Usage: node scripts/sw-update-e2e.mjs <buildA> <buildB> [<buildA2> ...]
//   Each <build> is a built site directory (dist/ of `node scripts/build.mjs`, or the output of
//   build-site.mjs). Every A is tested against B, in a fresh persistent browser profile, on one
//   HTTPS origin served by this script (self-signed cert via openssl; honours the build's _headers,
//   ETag/304, SPA fallback). B should differ from A in its app wasm; if B's app also reports
//   window.__xps.marker (e.g. a temporary `report("marker", "B")` in App.kt) that is checked too.
//   Each A is tested three ways:
//     plain     A's own headers.
//     poisoned  A's unhashed .js/.mjs served with max-age=3600, so the HTTP cache keeps A's loaders.
//     slow      the first navigation to B takes 4.5 s, so the old worker serves A's cached page and
//               the update has to refresh it (an automatic reload while the app is starting).
//     late      like slow, and B's sw.js also arrives 9 s late, after the app is in use: the page
//               must show the "Refresh" toast instead of reloading on its own.
// Env: CHROME_PATH, PORT (default 8473), ONLY=plain,poisoned,slow,late.
import { chromium } from "playwright-core";
import { createServer } from "node:https";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, normalize, resolve } from "node:path";
import { findChrome, PHONE } from "./app-test.mjs";

const dirs = process.argv.slice(2).map((d) => resolve(d));
if (dirs.length < 2) { console.error("usage: node scripts/sw-update-e2e.mjs <buildA> <buildB> [<buildA2> ...]"); process.exit(2); }
const B = dirs[1];
const As = [dirs[0], ...dirs.slice(2)];
const PORT = Number(process.env.PORT ?? 8473);
const BASE = `https://localhost:${PORT}`;
const only = process.env.ONLY?.split(",");

const results = [];
const check = (scope, name, ok, detail = "") => {
  results.push({ scope, name, ok: !!ok });
  console.log(`${ok ? "PASS" : "FAIL"} [${scope}] ${name}${detail ? " :: " + (typeof detail === "string" ? detail : JSON.stringify(detail)) : ""}`);
};

/* ----------------------------------------------------------- the server */

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".woff2": "font/woff2",
  ".ttf": "font/ttf", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" };
const glob = (p) => new RegExp("^" + p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/:[A-Za-z]\w*/g, "[^/]+") + "$");
function parseHeaders(dir) {
  const rules = [];
  const f = join(dir, "_headers");
  if (!existsSync(f)) return rules;
  for (const raw of readFileSync(f, "utf8").split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, "");
    if (!line || line.trimStart().startsWith("#")) continue;
    if (!/^\s/.test(line)) rules.push({ re: glob(line.trim()), headers: [] });
    else { const m = line.trim().match(/^([^:]+):\s*(.*)$/); if (m && rules.length) rules.at(-1).headers.push([m[1].toLowerCase(), m[2]]); }
  }
  return rules;
}
const server = { root: null, rules: [], poison: false, delayNav: 0, delaySw: 0, log: [] };
function setRoot(dir, { poison = false, delayNav = 0, delaySw = 0 } = {}) { Object.assign(server, { root: dir, rules: parseHeaders(dir), poison, delayNav, delaySw }); }
const tls = (() => {
  const d = mkdtempSync(join(tmpdir(), "xps-cert-"));
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(d, "k"), "-out", join(d, "c"), "-days", "2", "-subj", "/CN=localhost"], { stdio: "ignore" });
  const r = { key: readFileSync(join(d, "k")), cert: readFileSync(join(d, "c")) };
  rmSync(d, { recursive: true, force: true });
  return r;
})();
let http = null;
async function handle(req, res) {
  const url = new URL(req.url, BASE);
  let path = decodeURIComponent(url.pathname);
  if (path.startsWith("/api/")) { res.writeHead(404, { "content-type": "application/json" }); return res.end('{"ok":false}'); }
  if (path === "/index.html") { res.writeHead(308, { location: "/" + url.search }); return res.end(); }
  const nav = req.headers["sec-fetch-mode"] === "navigate";
  if (nav && server.delayNav) { const ms = server.delayNav; server.delayNav = 0; await new Promise((r) => setTimeout(r, ms)); }
  if (path === "/sw.js" && server.delaySw) { const ms = server.delaySw; server.delaySw = 0; await new Promise((r) => setTimeout(r, ms)); }
  let file = normalize(join(server.root, path.endsWith("/") ? path + "index.html" : path));
  if (!file.startsWith(server.root)) { res.writeHead(403); return res.end(); }
  if (!existsSync(file) || statSync(file).isDirectory()) {
    if (extname(path)) { res.writeHead(404); return res.end("not found"); }
    file = join(server.root, "index.html"); path = "/";
  }
  const body = readFileSync(file);
  const h = { "content-type": MIME[extname(file)] ?? "application/octet-stream", etag: `"${createHash("sha1").update(body).digest("hex")}"` };
  for (const r of server.rules) if (r.re.test(path)) for (const [k, v] of r.headers) h[k] = h[k] ? `${h[k]}, ${v}` : v;
  if (server.poison && /\.m?js$/.test(path) && path !== "/sw.js" && !/\.[0-9a-f]{8,}\.m?js$/.test(path)) h["cache-control"] = "public, max-age=3600";
  const notModified = req.headers["if-none-match"] === h.etag;
  server.log.push({ path: url.pathname + url.search, status: notModified ? 304 : 200, sw: req.headers["service-worker"] === "script" });
  if (notModified) { res.writeHead(304, { etag: h.etag, "cache-control": h["cache-control"] ?? "" }); return res.end(); }
  res.writeHead(200, { ...h, "content-length": body.length });
  res.end(req.method === "HEAD" ? undefined : body);
}
function startServer() {
  return new Promise((ok) => {
    http = createServer(tls, (req, res) => handle(req, res).catch((e) => { res.writeHead(500); res.end(String(e)); }));
    http.listen(PORT, ok);
  });
}
function stopServer() {
  return new Promise((ok) => { if (!http) return ok(); http.closeAllConnections?.(); http.close(() => ok()); http = null; });
}

/* ------------------------------------------------------------- helpers */

const appWasm = (dir) => readdirSync(dir).filter((n) => /^[0-9a-f]{16,}\.wasm$/.test(n));
const buildOf = (dir) => /__xpsBuild="([0-9a-f]+)"/.exec(readFileSync(join(dir, "index.html"), "utf8"))?.[1] ?? null;
const ready = (page, timeout = 90_000) => page.waitForFunction(() => window.__xps && window.__xps.appReadyMs !== undefined, null, { timeout });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function state(page) {
  return page.evaluate(async () => {
    const sw = navigator.serviceWorker;
    const version = sw.controller ? await new Promise((r) => {
      const ch = new MessageChannel(); ch.port1.onmessage = (e) => r(e.data); sw.controller.postMessage("xps:version", [ch.port2]); setTimeout(() => r(null), 1500);
    }) : null;
    return {
      build: window.__xpsBuild ?? null, marker: window.__xps?.marker ?? null, bridgeMarker: window.__xpsBridgeMarker ?? null,
      wasm: performance.getEntriesByType("resource").map((e) => new URL(e.name).pathname.slice(1)).filter((n) => /^[0-9a-f]{16,}\.wasm$/.test(n)),
      controlled: !!sw.controller, version, caches: (await caches.keys()).sort(), url: location.href, toast: !!document.getElementById("xps-update"),
    };
  });
}

/** Contents of this build's loaders in the service worker cache, compared with B's files on disk. */
async function swCacheMatches(page, build, dir) {
  const names = ["bridge.js", "composeApp.js", "originWasmComposeApp.js", "encoder-worker.js"];
  const got = await page.evaluate(async ({ cacheName, names }) => {
    const c = await caches.open(cacheName);
    const out = {};
    for (const n of names) { const r = await c.match(new URL(n, location.href).href); out[n] = r ? await r.text() : null; }
    return out;
  }, { cacheName: "xps-" + build, names });
  return names.filter((n) => got[n] !== readFileSync(join(dir, n), "utf8"));
}

/* ------------------------------------------------------------ scenario */

async function scenario(A, mode) {
  const scope = `${A.split("/").pop()}->${B.split("/").pop()} ${mode}`;
  const profile = mkdtempSync(join(tmpdir(), "xps-sw-profile-"));
  const ctx = await chromium.launchPersistentContext(profile, {
    executablePath: findChrome(), headless: true, ignoreHTTPSErrors: true, ...PHONE,
    args: ["--ignore-certificate-errors", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
  await ctx.addInitScript(() => { window.__ctlAtStart = !!(navigator.serviceWorker && navigator.serviceWorker.controller); });
  const bBuild = buildOf(B), aWasm = appWasm(A), bWasm = appWasm(B);
  const onlyB = bWasm.filter((n) => !aWasm.includes(n));
  if (!onlyB.length) console.warn(`WARN [${scope}] A and B ship the same app wasm: the old-wasm check is weak`);
  try {
    /* Visit A twice: the worker installs, caches A, and the HTTP cache keeps A's loaders. */
    setRoot(A, { poison: mode === "poisoned" });
    await startServer();
    let page = await ctx.newPage();
    page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
    await page.goto(BASE + "/");
    await ready(page);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 60_000 });
    await page.waitForFunction(async () => (await caches.keys()).some((k) => k.startsWith("xps-") && k !== "xps-assets"), null, { timeout: 60_000 });
    await sleep(1500);
    await page.goto(BASE + "/");
    await ready(page);
    const a = await state(page);
    check(scope, "build A runs and is controlled by its worker", a.controlled && a.wasm.some((n) => aWasm.includes(n)) && !a.wasm.some((n) => onlyB.includes(n)), a);
    await page.close();

    /* Deploy B on the same origin, then come back in a new tab. */
    setRoot(B, { poison: false, delayNav: mode === "slow" || mode === "late" ? 4500 : 0, delaySw: mode === "late" ? 9000 : 0 });
    server.log = [];
    page = await ctx.newPage();
    page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
    const navs = [];
    page.on("framenavigated", (f) => { if (f === page.mainFrame()) navs.push(f.url()); });
    await page.goto(BASE + "/");
    await ready(page);
    const first = await state(page);
    // Wait for the update to settle: B running and controlled by B's worker, or the Refresh toast.
    let s = first, clicked = false;
    for (let t = 0; t < 80; t++) {
      await sleep(500);
      try { s = await state(page); } catch { continue; } // mid-reload
      if (s.toast && !clicked) { clicked = true; await page.click("#xps-update button"); await page.waitForLoadState(); await ready(page); continue; }
      if (s.build === bBuild && s.version === bBuild) break;
    }
    await ready(page);
    await sleep(4000); // a reload loop would show up here
    s = await state(page);
    const onlyA = aWasm.filter((n) => !bWasm.includes(n));
    const mixed = (x) => (x.build === bBuild ? x.wasm.some((n) => onlyA.includes(n)) : x.wasm.some((n) => onlyB.includes(n)));
    check(scope, "the first page runs one build, not a mix", !mixed(first), { build: first.build, wasm: first.wasm });
    let how = navs.length === 1 ? "on the first visit" : clicked ? "after the Refresh toast" : `after ${navs.length - 1} automatic reload(s)`;
    // A pre-fix build has no update hook: if the old worker served its cached page (slow network),
    // that page stays old, and the next visit (now under B's worker) must be B.
    if (s.build !== bBuild && !a.build && s.version === bBuild) {
      await page.goto(BASE + "/");
      await ready(page);
      await sleep(1000);
      s = await state(page);
      how = "on the next visit (A predates the update hook)";
      navs.length = 1;
    }
    check(scope, `B runs ${how}`, s.build === bBuild && s.wasm.some((n) => bWasm.includes(n)) && !s.wasm.some((n) => aWasm.includes(n) && !bWasm.includes(n)), { first: { build: first.build, wasm: first.wasm }, final: { build: s.build, wasm: s.wasm } });
    if (mode === "late" && a.build) check(scope, "an update after the app is in use shows the Refresh toast (no surprise reload)", clicked && navs.length === 2, navs);
    if (s.marker != null || first.marker != null) check(scope, "B's app marker is set", s.marker === "B", s.marker);
    if (existsSync(join(B, "bridge.js")) && readFileSync(join(B, "bridge.js"), "utf8").includes("__xpsBridgeMarker")) check(scope, "B's bridge.js runs", s.bridgeMarker === "B", s.bridgeMarker);
    check(scope, "at most one automatic reload, no loop", navs.length <= 2 || (clicked && navs.length <= 3), navs);
    check(scope, "B's worker controls the page", s.version === bBuild, s.version);
    check(scope, "older worker caches deleted", s.caches.every((k) => k === "xps-assets" || k === "xps-" + bBuild || !k.startsWith("xps-")) && s.caches.includes("xps-" + bBuild), s.caches);
    const stale = await swCacheMatches(page, bBuild, B);
    check(scope, "worker cache holds B's loaders (not HTTP-cached copies of A's)", stale.length === 0, stale);
    const reqs = server.log.filter((l) => /\.m?js/.test(l.path) && !l.sw).map((l) => `${l.status} ${l.path}`);
    console.log(`  loader requests after the deploy: ${reqs.join(", ")}`);

    /* Offline: the server is gone and the network is down; the app loads B from the worker cache. */
    await stopServer();
    await ctx.setOffline(true);
    await page.reload();
    await ready(page);
    const off = await state(page);
    check(scope, "offline reload runs B from cache", off.build === bBuild && off.wasm.some((n) => bWasm.includes(n)) && (off.marker == null || off.marker === "B") && (s.bridgeMarker == null || off.bridgeMarker === "B"), { build: off.build, marker: off.marker, bridge: off.bridgeMarker });
    await ctx.setOffline(false);
    await startServer();

    /* Kill switch: /?fresh=1 drops the worker and the xps-* caches, keeps settings, reloads clean. */
    await page.evaluate(async () => { localStorage.setItem("xps:test-keep", "1"); await caches.open("xps-sentinel"); });
    await page.goto(BASE + "/?fresh=1#x");
    await page.waitForURL((u) => !u.search.includes("fresh"), { timeout: 15_000 });
    await ready(page);
    const fr = await page.evaluate(async () => ({ ctlAtStart: window.__ctlAtStart, caches: await caches.keys(), keep: localStorage.getItem("xps:test-keep"), url: location.href, build: window.__xpsBuild }));
    check(scope, "?fresh=1 reloads without the parameter, uncontrolled, caches gone, settings kept",
      fr.url === BASE + "/#x" && fr.ctlAtStart === false && !fr.caches.includes("xps-sentinel") && fr.keep === "1" && fr.build === bBuild, fr);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 60_000 });
    check(scope, "worker registers again after ?fresh=1", true);
  } catch (e) {
    check(scope, "scenario completed", false, String(e && e.stack || e).split("\n").slice(0, 3).join(" | "));
  } finally {
    await ctx.close().catch(() => {});
    await stopServer();
    rmSync(profile, { recursive: true, force: true });
  }
}

for (const A of As) for (const mode of ["plain", "poisoned", "slow", "late"]) if (!only || only.includes(mode)) await scenario(A, mode);
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
