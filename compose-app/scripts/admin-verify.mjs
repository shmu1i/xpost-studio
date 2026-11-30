// Verifies real exported images through the /admin "Verify image" tab.
// Usage: BASE_URL=... ADMIN_TOKEN=... node scripts/admin-verify.mjs <image>...
import { chromium } from "playwright-core";
import { join } from "node:path";
import { findChrome, markTestExports } from "./app-test.mjs";

const BASE = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const OUT = process.env.OUT ?? join(process.cwd(), "test-output", "admin");
const browser = await chromium.launch({ executablePath: findChrome(), headless: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
await markTestExports(ctx);
const page = await ctx.newPage();
await page.goto(`${BASE}/admin/`);
await page.fill("#token", process.env.ADMIN_TOKEN);
await page.click("#login-form button[type=submit]");
await page.waitForSelector("#app:not([hidden])", { timeout: 15_000 });
await page.click('.tabs button[data-tab="verify"]');
for (const [i, f] of process.argv.slice(2).entries()) {
  await page.evaluate(() => { for (const id of ["meta-out", "wm-out", "lookup-out"]) { const e = document.getElementById(id); if (e) e.textContent = ""; } });
  await page.setInputFiles("#file", f);
  await page.waitForFunction(() => { const w = document.getElementById("wm-out")?.textContent ?? ""; return w && !/Decoding/.test(w); }, null, { timeout: 120_000 });
  await page.waitForTimeout(2500);
  const text = (id) => page.textContent(id).then((t) => t.replace(/\s+/g, " ").trim());
  console.log(JSON.stringify({ file: f.split("/").pop(), meta: (await text("#meta-out")).slice(0, 140), watermark: (await text("#wm-out")).slice(0, 140), lookup: (await text("#lookup-out")).slice(0, 220) }));
  await page.screenshot({ path: join(OUT, `verify-${i}.png`), fullPage: true });
}
await browser.close();
