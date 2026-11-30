// Spike harness: drives the Compose/Wasm app in headless Chromium via the window.__xps hooks.
// Usage: node scripts/spike.mjs <mode> [baseUrl]
//   modes: smoke | load | export | maxheight | mobile
import { chromium } from "playwright-core";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";
import { markTestExports } from "./app-test.mjs";

const MODE = process.argv[2] ?? "smoke";
const BASE = process.argv[3] ?? "http://localhost:8090";
const OUT = process.env.OUT ?? join(process.cwd(), "spike-output");
mkdirSync(OUT, { recursive: true });

const IDS = { hebrew: "2127055083405779211", long: "2015883857489522876", emoji: "2126416975677292624", hebrewLong: "2126710228506779999" };

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const cache = join(homedir(), ".cache", "ms-playwright");
  for (const d of readdirSync(cache).filter((d) => d.startsWith("chromium-")).sort().reverse()) {
    const p = join(cache, d, "chrome-linux64", "chrome");
    if (existsSync(p)) return p;
  }
  throw new Error("No Chromium found; set CHROME_PATH");
}

const FAST_4G = { offline: false, downloadThroughput: (9 * 1000 * 1000) / 8 * 0.9, uploadThroughput: (1.5 * 1000 * 1000) / 8 * 0.9, latency: 150 * 1.1 };
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
  userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36" };

async function launch() {
  return chromium.launch({ executablePath: findChrome(), headless: true, args: ["--enable-precise-memory-info", "--js-flags=--expose-gc"] });
}

async function newPage(browser, { throttle = null, cpu = 1, phone = true } = {}) {
  const ctx = await browser.newContext({ ...(phone ? PHONE : { viewport: { width: 1280, height: 900 } }), acceptDownloads: true });
  await markTestExports(ctx);
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  if (throttle) await cdp.send("Network.emulateNetworkConditions", throttle);
  if (cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
  const requests = [];
  cdp.on("Network.loadingFinished", (e) => requests.push({ id: e.requestId, bytes: e.encodedDataLength }));
  const urls = new Map();
  cdp.on("Network.responseReceived", (e) => urls.set(e.requestId, { url: e.response.url, enc: e.response.headers["content-encoding"] ?? e.response.headers["Content-Encoding"] ?? "", type: e.response.mimeType }));
  page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && console.log("CONSOLE", m.type(), m.text().slice(0, 300)));
  return { ctx, page, cdp, net: () => requests.map((r) => ({ ...urls.get(r.id), bytes: r.bytes })) };
}

const xps = (page, key) => page.evaluate((k) => (window.__xps ?? {})[k], key);
async function waitXps(page, key, timeout = 120_000) {
  await page.waitForFunction((k) => window.__xps && window.__xps[k] !== undefined, key, { timeout });
  return xps(page, key);
}
async function cmd(page, c) { await page.evaluate((c) => { window.__xpsCmd = c; }, c); }

async function memory(page, cdp) {
  const m = await cdp.send("Performance.getMetrics").catch(() => null);
  const get = (n) => m?.metrics.find((x) => x.name === n)?.value;
  const heap = await page.evaluate(() => performance.memory ? performance.memory.usedJSHeapSize : null);
  // Renderer process RSS (Linux) – sum of all chrome renderer processes for this browser.
  let rss = null;
  try {
    rss = Number(execSync(`ps -eo rss,args | grep -- '--type=renderer' | grep -v grep | awk '{s+=$1} END {print s}'`).toString().trim()) * 1024;
  } catch {}
  return { jsHeapUsed: heap ?? get("JSHeapUsedSize"), jsHeapTotal: get("JSHeapTotalSize"), rendererRss: rss };
}

async function coldLoad(browser, label, opts) {
  const { ctx, page, cdp, net } = await newPage(browser, opts);
  await cdp.send("Performance.enable");
  const t0 = Date.now();
  await page.goto(`${BASE}/?id=${opts.id ?? IDS.hebrew}`);
  const firstFrame = await waitXps(page, "firstFrameMs");
  const fontsReady = await waitXps(page, "fontsReadyMs");
  const cardShown = await waitXps(page, "cardShownMs");
  const emojiReady = await waitXps(page, "emojiReadyMs");
  const fcp = await page.evaluate(() => performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? null);
  await page.waitForTimeout(1500);
  const n = net();
  const mem = await memory(page, cdp);
  const res = { label, firstFrameMs: Math.round(firstFrame), fontsReadyMs: Math.round(fontsReady), cardShownMs: Math.round(cardShown), emojiReadyMs: Math.round(emojiReady), fcpMs: fcp && Math.round(fcp),
    fetchMs: Math.round(await xps(page, "fetchMs")), transferredBytes: n.reduce((a, r) => a + (r.bytes ?? 0), 0), requests: n.length,
    thirdParty: n.filter((r) => r.url && !r.url.startsWith(BASE)).map((r) => r.url), mem,
    biggest: n.sort((a, b) => b.bytes - a.bytes).slice(0, 6).map((r) => `${r.url?.replace(BASE, "")} ${r.enc} ${r.bytes}`) };
  await page.screenshot({ path: join(OUT, `${label}.png`) });
  await ctx.close();
  return res;
}

