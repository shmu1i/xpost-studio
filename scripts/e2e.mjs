// End-to-end export test. Requires `wrangler dev --port 8787` serving a fresh build.
// Usage: node scripts/e2e.mjs [baseUrl]
// Writes PNGs into ./test-output and prints their pixel dimensions.
import { chromium } from "playwright-core";
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { markTestExports } from "./test-exports.mjs";

const BASE = process.argv[2] ?? "http://localhost:8787";
const OUT = join(process.cwd(), "test-output");
mkdirSync(OUT, { recursive: true });

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const cache = join(homedir(), ".cache", "ms-playwright");
  if (existsSync(cache)) {
    for (const d of readdirSync(cache).filter((d) => d.startsWith("chromium-")).sort().reverse()) {
      const p = join(cache, d, "chrome-linux64", "chrome");
      if (existsSync(p)) return p;
    }
  }
  for (const p of ["/usr/bin/google-chrome", "/usr/bin/chromium-browser", "/usr/bin/chromium"]) if (existsSync(p)) return p;
  throw new Error("No Chromium found; set CHROME_PATH");
}

function pngSize(file) {
  const b = readFileSync(file);
  if (b.toString("ascii", 1, 4) !== "PNG") throw new Error(`${file} is not a PNG`);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

async function clickSegment(page, label) {
  await page.getByRole("button", { name: label, exact: true }).first().click();
}

async function exportPng(page, name, scale) {
  await clickSegment(page, `${scale}×`);
  await page.waitForTimeout(150);
  const shown = await page.getByTestId("export-size").textContent();
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 180_000 }), page.getByRole("button", { name: "Download", exact: true }).click()]);
  const file = join(OUT, name);
  await dl.saveAs(file);
  const toast = await page.getByTestId("toast").textContent({ timeout: 30_000 }).catch(() => "");
  const size = pngSize(file);
  console.log(JSON.stringify({ file, suggested: dl.suggestedFilename(), scale, uiSize: shown, ...size, toast }));
  return size;
}

async function openPost(page, id) {
  await page.goto(`${BASE}/?id=${id}`);
  await page.getByTestId("post-meta").filter({ hasText: "Source:" }).waitFor({ timeout: 60_000 });
  await page.waitForLoadState("networkidle");
  const meta = await page.getByTestId("post-meta").textContent();
  console.log(JSON.stringify({ id, meta }));
}

const browser = await chromium.launch({ executablePath: findChrome(), headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, deviceScaleFactor: 1 });
await markTestExports(ctx);
const page = await ctx.newPage();
page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
page.on("console", (m) => m.type() === "error" && console.log("CONSOLE", m.text()));

const only = process.env.ONLY?.split(",");
const run = (k) => !only || only.includes(k);

if (run("long")) {
  await openPost(page, "2015883857489522876");
  await page.screenshot({ path: join(OUT, "ui-long.png") });
  await exportPng(page, "long-6451-1.5x.png", 1.5);
  await exportPng(page, "long-6451-3x.png", 3);
}
if (run("photos")) {
  await openPost(page, "2126562531678322893");
  await exportPng(page, "photos3-1.5x.png", 1.5);
}
if (run("quote")) {
  await openPost(page, "2126508788341407985");
  await exportPng(page, "long-quote-1.5x.png", 1.5);
  await openPost(page, "2126370842091417769");
  await exportPng(page, "short-quote-1.5x.png", 1.5);
}
if (run("split")) {
  await openPost(page, "2015883857489522876");
  await clickSegment(page, "1.5×");
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 300_000 }), page.getByRole("button", { name: "Split into images" }).click()]);
  const file = join(OUT, dl.suggestedFilename());
  await dl.saveAs(file);
  console.log(JSON.stringify({ split: file, toast: await page.getByTestId("toast").textContent() }));
}

