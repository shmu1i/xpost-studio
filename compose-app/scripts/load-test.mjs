// Cold / repeat load timing on an emulated phone (Fast 4G: 9 Mbps down, 165 ms RTT).
// Usage: BASE_URL=... node scripts/load-test.mjs [id] [runs]
// Reports: first HTML paint (skeleton), app interactive (boot screen removed), card shown (post styled
// and on screen), bytes transferred. "repeat" reloads in the same browser profile (HTTP cache + service worker).
import { chromium } from "playwright-core";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PHONE, findChrome, markTestExports } from "./app-test.mjs";

const BASE = (process.env.BASE_URL ?? "http://localhost:8090").replace(/\/$/, "");
const ID = process.argv[2] ?? "2127055083405779211";
const RUNS = Number(process.argv[3] ?? 2);
const FAST_4G = { offline: false, downloadThroughput: (9e6 / 8) * 0.9, uploadThroughput: (1.5e6 / 8) * 0.9, latency: 165 };

async function run(label, ctx, { cold }) {
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Network.enable");
  if (cold) await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await cdp.send("Network.emulateNetworkConditions", FAST_4G);
  let bytes = 0;
  cdp.on("Network.loadingFinished", (e) => { bytes += e.encodedDataLength; });
  const t0 = Date.now();
  await page.goto(`${BASE}/?id=${ID}`, { waitUntil: "commit" });
  await page.waitForFunction(() => window.__xps && window.__xps.cardShownMs, null, { timeout: 120_000 });
  const r = await page.evaluate(() => ({
    fcp: performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? null,
    main: window.__xps.mainMs, firstFrame: window.__xps.firstFrameMs, appReady: window.__xps.appReadyMs, card: window.__xps.cardShownMs,
    sw: !!navigator.serviceWorker?.controller,
  }));
  await page.waitForTimeout(500);
  await page.close();
  const out = { label, fcpMs: Math.round(r.fcp), wasmStartMs: Math.round(r.main), appReadyMs: Math.round(r.appReady), cardShownMs: Math.round(r.card), wallMs: Date.now() - t0, transferredKB: Math.round(bytes / 1024), serviceWorker: r.sw };
  console.log(JSON.stringify(out));
  return out;
}

const browser = await chromium.launch({ executablePath: findChrome(), headless: true });
try {
  for (let i = 0; i < RUNS; i++) {
    const ctx = await browser.newContext({ ...PHONE, serviceWorkers: "block" });
    await markTestExports(ctx);
    await run(`cold-${i + 1}`, ctx, { cold: true });
    await ctx.close();
  }
  const warm = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "xps-load-")), { executablePath: findChrome(), headless: true, ...PHONE });
  await markTestExports(warm);
  const p = await warm.newPage(); await p.goto(`${BASE}/?id=${ID}`); await p.waitForTimeout(8000); await p.close();
  for (let i = 0; i < RUNS; i++) await run(`repeat-${i + 1}`, warm, { cold: false });
  await warm.close();
} finally {
  await browser.close();
}
