// Mobile UX probe at 390x844 with touch emulation: text field focus/typing (incl. Hebrew + IME
// composition), touch scroll/fling, long-press selection + copy.
import { chromium } from "playwright-core";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { markTestExports } from "../../scripts/test-exports.mjs";

const BASE = process.argv[2] ?? "http://localhost:8090";
const OUT = process.env.OUT ?? join(process.cwd(), "spike-output");
mkdirSync(OUT, { recursive: true });
const chrome = (() => {
  const cache = join(homedir(), ".cache", "ms-playwright");
  for (const d of readdirSync(cache).filter((d) => d.startsWith("chromium-")).sort().reverse()) {
    const p = join(cache, d, "chrome-linux64", "chrome");
    if (existsSync(p)) return p;
  }
})();
const browser = await chromium.launch({ executablePath: chrome, headless: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
  permissions: ["clipboard-read", "clipboard-write"],
  userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36" });
await markTestExports(ctx);
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
const xps = (k) => page.evaluate((k) => (window.__xps ?? {})[k], k);
const out = {};

await page.goto(`${BASE}/?id=2015883857489522876`);
await page.waitForFunction(() => window.__xps?.cardShownMs, null, { timeout: 60000 });
await page.waitForTimeout(800);
out.domBefore = await page.evaluate(() => [...document.body.querySelectorAll("*")].map((e) => e.tagName.toLowerCase()).join(","));

// 1. Tap the text field
await page.touchscreen.tap(156, 108);
await page.waitForTimeout(400);
out.focus = await page.evaluate(() => {
  const a = document.activeElement;
  const r = a?.getBoundingClientRect();
  return a ? { tag: a.tagName, type: a.getAttribute("type"), inputmode: a.getAttribute("inputmode"), autocapitalize: a.getAttribute("autocapitalize"),
    autocorrect: a.getAttribute("autocorrect"), enterkeyhint: a.getAttribute("enterkeyhint"), style: a.getAttribute("style")?.slice(0, 200), rect: r && [r.x, r.y, r.width, r.height], value: a.value } : null;
});
// Clear + type latin, then Hebrew via insertText (what an IME commit looks like), then a composition sequence.
for (let i = 0; i < 25; i++) await page.keyboard.press("Backspace");
await page.keyboard.type("https://x.com/a/status/1", { delay: 15 });
await page.waitForTimeout(200);
out.afterTypeLatin = await xps("input");
await page.keyboard.insertText(" שלום");
await page.waitForTimeout(200);
out.afterInsertHebrew = await xps("input");
await cdp.send("Input.imeSetComposition", { text: "עו", selectionStart: 2, selectionEnd: 2 });
await page.waitForTimeout(150);
out.duringComposition = await xps("input");
await cdp.send("Input.insertText", { text: "עולם" });
await page.waitForTimeout(200);
out.afterCompositionCommit = await xps("input");
out.backingValue = await page.evaluate(() => document.activeElement?.value ?? null);
await page.screenshot({ path: join(OUT, "mobile-typing.png") });

// 2. Touch scroll + fling: dismiss focus by tapping the card area first
await page.touchscreen.tap(195, 500);
await page.waitForTimeout(300);
const y0 = await xps("scrollY");
await page.evaluate(() => { window.__frames = []; const f = (t) => { window.__frames.push(t); if (window.__frames.length < 600) requestAnimationFrame(f); }; requestAnimationFrame(f); });
const tg0 = Date.now();
await cdp.send("Input.synthesizeScrollGesture", { x: 195, y: 650, yDistance: -600, gestureSourceType: "touch", speed: 2400, preventFling: false });
const gestureMs = Date.now() - tg0;
const yEndGesture = await xps("scrollY");
const samples = [];
for (let i = 0; i < 12; i++) { await page.waitForTimeout(100); samples.push(await xps("scrollY")); }
const frames = await page.evaluate(() => window.__frames);
const deltas = frames.slice(1).map((t, i) => t - frames[i]);
out.scroll = { y0, yEndGesture, gestureMs, afterFlingSamples: samples, flingContinuedPx: samples[samples.length - 1] - yEndGesture,
  frames: frames.length, avgFrameMs: deltas.reduce((a, b) => a + b, 0) / deltas.length, maxFrameMs: Math.max(...deltas), over20ms: deltas.filter((d) => d > 20).length };
await page.screenshot({ path: join(OUT, "mobile-scrolled.png") });

// 3. Long-press on body text to select, then try to copy
const press = async (x, y, ms) => {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await page.waitForTimeout(ms);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
};
await press(120, 400, 900);
await page.waitForTimeout(500);
await page.screenshot({ path: join(OUT, "mobile-longpress.png") });
out.domAfterLongPress = await page.evaluate(() => [...document.body.querySelectorAll("*")].map((e) => e.tagName.toLowerCase() + (e.getAttribute("role") ? `[${e.getAttribute("role")}]` : "")).join(","));
await page.evaluate(() => navigator.clipboard.writeText("<empty>"));
await page.keyboard.press("Control+C");
await page.waitForTimeout(300);
out.clipboardAfterCtrlC = await page.evaluate(() => navigator.clipboard.readText()).catch((e) => "ERR " + e.message);
console.log(JSON.stringify(out, null, 1));
await browser.close();