async function exportOnce(page, scale, repeat = 1, name) {
  await page.evaluate(() => { window.__xps.exportState = undefined; window.__xps.export = undefined; });
  const dlP = page.waitForEvent("download", { timeout: 300_000 }).catch(() => null);
  await cmd(page, `export:${scale}:${repeat}`);
  await page.waitForFunction(() => window.__xps.exportState && window.__xps.exportState !== "running", null, { timeout: 300_000 });
  const state = await xps(page, "exportState");
  if (state !== "done") return { scale, repeat, state };
  const r = JSON.parse(await xps(page, "export"));
  const dl = await dlP;
  if (dl && name) {
    const f = join(OUT, name);
    await dl.saveAs(f);
    const b = readFileSync(f);
    r.savedAs = f;
    r.pngW = b.readUInt32BE(16); r.pngH = b.readUInt32BE(20);
    // list chunk types + decode text chunks to verify metadata
    const chunks = []; let p = 8;
    while (p + 8 <= b.length) { const len = b.readUInt32BE(p); const type = b.toString("latin1", p + 4, p + 8);
      if (type === "tEXt" || type === "iTXt") chunks.push(`${type}:${b.toString("utf8", p + 8, p + 8 + len).replace(/\0+/g, "=")}`);
      else if (!chunks.includes(type)) chunks.push(type);
      p += 12 + len; }
    r.chunks = chunks;
  }
  return r;
}

const browser = await launch();
const results = {};
try {
  if (MODE === "smoke") {
    const { page } = await newPage(browser);
    await page.goto(`${BASE}/?id=${process.env.ID ?? IDS.hebrew}`);
    await waitXps(page, "emojiReadyMs");
    await page.waitForTimeout(2500);
    await page.screenshot({ path: join(OUT, "smoke.png") });
    results.xps = await page.evaluate(() => window.__xps);
  }
  if (MODE === "load") {
    for (const [label, opts] of [["cold-unthrottled", {}], ["cold-unthrottled-2", {}], ["cold-fast4g", { throttle: FAST_4G }], ["cold-fast4g-cpu4x", { throttle: FAST_4G, cpu: 4 }], ["cold-long-unthrottled", { id: IDS.long }]]) {
      results[label] = await coldLoad(browser, label, opts);
      console.log(JSON.stringify(results[label]));
    }
  }
  if (MODE === "render") {
    const { page } = await newPage(browser);
    for (const [label, id] of Object.entries(IDS)) {
      await page.goto(`${BASE}/?id=${id}`);
      await waitXps(page, "emojiReadyMs");
      await page.waitForTimeout(2500);
      await page.screenshot({ path: join(OUT, `screen-${label}.png`) });
    }
    await page.evaluate(() => { window.__xps.fixtureReady = undefined; });
    await cmd(page, "fixture");
    await waitXps(page, "fixtureReady");
    await page.waitForTimeout(2000);
    await page.screenshot({ path: join(OUT, "screen-fixture.png") });
    results.chunks = await xps(page, "emojiChunks");
  }
  if (MODE === "export") {
    const { page, cdp } = await newPage(browser);
    await cdp.send("Performance.enable");
    for (const [label, id] of [["long", IDS.long], ["hebrew", IDS.hebrew], ["emoji", IDS.emoji]]) {
      await page.goto(`${BASE}/?id=${id}`);
      await waitXps(page, "emojiReadyMs");
      await page.waitForTimeout(1000);
      const scales = label === "long" ? [1.5, 3] : [3];
      for (const s of scales) {
        const memBefore = await memory(page, cdp);
        results[`${label}-${s}x`] = { ...(await exportOnce(page, s, 1, `export-${label}-${s}x.png`)), memBefore, memAfter: await memory(page, cdp) };
        console.log(JSON.stringify(results[`${label}-${s}x`]));
      }
    }
    await cmd(page, "fixture");
    await waitXps(page, "fixtureReady");
    results["fixture-3x"] = await exportOnce(page, 3, 1, "export-fixture-3x.png");
    console.log(JSON.stringify(results["fixture-3x"]));
  }
  if (MODE === "maxheight") {
    const { page, cdp } = await newPage(browser);
    await page.goto(`${BASE}/?id=${IDS.long}`);
    await waitXps(page, "emojiReadyMs");
    for (const rep of (process.env.REPS ?? "2,4,8").split(",").map(Number)) {
      const r = await exportOnce(page, 3, rep, `export-long-3x-rep${rep}.png`);
      r.mem = await memory(page, cdp);
      results[`rep${rep}`] = r;
      console.log(JSON.stringify(r));
      if (r.state) break;
    }
  }
} finally {
  writeFileSync(join(OUT, `results-${MODE}.json`), JSON.stringify(results, null, 1));
  console.log(JSON.stringify(results, null, 1).slice(0, 4000));
  await browser.close();
}
