// Drives the Compose app in headless Chromium at a 390x844 touch viewport.
// Usage: node scripts/app-test.mjs <mode> [baseUrl]     (BASE_URL env also works; default http://localhost:8090)
//   shot <id...>        screenshots of the editor for each post
//   export <id> <fmt> <scale> [split]   export and save the file(s), print the result JSON
//   sheet <id>          auto-style contact sheet: exports many posts at 1x and tiles them
// Output: $OUT (default ./test-output/app). Results are printed as JSON.
import { chromium } from "playwright-core";
import { existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const [, , MODE = "shot", ...ARGS] = process.argv;
const BASE = (process.env.BASE_URL ?? "http://localhost:8090").replace(/\/$/, "");
const OUT = process.env.OUT ?? join(process.cwd(), "test-output", "app");
mkdirSync(OUT, { recursive: true });

export function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const cache = join(homedir(), ".cache", "ms-playwright");
  for (const d of readdirSync(cache).filter((d) => d.startsWith("chromium-")).sort().reverse()) {
    const p = join(cache, d, "chrome-linux64", "chrome");
    if (existsSync(p)) return p;
  }
  throw new Error("No Chromium found; set CHROME_PATH");
}

export const SHEET_IDS = ["20", "2127055083405779211", "2126562531678322893", "2126416975677292624", "2126803079291142450", "2127031070646530075",
  "1604617643973124097", "2126958980073480231", "2124983125864489152", "2114063369888055631", "2015883857489522876", "2069465879696576844", "2122233780371083553", "2126013519640289727"];

export const PHONE = {
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
  userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
};

/**
 * Marks every export this context makes as a test export, so test runs don't count in the admin
 * stats. The worker treats a POST /api/exports as a test when its User-Agent says HeadlessChrome
 * (our contexts emulate phone/desktop UAs, so the token is added to that request only), or when it
 * carries X-XPS-Test: 1 with the admin token: sent when ADMIN_TOKEN is set, which also lifts the
 * per-IP export rate limit for the run. Only /api/exports is touched; the page's UA is unchanged.
 */
export async function markTestExports(ctx, token = process.env.ADMIN_TOKEN) {
  await ctx.route(/\/api\/exports(?:[?#]|$)/, (route) => {
    const headers = { ...route.request().headers() };
    const ua = headers["user-agent"] ?? "";
    if (!/HeadlessChrome/.test(ua)) headers["user-agent"] = `${ua} HeadlessChrome`.trim();
    if (token) { headers["x-xps-test"] = "1"; headers.authorization = `Bearer ${token}`; }
    return route.continue({ headers });
  });
}

export async function openApp(browser, path = "/", opts = {}) {
  const ctx = await browser.newContext({ ...PHONE, acceptDownloads: true, permissions: ["clipboard-read", "clipboard-write"], ...opts });
  await markTestExports(ctx);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
  page.on("console", (m) => (m.type() === "error" || m.text().startsWith("XPS")) && console.log("CONSOLE", m.type(), m.text().slice(0, 300)));
  const external = [];
  page.on("request", (r) => { const u = r.url(); if (!u.startsWith(BASE) && !u.startsWith("data:") && !u.startsWith("blob:")) external.push(u); });
  await page.goto(BASE + path);
  return { ctx, page, external };
}

export const xps = (page, key) => page.evaluate((k) => (window.__xps ?? {})[k], key);
export async function waitXps(page, key, timeout = 90_000) {
  await page.waitForFunction((k) => window.__xps && window.__xps[k] !== undefined, key, { timeout });
  return xps(page, key);
}
export async function cmd(page, c) {
  await page.evaluate(() => { if (window.__xps) { window.__xps.cmdDone = undefined; window.__xps.cmdError = undefined; } });
  await page.evaluate((c) => { window.__xpsCmd = c; }, c);
  await page.waitForFunction(() => window.__xps && (window.__xps.cmdDone !== undefined || window.__xps.cmdError !== undefined), null, { timeout: 600_000 });
  const err = await xps(page, "cmdError");
  if (err) throw new Error(err);
}

/** Waits until the post is shown and all images are in (palette computed). */
export async function waitPost(page, id) {
  await page.waitForFunction((id) => window.__xps && window.__xps.postId === id, id, { timeout: 90_000 });
  await page.waitForTimeout(1200);
}

export async function exportOnce(page, fmt, scale, split = false) {
  await page.evaluate(() => { window.__xps.exportState = undefined; window.__xps.export = undefined; });
  const downloads = [];
  const onDl = (d) => downloads.push(d);
  page.on("download", onDl);
  const t0 = Date.now();
  await cmd(page, `export:${fmt}:${scale}${split ? ":split" : ":single"}`);
  const state = await xps(page, "exportState");
  await page.waitForTimeout(800);
  page.off("download", onDl);
  if (state !== "done") return { state };
  const r = JSON.parse(await xps(page, "export"));
  r.wallMs = Date.now() - t0;
  r.files = [];
  for (const d of downloads) {
    const name = d.suggestedFilename().replace(/(\.[a-z]+)$/, `-${fmt}-${scale}x$1`);
    const f = join(OUT, name); await d.saveAs(f); r.files.push(f);
  }
  return r;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const browser = await chromium.launch({ executablePath: findChrome(), headless: true, args: ["--enable-precise-memory-info"] });
  const results = {};
  try {
    if (MODE === "shot") {
      for (const id of ARGS) {
        const { ctx, page, external } = await openApp(browser, `/?id=${id}`);
        await waitPost(page, id);
        await page.screenshot({ path: join(OUT, `editor-${id}.png`) });
        results[id] = { external, timings: await page.evaluate(() => window.__xps) };
        await ctx.close();
      }
    } else if (MODE === "export") {
      const [id, fmt = "png", scale = "2", split] = ARGS;
      const { ctx, page } = await openApp(browser, `/?id=${id}`);
      await waitPost(page, id);
      results[id] = await exportOnce(page, fmt, Number(scale), split === "split");
      await ctx.close();
    } else if (MODE === "sheet") {
      // Auto-style sheet: every post exported at the given scale with default (Auto) settings.
      const ids = ARGS.length ? ARGS : SHEET_IDS;
      const { ctx, page } = await openApp(browser, "/");
      await waitXps(page, "appReadyMs");
      for (const id of ids) {
        const [pid, variation] = id.split("@");
        await page.evaluate(() => { window.__xps.postId = undefined; });
        await cmd(page, `load:${pid}`);
        await waitPost(page, pid);
        if (variation) { await cmd(page, `variation:${variation}`); await page.waitForTimeout(400); }
        results[id] = await exportOnce(page, "png", Number(process.env.SCALE ?? 1));
        if (variation) results[id].files = results[id].files.map((f) => { const g = f.replace(/\.png$/, `-v${variation}.png`); renameSync(f, g); return g; });
        if (variation) await cmd(page, "variation:0");
        console.log(id, results[id].width, results[id].height, results[id].timings?.total);
      }
      await ctx.close();
    } else if (MODE === "home") {
      const { ctx, page, external } = await openApp(browser, "/");
      await waitXps(page, "appReadyMs");
      await page.waitForTimeout(800);
      await page.screenshot({ path: join(OUT, "home.png") });
      results.home = { external, xps: await page.evaluate(() => window.__xps) };
      await ctx.close();
    }
  } finally {
    console.log(JSON.stringify(results, null, 1));
    writeFileSync(join(OUT, `results-${MODE}.json`), JSON.stringify(results, null, 1));
    await browser.close();
  }
}