if (run("limit")) {
  await openPost(page, "2015883857489522876");
  await exportPng(page, "long-6451-4.5x.png", 4.5);
}
if (run("ratio")) {
  await openPost(page, "2015883857489522876");
  await page.getByRole("button", { name: "Canvas & padding" }).click();
  await page.getByRole("button", { name: "Aspect ratio", exact: true }).click();
  await page.getByRole("button", { name: "4:5", exact: true }).first().click();
  await page.waitForTimeout(300);
  console.log(JSON.stringify({ ratioBanner: await page.getByTestId("banner-warn").first().textContent() }));
  await exportPng(page, "long-ratio-4x5-1x.png", 1);
  await page.getByRole("button", { name: "Auto", exact: true }).click();
}
if (run("all")) {
  for (const id of ["20", "2126669478419386632", "2122233780371083553", "2126416975677292624", "2126803079291142450", "2126013519640289727", "2127031070646530075", "1604617643973124097", "2127040224114991597"]) {
    await openPost(page, id);
    await exportPng(page, `post-${id}-1x.png`, 1);
  }
}
if (run("parent")) {
  await openPost(page, "2126958980073480231");
  await page.getByText("Show parent post", { exact: true }).waitFor({ timeout: 60_000 });
  await page.locator("label", { hasText: "Show parent post" }).getByRole("switch").click();
  await page.waitForLoadState("networkidle");
  await exportPng(page, "reply-with-parent-1x.png", 1);
}
if (run("hebrew")) {
  await page.goto(`${BASE}/`);
  await page.getByRole("button", { name: "Blank post" }).click();
  await page.getByText("Click to write your post…").click();
  await page.locator("textarea").fill(
    "שלום עולם! זהו פוסט בדיקה בעברית עם **מילה מודגשת** וקישור https://example.com/page ותיוג @jack.\n\nThis English paragraph should stay left-to-right, with a #hashtag.\n\nפסקה שלישית בעברית, שוב מימין לשמאל.",
  );
  await page.locator("header").click();
  await page.getByRole("button", { name: "Card style" }).click();
  await page.locator("select").selectOption("lora");
  await page.waitForTimeout(1500);
  await exportPng(page, "hebrew-lora-1.5x.png", 1.5);
}
if (run("mobile")) {
  const m = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await markTestExports(m);
  const mp = await m.newPage();
  await mp.goto(`${BASE}/?id=2126562531678322893`);
  await mp.getByTestId("post-meta").filter({ hasText: "Source:" }).waitFor({ timeout: 60_000 });
  await mp.waitForLoadState("networkidle");
  await mp.screenshot({ path: join(OUT, "ui-mobile-preview.png") });
  await mp.getByRole("button", { name: "Style", exact: true }).click();
  await mp.screenshot({ path: join(OUT, "ui-mobile-style.png") });
  await m.close();
}
if (run("dark")) {
  await openPost(page, "1604617643973124097");
  await page.getByRole("button", { name: "Dark", exact: true }).click();
  await page.getByRole("button", { name: "Themes" }).isVisible();
  await page.getByTitle("X Dim").click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(OUT, "ui-dark-xdim.png") });
  await page.getByRole("button", { name: "Light", exact: true }).click();
}
if (run("formats")) {
  await openPost(page, "2126803079291142450");
  for (const [label, ext] of [["JPEG", "jpg"], ["WebP", "webp"]]) {
    await clickSegment(page, label);
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download", exact: true }).click()]);
    const file = join(OUT, `format-test.${ext}`);
    await dl.saveAs(file);
    const head = readFileSync(file).subarray(0, 12);
    console.log(JSON.stringify({ format: label, suggested: dl.suggestedFilename(), bytes: readFileSync(file).length, magic: head.toString("hex") }));
  }
  await clickSegment(page, "PNG");
}
if (run("copy")) {
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  await openPost(page, "20");
  await page.getByRole("button", { name: "Copy PNG" }).click();
  await page.getByTestId("toast").waitFor({ timeout: 60_000 });
  const toast = await page.getByTestId("toast").textContent();
  const clip = await page.evaluate(async () => {
    const items = await navigator.clipboard.read();
    const out = [];
    for (const it of items) for (const t of it.types) out.push({ type: t, size: (await it.getType(t)).size });
    return out;
  });
  console.log(JSON.stringify({ copyToast: toast, clipboard: clip }));
}

await browser.close();
