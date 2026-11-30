// Full QA pass over XPost Studio: drives the editor in headless Chromium, exports images
// and checks them pixel-wise against the live preview.
//
// Usage: node scripts/qa.mjs [baseUrl]            (default: $BASE_URL, else http://localhost:8787)
//        ONLY=input,posts node scripts/qa.mjs http://localhost:8787   (npm run preview)
// Groups: api input posts display edit themes backdrop canvas card frame transform export split ui mobile
// Output: test-output/qa/ (exports, screenshots, results.json). Exit code 1 if any check fails.
import { chromium } from "playwright-core";
import { unzipSync } from "fflate";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { markTestExports, postTestExport } from "./test-exports.mjs";

const BASE = (process.argv[2] ?? process.env.BASE_URL ?? "http://localhost:8787").replace(/\/$/, "");
// The UI checks drive the classic editor (the Compose app at / has its own suite: compose-app/scripts/app-e2e.mjs).
const APP = `${BASE}/classic`;
const OUT = join(process.cwd(), "test-output", "qa");
mkdirSync(OUT, { recursive: true });
const only = process.env.ONLY?.split(",").map((s) => s.trim());

/* ----------------------------------------------------------------- results */

const results = [];
let group = "";
function check(name, ok, detail = "") {
  results.push({ group, name, ok: !!ok, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
  console.log(`${ok ? "PASS" : "FAIL"} [${group}] ${name}${detail ? ` :: ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
  return !!ok;
}
const note = (msg) => console.log(`     [${group}] ${msg}`);

/* ----------------------------------------------------------------- browser */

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

const browser = await chromium.launch({ executablePath: findChrome(), headless: true });
const consoleErrors = [];
const failedRequests = [];
// Expected failures from deliberate negative tests (bad ids return 404).
let expectErrors = false;

async function newPage({ viewport = { width: 1600, height: 1400 }, mobile = false } = {}) {
  const ctx = await browser.newContext({
    viewport,
    acceptDownloads: true,
    deviceScaleFactor: mobile ? 2 : 1,
    isMobile: mobile,
    hasTouch: mobile,
    timezoneId: "UTC",
    locale: "en-US",
  });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  await markTestExports(ctx);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => consoleErrors.push({ group, type: "pageerror", text: e.message }));
  page.on("console", (m) => {
    if (m.type() === "error" && !expectErrors) consoleErrors.push({ group, type: "console", text: m.text() });
  });
  page.on("requestfailed", (r) => {
    const f = r.failure()?.errorText ?? "";
    // Downloads of blob: urls and aborted font preloads on navigation are not failures.
    if (r.url().startsWith("blob:") || f === "net::ERR_ABORTED" || expectErrors) return;
    failedRequests.push({ group, url: r.url(), error: f });
  });
  page.on("response", (r) => {
    if (r.status() >= 400 && !expectErrors && !r.url().includes("/api/tweet/1?") && !r.url().endsWith("/api/tweet/1")) failedRequests.push({ group, url: r.url(), error: `HTTP ${r.status()}` });
  });
  return page;
}

/* ---------------------------------------------------- image analysis page */

const imgCtx = await browser.newContext();
const img = await imgCtx.newPage();
await img.setContent("<html><body></body></html>");
await img.evaluate(() => {
  const dec = async (b64, blur = 0) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bytes]), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const x = c.getContext("2d", { colorSpace: "srgb" });
    if (blur) x.filter = `blur(${blur}px)`;
    x.drawImage(bmp, 0, 0);
    x.filter = "none";
    return { c, x, w: bmp.width, h: bmp.height, data: x.getImageData(0, 0, bmp.width, bmp.height).data };
  };
  const toB64 = async (canvas) => {
    const blob = await canvas.convertToBlob({ type: "image/png" });
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = "";
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return btoa(s);
  };
  window.qa = {
    async info(b64) {
      const d = await dec(b64);
      return { w: d.w, h: d.h };
    },
    async pixel(b64, x, y) {
      const d = await dec(b64);
      const i = (Math.round(y) * d.w + Math.round(x)) * 4;
      return [d.data[i], d.data[i + 1], d.data[i + 2], d.data[i + 3]];
    },
    async mean(b64, rx, ry, rw, rh) {
      const d = await dec(b64);
      const s = [0, 0, 0, 0];
      let n = 0;
      for (let y = Math.max(0, ry); y < Math.min(d.h, ry + rh); y++)
        for (let x = Math.max(0, rx); x < Math.min(d.w, rx + rw); x++) {
          const i = (y * d.w + x) * 4;
          for (let k = 0; k < 4; k++) s[k] += d.data[i + k];
          n++;
        }
      return s.map((v) => (n ? v / n : 0));
    },
    /** Mean absolute channel difference (0..255) and fraction of pixels differing by > 48. */
    async diff(a64, b64, blur = 0) {
      const a = await dec(a64, blur);
      const b = await dec(b64, blur);
      if (a.w !== b.w || a.h !== b.h) return { sizeMismatch: true, a: [a.w, a.h], b: [b.w, b.h] };
      let sum = 0;
      let big = 0;
      const n = a.w * a.h;
      for (let i = 0; i < a.data.length; i += 4) {
        let px = 0;
        for (let k = 0; k < 4; k++) {
          const dd = Math.abs(a.data[i + k] - b.data[i + k]);
          sum += dd;
          px = Math.max(px, dd);
        }
        if (px > 48) big++;
      }
      return { mean: sum / (n * 4), bigFrac: big / n };
    },
    async crop(b64, x, y, w, h) {
      const d = await dec(b64);
      const c = new OffscreenCanvas(Math.min(w, d.w - x), Math.min(h, d.h - y));
      c.getContext("2d").drawImage(d.c, -x, -y);
      return toB64(c);
    },
    /** Grid contact sheet of images, each scaled to `cell` px wide. */
    async sheet(list, cell, cols) {
      const ds = [];
      for (const b of list) ds.push(await dec(b));
      const hs = ds.map((d) => Math.round((d.h * cell) / d.w));
      const rows = Math.ceil(ds.length / cols);
      const rowH = [];
      for (let r = 0; r < rows; r++) rowH.push(Math.max(...hs.slice(r * cols, r * cols + cols)));
      const c = new OffscreenCanvas(cols * (cell + 8) + 8, rowH.reduce((a, b) => a + b + 8, 8));
      const x = c.getContext("2d");
      x.fillStyle = "#777";
      x.fillRect(0, 0, c.width, c.height);
      let y = 8;
      for (let r = 0; r < rows; r++) {
        for (let k = 0; k < cols; k++) {
          const i = r * cols + k;
          if (i >= ds.length) break;
          x.drawImage(ds[i].c, 8 + k * (cell + 8), y, cell, hs[i]);
        }
        y += rowH[r] + 8;
      }
      return toB64(c);
    },
    async makePng(w, h, color) {
      const c = new OffscreenCanvas(w, h);
      const x = c.getContext("2d");
      x.fillStyle = color;
      x.fillRect(0, 0, w, h);
      return toB64(c);
    },
  };
});
const b64 = (buf) => Buffer.from(buf).toString("base64");
const imgInfo = (buf) => img.evaluate(([b]) => window.qa.info(b), [b64(buf)]);
const pixel = (buf, x, y) => img.evaluate(([b, x, y]) => window.qa.pixel(b, x, y), [b64(buf), x, y]);
const meanColor = (buf, x, y, w, h) => img.evaluate(([b, ...r]) => window.qa.mean(b, ...r), [b64(buf), x, y, w, h]);
const diff = (a, b, blur = 0) => img.evaluate(([a, b, bl]) => window.qa.diff(a, b, bl), [b64(a), b64(b), blur]);
// Preview-vs-export: blur both so sub-pixel text antialiasing differences don't count.
const pdiff = (a, b) => diff(a, b, 1.5);
const crop = async (buf, x, y, w, h) => Buffer.from(await img.evaluate(([b, ...r]) => window.qa.crop(b, ...r), [b64(buf), x, y, w, h]), "base64");
const sheet = async (bufs, cell = 300, cols = 4) => Buffer.from(await img.evaluate(([l, c, k]) => window.qa.sheet(l, c, k), [bufs.map(b64), cell, cols]), "base64");
const save = (name, buf) => {
  const f = join(OUT, name);
  writeFileSync(f, buf);
  return f;
};

/* ----------------------------------------------------------- app helpers */

const API_CACHE = new Map();
async function api(id) {
  if (!API_CACHE.has(id)) API_CACHE.set(id, await (await fetch(`${BASE}/api/tweet/${id}`)).json());
  return API_CACHE.get(id);
}

async function waitLoaded(page) {
  await page.getByTestId("post-meta").filter({ hasText: "Source:" }).waitFor({ timeout: 60_000 });
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.querySelectorAll("[data-stage] img")].map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; }))));
  });
}

async function openPost(page, id) {
  await page.goto(`${APP}/?id=${id}`);
  await waitLoaded(page);
}

async function freshApp(page, path = "/") {
  await page.goto(`${APP}${path}`);
  await page.evaluate(() => localStorage.clear());
  await page.goto(`${APP}${path}`);
}

async function section(page, title) {
  const b = page.getByRole("button", { name: title, exact: true });
  if ((await b.getAttribute("aria-expanded")) !== "true") await b.click();
  return page.locator("section").filter({ has: b });
}

/** Click option `opt` in the Segmented control inside the Row labelled `row` (or the first match in `scope`). */
async function seg(scope, opt, row) {
  const base = row ? scope.locator(`xpath=.//div[contains(@class,'space-y-1.5')][./div/span[normalize-space()='${row}']]`) : scope;
  await base.getByRole("button", { name: opt, exact: true }).first().click();
}

async function setRange(locator, value) {
  await locator.evaluate((el, v) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    set.call(el, String(v));
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Slider labels include the formatted value ("Font size 20px"), so match the prefix.
const slider = (page, label, v) => setRange(page.getByRole("slider", { name: new RegExp(`^${esc(label)}( |$)`) }).first(), v);
const color = (page, label, v) => setRange(page.getByLabel(label, { exact: true }), v);

async function settings(page) {
  await page.waitForTimeout(400); // settings are persisted with a 300ms debounce
  return page.evaluate(() => JSON.parse(localStorage.getItem("xps:settings:v1") || "{}"));
}

async function toggle(page, label, want) {
  const sw = page.locator("label", { has: page.getByText(label, { exact: true }) }).getByRole("switch");
  const cur = (await sw.getAttribute("aria-checked")) === "true";
  if (cur !== want) await sw.click();
}

async function previewMode(page, m) {
  await page.getByRole("button", { name: m, exact: true }).click();
  await page.waitForTimeout(150);
}

async function stageShot(page) {
  await page.mouse.move(0, 0);
  await page.waitForTimeout(150);
  return page.locator("[data-stage]").screenshot({ animations: "disabled" });
}

async function exportImage(page, { format = "PNG", scale = 1, name, button = "Download" } = {}) {
  await seg(page.locator("main"), format);
  await seg(page.locator("main"), `${scale}×`);
  await page.waitForTimeout(120);
  const uiSize = await page.getByTestId("export-size").textContent().catch(() => "");
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 240_000 }), page.getByRole("button", { name: button, exact: true }).click()]);
  const buf = readFileSync(await dl.path());
  const file = name ? save(name, buf) : null;
  const toast = await page.getByTestId("toast").textContent({ timeout: 30_000 }).catch(() => "");
  const info = /\.zip$/.test(dl.suggestedFilename()) ? null : await imgInfo(buf);
  return { buf, file, suggested: dl.suggestedFilename(), uiSize, toast, ...(info ?? {}) };
}

/** Blurred diff of a preview screenshot vs an export; tolerates a 1px size difference from sub-pixel screenshot bounds. */
async function cmpPreview(label, shot, buf) {
  let d = await pdiff(shot, buf);
  if (d.sizeMismatch) {
    const off = Math.max(Math.abs(d.a[0] - d.b[0]), Math.abs(d.a[1] - d.b[1]));
    if (!check(`${label}: preview and export same size (±1px)`, off <= 1, d)) return null;
    const w = Math.min(d.a[0], d.b[0]);
    const h = Math.min(d.a[1], d.b[1]);
    d = await pdiff(await crop(shot, 0, 0, w, h), await crop(buf, 0, 0, w, h));
  }
  return d;
}

/** Change something, then check it shows in the export (vs `base`) and that preview == export. */
async function visualCheck(page, label, base, { minChange = 0.5, maxMismatch = 2.5, name } = {}) {
  await page.waitForTimeout(250);
  const shot = await stageShot(page);
  const ex = await exportImage(page, { name: name ?? `v-${label.replace(/[^a-z0-9]+/gi, "_")}.png` });
  save(`v-${label.replace(/[^a-z0-9]+/gi, "_")}-preview.png`, shot);
  const d = await cmpPreview(label, shot, ex.buf);
  if (!d) return ex;
  check(`${label}: export matches preview`, d.mean < maxMismatch && d.bigFrac < 0.03, `mean ${d.mean.toFixed(2)}, big ${(d.bigFrac * 100).toFixed(2)}%`);
  if (base) {
    const c = await diff(base.buf, ex.buf);
    const changed = c.sizeMismatch || c.mean >= minChange || c.bigFrac > 0.00005;
    check(`${label}: change visible in export`, changed, c.sizeMismatch ? `size ${c.a} -> ${c.b}` : `mean ${c.mean.toFixed(2)} big ${(c.bigFrac * 100).toFixed(3)}%`);
  }
  return ex;
}

const lastChars = (s, n = 40) => [...s.trim()].slice(-n).join("");
const norm = (s) => s.replace(/\s+/g, " ").trim();

/* ================================================================== groups */

const POSTS = {
  short: "20",
  long6451: "2015883857489522876",
  long2: "2126669478419386632",
  longLinks: "2122233780371083553",
  longVideo: "2126416975677292624",
  longQuoteLong: "2126508788341407985",
  photo1: "2126803079291142450",
  photo2: "2114063369888055631",
  photo3: "2126562531678322893",
  photo4: "2124863224885723471",
  shortQuote: "2126370842091417769",
  videoLinksTags: "2126013519640289727",
  gif: "2127031070646530075",
  poll: "1604617643973124097",
  linkCard: "2127040224114991597",
  reply: "2126958980073480231",
  communityNote: "2126053842509021477",
  hebrew: "2127055083405779211",
  hebrewLong: "2126710228506779999",
  emojiUrl: "2022162005826719782",
  emojiMention: "2126416975677292624",
};
const LONG = ["long6451", "long2", "longLinks", "longVideo", "longQuoteLong", "hebrewLong", "emojiUrl"];

const groups = {};

/* --------------------------------------------------------------- api */
groups.api = async () => {
  // force / nocache are admin-only: send the token when we have one (ADMIN_TOKEN env).
  const t = async (path, init = {}) => {
    const t0 = Date.now();
    const admin = /[?&](force|nocache)\b/.test(path) && process.env.ADMIN_TOKEN;
    const r = await fetch(`${BASE}${path}`, admin ? { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${process.env.ADMIN_TOKEN}` } } : init);
    const ms = Date.now() - t0;
    const ct = r.headers.get("content-type") ?? "";
    const body = ct.includes("json") ? await r.json() : await r.arrayBuffer();
    return { r, ms, body, ct };
  };
  const a = await t(`/api/tweet/${POSTS.long6451}`);
  check("fxtwitter long post 200 + full text", a.r.status === 200 && a.body.source === "fxtwitter" && a.body.post.text.length === 6451, `${a.r.status} ${a.body.source} ${a.body.post?.text.length} ${a.ms}ms`);
  const a2 = await t(`/api/tweet/${POSTS.long6451}`);
  check("repeat request is a cache HIT", a2.r.headers.get("x-cache") === "HIT", `x-cache=${a2.r.headers.get("x-cache")} ${a2.ms}ms`);
  check("cached response time < 1500ms", a2.ms < 1500, `${a2.ms}ms`);
  const anon = await (await fetch(`${BASE}/api/tweet/${POSTS.photo3}?force=vxtwitter`)).json();
  check("force without the admin token is ignored", anon.source !== "vxtwitter", `source=${anon.source}`);
  if (!process.env.ADMIN_TOKEN) console.log("NOTE: set ADMIN_TOKEN to run the force= fallback checks");
  const vx = await t(`/api/tweet/${POSTS.photo3}?force=vxtwitter`);
  check("force=vxtwitter fallback", vx.r.status === 200 && vx.body.source === "vxtwitter" && vx.body.post.media.length === 3, `${vx.r.status} ${vx.body.source} media=${vx.body.post?.media.length} ${vx.ms}ms`);
  const vxl = await t(`/api/tweet/${POSTS.longLinks}?force=vxtwitter`);
  check("force=vxtwitter long post flagged possiblyTruncated", vxl.body.possiblyTruncated === true, `len=${vxl.body.post?.text.length}`);
  const sy = await t(`/api/tweet/${POSTS.poll}?force=syndication`);
  check("force=syndication fallback (poll)", sy.r.status === 200 && sy.body.source === "syndication" && !!sy.body.post.poll, `${sy.r.status} ${sy.body.source} ${sy.ms}ms`);
  const syl = await t(`/api/tweet/${POSTS.long6451}?force=syndication`);
  check("force=syndication long post flagged truncated", syl.body.truncated === true, `len=${syl.body.post?.text.length}`);
  const sm = await t(`/api/tweet/${POSTS.photo2}?force=syndication`);
  check("syndication keeps 2 photos and mention", sm.body.post?.media.length === 2 && sm.body.post.segments.some((s) => s.kind === "mention" && s.text === "@AlNassrFC"), JSON.stringify(sm.body.post?.segments.filter((s) => s.kind !== "text")));
  const nf = await t(`/api/tweet/1`);
  check("nonexistent id -> 404 JSON", nf.r.status === 404 && nf.body.ok === false, `${nf.r.status} ${nf.body.error}`);
  const del = await t(`/api/tweet/2126958980073480230`);
  check("deleted/never-existing snowflake -> 404", del.r.status === 404, `${del.r.status} ${del.body.error ?? ""}`);
  const bad = await t(`/api/tweet/abc`);
  check("invalid id -> 400", bad.r.status === 400, String(bad.r.status));
  const post = await t(`/api/tweet/20`, { method: "POST" });
  check("POST -> 405", post.r.status === 405, String(post.r.status));

  const media = (u) => t(`/api/media?url=${encodeURIComponent(u)}`, { redirect: "manual" });
  const avatar = API_CACHE.get(POSTS.long6451) ?? a.body;
  const good = await media(avatar.post.author.avatar);
  check("media proxy serves allowlisted image", good.r.status === 200 && good.ct.startsWith("image/"), `${good.r.status} ${good.ct} ${good.ms}ms`);
  for (const [u, why] of [
    ["https://pbs.twimg.com.evil.com/a.jpg", "suffix host"],
    ["https://evil.com@pbs.twimg.com/a.jpg", "userinfo"],
    ["https://pbs.twimg.com@evil.com/a.jpg", "userinfo host swap"],
    ["https://pbs.twimg.com%40evil.com/a.jpg", "encoded @"],
    ["http://pbs.twimg.com/a.jpg", "http"],
    ["https://pbs.twimg.com:444/a.jpg", "port"],
    ["https://example.com/a.jpg", "foreign host"],
    ["javascript:alert(1)", "javascript:"],
    ["//evil.com/a.jpg", "protocol-relative"],
    ["https://127.0.0.1/a.jpg", "ip"],
  ]) {
    const r = await media(u);
    check(`media proxy rejects ${why}`, r.r.status === 403 || r.r.status === 400, `${u} -> ${r.r.status}`);
  }
  const js = await media("https://abs.twimg.com/x-web/x-web/entry-client-logged-out-C-BORvkz.js");
  check("media proxy never serves non-image content (scripts/html)", js.r.status >= 400 || js.ct.startsWith("image/"), `${js.r.status} ${js.ct}`);
  const vid = await media("https://video.twimg.com/tweet_video/HYS39cQXsAAF0cv.mp4");
  check("media proxy rejects video", vid.r.status >= 400, `${vid.r.status} ${vid.ct}`);
  const nourl = await t(`/api/media`);
  check("media proxy missing url -> 400", nourl.r.status === 400, String(nourl.r.status));
  const sec = good.r.headers;
  check("media responses carry nosniff", sec.get("x-content-type-options") === "nosniff", sec.get("x-content-type-options") ?? "");
  const h = await t(`/api/health`);
  check("health", h.r.status === 200, String(h.r.status));
  const spa = await t(`/some/deep/path`);
  check("SPA fallback serves index.html", spa.r.status === 200, String(spa.r.status));

  // --- adversarial regressions (edge cases found with real posts, Nov 2026)
  const pct = await t(`/api/tweet/%E0%A4%A`);
  check("malformed %-escape in id -> 400 JSON (was a 500 HTML page)", pct.r.status === 400 && pct.body.ok === false, `${pct.r.status} ${pct.ct}`);
  const big = await t(`/api/tweet/9223372036854775808`);
  check("id above 2^63-1 -> fast 400", big.r.status === 400 && big.ms < 1500, `${big.r.status} ${big.ms}ms`);
  const zeros = await t(`/api/tweet/00000000020`);
  check("leading zeros are dropped", zeros.r.status === 200 && zeros.body.post.id === "20", `${zeros.r.status} ${zeros.body.post?.id}`);
  const priv = await t(`/api/tweet/897933532525322241`);
  check("protected account -> 404 reason=private with a plain message", priv.r.status === 404 && priv.body.reason === "private" && /private account/.test(priv.body.error), JSON.stringify(priv.body));
  check("nonexistent post -> reason=not_found", nf.body.reason === "not_found" || (await t(`/api/tweet/1234567890123456789`)).body.reason === "not_found", JSON.stringify(nf.body));
  const tomb = await t(`/api/tweet/1553061790468161538`);
  check("quote of an unavailable post keeps quotedId + reason (fx v2 tombstone)", tomb.body.post?.quotedId === "1552999455422664704" && !!tomb.body.post.quoteUnavailableReason && !tomb.body.post.quote, JSON.stringify({ q: tomb.body.post?.quotedId, r: tomb.body.post?.quoteUnavailableReason }));
  const rt = await t(`/api/tweet/1828570470222045294?force=vxtwitter`);
  check("vx fallback unwraps a retweet id to the original post", rt.body.post?.id === "1828569456231993456" && !/^RT @/.test(rt.body.post.text), `${rt.body.post?.id} ${rt.body.post?.text.slice(0, 40)}`);
  check("vx retweet keeps who reposted it", rt.body.post?.repostedBy?.handle === "pdxdylan", JSON.stringify(rt.body.post?.repostedBy));
  const rtFx = await t(`/api/tweet/946725057384108033`);
  check("fx retweet id -> original post + repostedBy", rtFx.body.post?.id === "946140500620468224" && rtFx.body.post.repostedBy?.handle === "realDonaldTrump", JSON.stringify({ id: rtFx.body.post?.id, by: rtFx.body.post?.repostedBy }));
  const reply = await t(`/api/tweet/1916062489868980597`);
  check("fx reply hides the auto-inserted @mention prefix", reply.body.post?.text.startsWith("Hola") && reply.body.post.replyingTo?.handle === "peludo15habbo", reply.body.post?.text.slice(0, 40));
  const replyVx = await t(`/api/tweet/1916062489868980597?force=vxtwitter`);
  check("vx reply hides the same prefix", replyVx.body.post?.text.startsWith("Hola"), replyVx.body.post?.text.slice(0, 40));
  const yt = await t(`/api/tweet/2126382096306585747`);
  check("YouTube link gets a titled card (fx media.external + syndication title)", !!yt.body.post?.card?.title && !!yt.body.post.card.image && /youtu/.test(yt.body.post.card.url), JSON.stringify(yt.body.post?.card));
  const ytImg = await media(yt.body.post?.card?.image?.url ?? "https://i.ytimg.com/vi/ZvqYNSnsIDY/hqdefault.jpg");
  check("media proxy serves YouTube thumbnails", ytImg.r.status === 200 && ytImg.ct.startsWith("image/"), `${ytImg.r.status} ${ytImg.ct}`);
  const promo = await t(`/api/tweet/1090673433690685441?force=syndication`);
  check("syndication drops ad/convo cards (no title linking to twitter.com)", promo.r.status === 200 && promo.body.post.card === null, JSON.stringify(promo.body.post?.card));
  const early = await t(`/api/tweet/1623038721221365760`);
  check("early-2023 long post gets its full text (fx returns 20 chars)", early.body.post?.text.length > 20_000 && early.body.possiblyTruncated !== undefined, `len=${early.body.post?.text.length} source=${early.body.source}`);
  const art = await t(`/api/tweet/2126216686923837719`);
  check("article link is hidden when the article is attached", !!art.body.post?.article && !/\/i\/article\//.test(art.body.post.text), art.body.post?.text);
  const many = await t(`/api/tweet/2125684288146563315`);
  check("posts with more than 4 media keep them all (X allows more now)", many.body.post?.media.length === 11, String(many.body.post?.media.length));
  const gone = await t(`/api/tweet/2126348194682708063`);
  check("post of a deleted account -> reason=deactivated", gone.body.reason === "deactivated", JSON.stringify(gone.body));
  const qPriv = await t(`/api/tweet/749264383990194176`);
  check("quote of a private post says so (fx tombstones only say 'unavailable')", /private account/.test(qPriv.body.post?.quoteUnavailableReason ?? ""), qPriv.body.post?.quoteUnavailableReason);
  const qDel = await t(`/api/tweet/937297341266190336`);
  check("quote of a deleted post: placeholder instead of a bare link", qDel.body.post?.quotedId === "936415283224465410" && /deleted/.test(qDel.body.post.quoteUnavailableReason ?? "") && !/x\.com\/dbongino/.test(qDel.body.post.text), JSON.stringify({ t: qDel.body.post?.text, r: qDel.body.post?.quoteUnavailableReason }));
  const yo = await t(`/api/tweet/1605642669765677056`);
  check("poll with two identical labels keeps both choices (fx merges them)", yo.body.post?.poll?.choices.length === 2 && yo.body.post.poll.totalVotes > 300, JSON.stringify(yo.body.post?.poll));
  const artCard = await t(`/api/tweet/2115083713512091917`);
  check("article post has no generic 'X' link card", !!artCard.body.post?.article && artCard.body.post.card === null, JSON.stringify(artCard.body.post?.card));
  const nsfw = await t(`/api/tweet/2120548437145919710`);
  check("sensitive media is flagged (post.sensitive)", nsfw.body.post?.sensitive === true, String(nsfw.body.post?.sensitive));
  const alt = await t(`/api/tweet/2125681297859166579`);
  check("photo alt text is passed through", /Cassini/.test(alt.body.post?.media[0]?.altText ?? ""), alt.body.post?.media[0]?.altText?.slice(0, 40));
  const edited = await t(`/api/tweet/2110115554380144925`);
  check("old version of an edited post -> latestVersionId + first warning", edited.body.latestVersionId === "2110118594252083408" && /older version/.test(edited.body.warnings[0] ?? ""), JSON.stringify({ l: edited.body.latestVersionId, w: edited.body.warnings }));
  check("warnings are plain language (no source names)", ![...edited.body.warnings, ...early.body.warnings, ...rt.body.warnings].some((w) => /fxtwitter|vxtwitter|syndication|fallback/i.test(w)), JSON.stringify([...early.body.warnings, ...rt.body.warnings]));
  check("the post itself does not also trigger the 'conversation' warning", !(await t(`/api/tweet/1623010218002219008?thread=1`)).body.warnings.some((w) => /conversation/.test(w)));
  const ctype = await postTestExport(BASE, "{}", { headers: { "Content-Type": "text/plain; x=application/json" } });
  check("exports: MIME essence must be application/json", ctype.status === 415, String(ctype.status));
};

/* --------------------------------------------------------------- input */
groups.input = async () => {
  const page = await newPage();
  await freshApp(page);
  const id = POSTS.photo1;
  const inputs = [
    `https://x.com/akaworldwide/status/${id}`,
    `https://twitter.com/akaworldwide/status/${id}`,
    `https://mobile.twitter.com/akaworldwide/status/${id}`,
    `https://x.com/akaworldwide/status/${id}?s=20`,
    `${id}`,
    `https://x.com/i/status/${id}`,
    `x.com/akaworldwide/status/${id}/photo/1`,
    `  https://www.x.com/akaworldwide/status/${id}?t=abc&s=19  `,
  ];
  for (const v of inputs) {
    await page.goto(`${APP}/`);
    await page.getByPlaceholder(/Paste an X post link/).fill(v);
    await page.getByRole("button", { name: "Load", exact: true }).click();
    await waitLoaded(page);
    const url = new URL(page.url());
    const meta = await page.getByTestId("post-meta").textContent();
    check(`input "${v.trim().slice(0, 60)}" loads`, url.searchParams.get("id") === id && /Source: fxtwitter/.test(meta), `${url.search} ${meta}`);
  }
  // Enter key submits
  await page.goto(`${APP}/`);
  await page.getByPlaceholder(/Paste an X post link/).fill(POSTS.short);
  await page.getByPlaceholder(/Paste an X post link/).press("Enter");
  await waitLoaded(page);
  check("Enter submits", new URL(page.url()).searchParams.get("id") === POSTS.short);

  // bad input
  for (const v of ["hello world", "https://example.com/status/123", "https://x.com/jack", ""]) {
    await page.getByPlaceholder(/Paste an X post link/).fill(v);
    await page.getByRole("button", { name: "Load", exact: true }).click();
    const err = await page.getByTestId("banner-error").first().textContent({ timeout: 3000 }).catch(() => null);
    check(`bad input "${v}" -> error banner`, !!err && /doesn't look like/.test(err), err ?? "no banner");
  }
  // nonexistent / deleted
  expectErrors = true;
  for (const [v, label] of [["1", "nonexistent id 1"], ["2126958980073480230", "deleted/never-existing post"]]) {
    await page.getByPlaceholder(/Paste an X post link/).fill(v);
    await page.getByRole("button", { name: "Load", exact: true }).click();
    const err = await page.getByTestId("banner-error").first().textContent({ timeout: 30_000 }).catch(() => null);
    check(`${label} -> "not found" banner`, !!err && /not found/i.test(err), err ?? "no banner");
    const cardText = await page.locator("[data-stage]").innerText();
    check(`${label} keeps the previous post`, cardText.includes("twttr"), cardText.slice(0, 60));
    check(`${label} does not rewrite ?id=`, new URL(page.url()).searchParams.get("id") === POSTS.short, page.url());
  }
  expectErrors = false;
  // A successful load clears the error
  await page.getByPlaceholder(/Paste an X post link/).fill(POSTS.photo1);
  await page.getByRole("button", { name: "Load", exact: true }).click();
  await waitLoaded(page);
  check("successful load clears error banner", (await page.getByTestId("banner-error").count()) === 0);

  // loading state (delay the API)
  await page.route("**/api/tweet/**", async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue().catch(() => {});
  });
  await page.getByPlaceholder(/Paste an X post link/).fill(POSTS.short);
  await page.getByRole("button", { name: "Load", exact: true }).click();
  await page.waitForTimeout(300);
  const btn = page.locator("form button[type=submit]");
  const txt = await btn.textContent();
  const dis = await btn.isDisabled();
  await page.screenshot({ path: join(OUT, "input-loading.png") });
  check("Load button shows Loading… and is disabled while loading", txt === "Loading…" && dis, `${txt} disabled=${dis}`);
  const stageWhileLoading = await page.locator("[data-stage]").innerText();
  note(`while loading the card shows: ${norm(stageWhileLoading).slice(0, 60)}`);
  await page.waitForFunction(() => document.querySelector("form button[type=submit]")?.textContent === "Load", null, { timeout: 30_000 });
  await waitLoaded(page);
  await page.unroute("**/api/tweet/**");

  // network failure
  expectErrors = true;
  await page.route("**/api/tweet/**", (route) => route.abort());
  await page.getByPlaceholder(/Paste an X post link/).fill(POSTS.photo1);
  await page.getByRole("button", { name: "Load", exact: true }).click();
  const netErr = await page.getByTestId("banner-error").first().textContent({ timeout: 10_000 }).catch(() => null);
  check("network failure -> readable error banner", !!netErr && !/Failed to fetch|NetworkError|TypeError/.test(netErr), netErr ?? "none");
  await page.unroute("**/api/tweet/**");
  // non-JSON 5xx
  await page.route("**/api/tweet/**", (route) => route.fulfill({ status: 502, contentType: "text/html", body: "<html>Bad gateway</html>" }));
  await page.getByRole("button", { name: "Load", exact: true }).click();
  const htmlErr = await page.getByTestId("banner-error").first().textContent({ timeout: 10_000 }).catch(() => null);
  check("non-JSON 502 -> readable error banner", !!htmlErr && !/JSON|Unexpected token/.test(htmlErr), htmlErr ?? "none");
  await page.unroute("**/api/tweet/**");
  expectErrors = false;

  // deep link
  await page.goto(`${APP}/?id=${POSTS.poll}`);
  await waitLoaded(page);
  check("?id= deep link loads + fills the input", (await page.getByPlaceholder(/Paste an X post link/).inputValue()) === POSTS.poll && (await page.locator("[data-stage]").innerText()).includes("poll"));
  await page.goto(`${APP}/?id=${encodeURIComponent(`https://x.com/elonmusk/status/${POSTS.poll}`)}`);
  await waitLoaded(page);
  check("?id= accepts a full URL", (await page.locator("[data-stage]").innerText()).includes("poll"));
  await page.close();
};

/* --------------------------------------------------------------- posts */
groups.posts = async () => {
  const page = await newPage({ viewport: { width: 1600, height: 1200 } });
  await freshApp(page);
  const bottoms = [];
  for (const [key, id] of Object.entries(POSTS)) {
    const data = await api(id);
    if (!data.ok) {
      check(`${key} ${id} API ok`, false, data.error);
      continue;
    }
    const p = data.post;
    await openPost(page, id);
    const meta = await page.getByTestId("post-meta").textContent();
    const metaChars = Number(meta.match(/· ([\d,]+) chars/)[1].replace(/,/g, ""));
    check(`${key}: char count == API (${[...p.text].length})`, metaChars === [...p.text].length, meta);
    const cardText = norm(await page.locator("[data-stage]").innerText());
    if (p.text) {
      // Compare against the rendered segments (urls display shortened)
      const segText = norm(p.segments.map((s) => s.text).join(""));
      const tail = lastChars(segText, 40);
      check(`${key}: last 40 chars rendered`, cardText.includes(norm(tail)), JSON.stringify(tail));
    }
    // facets: every link-like segment renders as an exact <bdi>
    const bdis = await page.locator("[data-stage] [data-card] bdi").allTextContents();
    const want = p.segments.filter((s) => s.kind !== "text").map((s) => s.text);
    if (want.length) {
      const missing = want.filter((w) => !bdis.includes(w));
      check(`${key}: ${want.length} highlighted entities render exactly`, missing.length === 0, missing.length ? `missing ${JSON.stringify(missing)}` : want.slice(0, 4).join(" "));
      for (const s of p.segments.filter((s) => s.kind === "mention" || s.kind === "hashtag")) {
        if (!/^[@#＠][\p{L}\p{N}_]+$/u.test(s.text)) check(`${key}: entity "${s.text}" is well-formed`, false);
      }
    }
    const imgs = await page.locator("[data-stage] img").evaluateAll((els) => els.map((e) => ({ src: e.src.slice(0, 120), ok: e.complete && e.naturalWidth > 0 })));
    const broken = imgs.filter((i) => !i.ok);
    check(`${key}: all ${imgs.length} images load`, broken.length === 0, broken.map((b) => b.src).join(" "));
    if (p.media.length) {
      const tiles = await page.locator("[data-stage] [data-card] img").count();
      check(`${key}: media tiles rendered (${p.media.length})`, tiles >= Math.min(4, p.media.length), `${tiles} imgs`);
    }
    if (p.lang === "iw" || p.lang === "he") {
      const dirs = await page.locator("[data-stage] [data-card] [data-para]").evaluateAll((els) => els.filter((e) => e.textContent.trim()).map((e) => getComputedStyle(e).direction));
      check(`${key}: Hebrew paragraphs render RTL`, dirs.length > 0 && dirs.filter((d) => d === "rtl").length >= dirs.length * 0.6, dirs.join(","));
    }
    if (p.communityNote) check(`${key}: community note shown`, cardText.includes("Readers added context") && cardText.includes(norm(p.communityNote).slice(0, 30)));
    if (p.poll) check(`${key}: poll choices shown`, p.poll.choices.every((c) => cardText.includes(norm(c.label))));
    if (p.quote) check(`${key}: quote shown`, cardText.includes(norm(p.quote.author.name)));
    if (p.card) check(`${key}: link card or media shown`, p.media.length > 0 || (p.card.title ? cardText.includes(norm(p.card.title).slice(0, 20)) : true));

    const ex = await exportImage(page, { scale: 1, name: `post-${key}-${id}.png` });
    const layout = await page.locator("[data-stage]").evaluate((e) => ({ w: e.offsetWidth, h: e.offsetHeight }));
    const told = ex.toast.match(/Exported (\d+) × (\d+)/);
    check(`${key}: export size == reported size`, told && ex.w === Number(told[1]) && ex.h === Number(told[2]), `${ex.w}x${ex.h} toast "${ex.toast}"`);
    // An empty-text post shows an edit placeholder in the preview that is not exported.
    if (p.text) check(`${key}: export size == preview canvas`, Math.abs(ex.w - layout.w) <= 1 && Math.abs(ex.h - layout.h) <= 1, `${ex.w}x${ex.h} vs ${layout.w}x${layout.h}`);
    // the last text line must be inside the exported canvas
    const lastLine = await page.evaluate(() => {
      const stage = document.querySelector("[data-stage]");
      const paras = [...stage.querySelectorAll("[title=\"Click to edit text\"] [data-text-block]")];
      const main = paras[paras.length - 1];
      if (!main) return null;
      const r = main.getBoundingClientRect();
      const s = stage.getBoundingClientRect();
      return { bottom: r.bottom - s.top, h: s.height };
    });
    if (lastLine) check(`${key}: text block inside canvas`, lastLine.bottom <= lastLine.h, JSON.stringify(lastLine));
    if (LONG.includes(key)) {
      // crop the end of the main text block (media / cards may follow it)
      const tb = lastLine ? Math.round(lastLine.bottom) : ex.h;
      const b = await crop(ex.buf, 0, Math.max(0, tb - 300), ex.w, 320);
      bottoms.push(b);
      save(`post-${key}-bottom.png`, b);
      note(`${key} tail: ${JSON.stringify(lastChars(p.text, 40))}`);
    }
  }
  save("posts-long-bottoms.png", await sheet(bottoms, 640, 2));
  // Reply parent toggle
  await openPost(page, POSTS.reply);
  await page.getByText("Show parent post", { exact: true }).waitFor({ timeout: 30_000 });
  const before = norm(await page.locator("[data-stage]").innerText());
  check("reply: 'Replying to @…' shown without parent", /Replying to @levelsio/.test(before), before.slice(0, 120));
  await section(page, "Display");
  await toggle(page, "Show parent post", true);
  await waitLoaded(page);
  const parentData = await api("2125944241042186601");
  const after = norm(await page.locator("[data-stage]").innerText());
  check("reply: parent post appears", after.includes(norm(parentData.post.text).slice(0, 30)) && !/Replying to/.test(after), after.slice(0, 120));
  await exportImage(page, { name: "reply-with-parent.png" });
  await toggle(page, "Show parent post", false);
  // the parent toggle must not leak to a non-reply post
  await openPost(page, POSTS.short);
  const s = await settings(page);
  note(`show.parent persisted as ${s.show?.parent}`);
  await page.close();
};

/* ------------------------------------------------------------- display */
groups.display = async () => {
  const page = await newPage({ viewport: { width: 1600, height: 1600 } });
  await freshApp(page);
  await openPost(page, POSTS.shortQuote);
  await previewMode(page, "100%");
  await section(page, "Display");
  const card = page.locator("[data-stage] [data-card]");
  const base = await exportImage(page, { name: "display-base.png" });
  const svgCount = (label) => card.locator(`svg[aria-label="${label}"]`).count();

  // metrics
  const metricRow = () => card.locator("div[data-atomic]").filter({ has: page.locator("svg path[d^='M4 11.5']") }).count();
  check("metrics row shown by default", (await metricRow()) === 1);
  for (const m of ["Replies", "Reposts", "Likes", "Bookmarks"]) {
    const before = await card.locator("[data-atomic] svg[aria-hidden]").count();
    await toggle(page, m, false);
    const after = await card.locator("[data-atomic] svg[aria-hidden]").count();
    check(`${m} toggle removes its icon`, after === before - 1, `${before} -> ${after}`);
    await toggle(page, m, true);
  }
  const viewsBefore = await card.innerText();
  await toggle(page, "Views", false);
  check("Views toggle hides views", /Views/.test(viewsBefore) && !/Views/.test(await card.innerText()));
  await visualCheck(page, "views off", base);
  await toggle(page, "Views", true);
  await toggle(page, "Metrics", false);
  check("Metrics master off hides row + views", (await metricRow()) === 0 && !/Views/.test(await card.innerText()));
  check("Metric sub-toggles hidden when master off", (await page.getByRole("switch").count()) < 12);
  await visualCheck(page, "metrics off", base);
  await toggle(page, "Metrics", true);

  const d0 = await card.innerText();
  await toggle(page, "Date", false);
  const d1 = await card.innerText();
  check("Date toggle hides date", /\d{4}/.test(d0) && !/(AM|PM) ·/.test(d1), norm(d1).slice(-80));
  await visualCheck(page, "date off", base);
  await toggle(page, "Date", true);

  await openPost(page, POSTS.long6451); // verified author
  await previewMode(page, "100%");
  const vb = await svgCount("Verified account");
  await toggle(page, "Verified badge", false);
  check("Verified toggle hides badge", vb >= 1 && (await svgCount("Verified account")) === 0, `${vb}`);
  await toggle(page, "Verified badge", true);

  await openPost(page, POSTS.photo3);
  await previewMode(page, "100%");
  const pb = await exportImage(page, { name: "display-photo3.png" });
  const imgs0 = await card.locator("img").count();
  await toggle(page, "Media", false);
  const imgs1 = await card.locator("img").count();
  check("Media toggle hides photos", imgs1 < imgs0, `${imgs0} -> ${imgs1}`);
  await visualCheck(page, "media off", pb);
  await toggle(page, "Media", true);

  const qt = norm((await api(POSTS.photo3)).post.quote.author.name);
  await toggle(page, "Quoted post", false);
  check("Quoted post toggle hides quote", !(await card.innerText()).includes(qt));
  await toggle(page, "Quoted post", true);
  check("Quoted post toggle back shows quote", (await card.innerText()).includes(qt));

  const xl = await svgCount("X");
  await toggle(page, "X logo", false);
  check("X logo toggle", xl >= 1 && (await svgCount("X")) === xl - 1, `${xl}`);
  await visualCheck(page, "x logo off", pb);
  await toggle(page, "X logo", true);

  // font size
  for (const fs of [14, 28, 20]) {
    await slider(page, "Font size", fs);
    const got = await page.locator("[data-frame-stack]").evaluate((e) => getComputedStyle(e).fontSize);
    check(`Font size ${fs}`, got === `${fs}px`, got);
  }
  await slider(page, "Font size", 26);
  await visualCheck(page, "font size 26", pb);
  await slider(page, "Font size", 20);

  // width
  for (const [lab, w] of [["S 560", 560], ["L 660", 660], ["M 600", 600]]) {
    await seg(page.locator("section").filter({ hasText: "Card width" }), lab);
    const got = await card.evaluate((e) => e.offsetWidth);
    check(`Card width preset ${lab}`, got === w, String(got));
  }
  for (const w of [400, 1000, 730]) {
    await setRange(page.getByLabel("Custom card width"), w);
    const got = await card.evaluate((e) => e.offsetWidth);
    check(`Card width slider ${w}`, got === w, String(got));
  }
  await visualCheck(page, "card width 730", pb);
  await seg(page.locator("section").filter({ hasText: "Card width" }), "M 600");
  await page.close();
};

/* ---------------------------------------------------------------- edit */
groups.edit = async () => {
  const page = await newPage({ viewport: { width: 1600, height: 1600 } });
  await freshApp(page);
  await openPost(page, POSTS.short);
  await previewMode(page, "100%");
  const card = page.locator("[data-stage] [data-card]");
  await section(page, "Post content");

  // name
  const name = card.locator(".xps-editable").first();
  await name.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("QA Tester Ñame");
  await page.keyboard.press("Enter");
  check("edit name", (await name.textContent()) === "QA Tester Ñame", await name.textContent());
  // handle
  const handle = card.locator(".xps-editable").nth(1);
  await handle.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("@qa_handle");
  await page.locator("header").click({ position: { x: 5, y: 5 } });
  check("edit handle strips @", (await handle.textContent()) === "qa_handle", await handle.textContent());
  // clearing then re-editing the name must still work
  await name.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Enter");
  await name.click();
  await page.keyboard.type("Second Name");
  await page.keyboard.press("Enter");
  check("re-edit name after clearing it", (await name.textContent()) === "Second Name", JSON.stringify(await name.textContent()));
  check("name renders once (no duplicated text)", (await card.innerText()).split("Second Name").length === 2, norm(await card.innerText()).slice(0, 80));

  // text with bold/italic/entities
  await card.getByTitle("Click to edit text").click();
  const ta = card.locator("textarea");
  await ta.fill("Hello **bold words** and __italic words__ with @jack and #qa and https://example.com/path?x=1 end.\n\nSecond paragraph ✅ final words");
  await page.locator("header").click({ position: { x: 5, y: 5 } });
  const bold = await card.locator("span").filter({ hasText: /^bold words$/ }).evaluate((e) => getComputedStyle(e).fontWeight).catch(() => null);
  const ital = await card.locator("span").filter({ hasText: /^italic words$/ }).evaluate((e) => getComputedStyle(e).fontStyle).catch(() => null);
  check("**bold** renders bold", bold === "700", String(bold));
  check("__italic__ renders italic", ital === "italic", String(ital));
  const bd = await card.locator("bdi").allTextContents();
  check("edited text entities highlighted", bd.includes("@jack") && bd.includes("#qa") && bd.some((b) => b.startsWith("example.com/path")), bd.join(" | "));
  check("markers are not shown literally", !(await card.innerText()).includes("**"));
  // re-open editor round-trips the markers
  await card.getByTitle("Click to edit text").click();
  const round = await card.locator("textarea").inputValue();
  check("editor round-trips **bold** / __italic__ / full url", round.includes("**bold words**") && round.includes("__italic words__") && round.includes("https://example.com/path?x=1"), round);
  await page.locator("header").click({ position: { x: 5, y: 5 } });

  // date
  await card.getByTitle("Click to edit date").click();
  await card.locator("input[type=datetime-local]").fill("2024-01-02T03:04");
  await card.locator("input[type=datetime-local]").press("Enter");
  check("edit date", (await card.innerText()).includes("3:04 AM · Jan 2, 2024"), norm(await card.innerText()).slice(-80));

  // verified
  const scope = page.locator("section").filter({ hasText: "Verified badge" }).first();
  for (const [v, colorHex] of [["Gold", "#d18800"], ["Grey", "#829aab"], ["Blue", "#1d9bf0"]]) {
    await seg(scope, v, "Verified badge");
    const fill = await card.locator('svg[aria-label="Verified account"] path').first().getAttribute("fill").catch(() => null);
    check(`verified badge ${v}`, fill === colorHex, String(fill));
  }
  await seg(scope, "None", "Verified badge");
  check("verified badge None", (await card.locator('svg[aria-label="Verified account"]').count()) === 0);
  await seg(scope, "Gold", "Verified badge");

  // metrics fields
  for (const [lab, v, shown] of [["Replies", "1234", "1.2K"], ["Reposts", "56789", "56.7K"], ["Likes", "2500000", "2.5M"], ["Bookmarks", "7", "7"], ["Views", "999999", "999K"]]) {
    await page.getByRole("spinbutton", { name: lab, exact: true }).fill(v);
    check(`metric field ${lab}`, (await card.innerText()).includes(shown), shown);
  }

  // avatar upload
  const png = Buffer.from(await img.evaluate(() => window.qa.makePng(64, 64, "#ff0000")), "base64");
  await page.locator("input[type=file]").setInputFiles({ name: "red.png", mimeType: "image/png", buffer: png });
  await page.waitForTimeout(500);
  const avSrc = await card.locator("img").first().getAttribute("src");
  check("avatar upload shows data: url", !!avSrc && avSrc.startsWith("data:image/png"), (avSrc ?? "").slice(0, 30));

  const ex = await visualCheck(page, "edited post", null, { name: "edit-export.png" });
  const av = await card.locator("img").first().boundingBox();
  const st = await page.locator("[data-stage]").boundingBox();
  const px = await pixel(ex.buf, av.x - st.x + av.width / 2, av.y - st.y + av.height / 2);
  check("uploaded avatar in export", px[0] > 200 && px[1] < 60 && px[2] < 60, JSON.stringify(px));
  check("edit export filename uses edited handle", ex.suggested.startsWith("qa_handle-20"), ex.suggested);

  // blank post
  await page.getByRole("button", { name: "Blank post" }).click();
  check("Blank post -> manual mode, ?id removed", /Manual post/.test(await page.getByTestId("post-meta").textContent()) && !new URL(page.url()).searchParams.has("id"));
  check("Blank post shows placeholder", (await card.innerText()).includes("Click to write your post"));
  const blank = await exportImage(page, { name: "blank-export.png" });
  check("Blank export filename", blank.suggested === "yourhandle-manual.png", blank.suggested);
  await page.close();
};

/* -------------------------------------------------------------- themes */
groups.themes = async () => {
  const page = await newPage({ viewport: { width: 1600, height: 1500 } });
  await freshApp(page);
  await openPost(page, POSTS.photo2);
  await previewMode(page, "100%");
  await section(page, "Themes");
  const names = await page.locator("section").filter({ has: page.getByRole("button", { name: "Themes", exact: true }) }).locator("button[title]").evaluateAll((els) => els.map((e) => e.title));
  check("20 built-in themes", names.length === 20, String(names.length));
  const shots = [];
  const lum = (c) => {
    const f = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  };
  const contrast = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const parse = (s) => s.match(/[\d.]+/g).map(Number);
  for (const n of names) {
    await page.getByTitle(n, { exact: true }).click();
    await page.waitForTimeout(400);
    const ex = await exportImage(page, { name: `theme-${n.replace(/\W+/g, "_")}.png` });
    shots.push(ex.buf);
    const s = await settings(page);
    // sample the actual composited card background from the export (a quiet area right of the handle)
    const cardBox = await page.locator("[data-stage] [data-card]").boundingBox();
    const st = await page.locator("[data-stage]").boundingBox();
    const bg = await meanColor(ex.buf, Math.round(cardBox.x - st.x + cardBox.width * 0.55), Math.round(cardBox.y - st.y + 30), 40, 10);
    const fg = parse(s.colors.foreground);
    const sec = parse(s.colors.secondary);
    const acc = parse(s.colors.accent);
    const cf = contrast(fg, bg);
    const cs = contrast(sec, bg);
    const ca = contrast(acc, bg);
    check(`theme ${n}: text contrast >= 4.5`, cf >= 4.5, `fg ${cf.toFixed(1)} secondary ${cs.toFixed(1)} accent ${ca.toFixed(1)} bg ${bg.slice(0, 3).map(Math.round)}`);
    check(`theme ${n}: secondary/accent contrast >= 3`, cs >= 3 && ca >= 3, `secondary ${cs.toFixed(1)} accent ${ca.toFixed(1)}`);
    const active = await page.getByTitle(n, { exact: true }).getAttribute("class");
    check(`theme ${n}: highlighted as active`, /ring-2/.test(active));
  }
  save("themes-sheet.png", await sheet(shots, 360, 5));

  // custom themes
  await page.getByTitle("Afterglow", { exact: true }).click();
  await page.getByPlaceholder("Theme name").fill("QA Theme One");
  await page.getByRole("button", { name: "Save current" }).click();
  await page.getByRole("button", { name: "Save current" }).click(); // unnamed
  check("save named custom theme", (await page.getByTitle("QA Theme One", { exact: true }).count()) === 1);
  check("save unnamed custom theme gets a default name", (await page.getByTitle("Custom 2", { exact: true }).count()) === 1);
  await page.getByTitle("X Light", { exact: true }).click();
  await page.getByTitle("QA Theme One", { exact: true }).click();
  const s1 = await settings(page);
  check("applying custom theme restores its colors", s1.backdrop.gradient.includes("#f0566b"), s1.backdrop.gradient);
  await page.reload();
  await waitLoaded(page);
  await section(page, "Themes");
  check("custom themes persist across reload", (await page.getByTitle("QA Theme One", { exact: true }).count()) === 1);
  const s2 = await settings(page);
  check("settings persist across reload", s2.backdrop.gradient.includes("#f0566b"));
  const activeAfterReload = await page.getByTitle("QA Theme One", { exact: true }).getAttribute("class");
  check("active theme highlight persists across reload", /ring-2/.test(activeAfterReload));
  // delete (needs hover on desktop)
  await page.getByTitle("Custom 2", { exact: true }).hover();
  const del = page.getByRole("button", { name: "Delete Custom 2" });
  check("delete button visible on hover", await del.isVisible());
  await del.click();
  check("delete custom theme", (await page.getByTitle("Custom 2", { exact: true }).count()) === 0);
  await page.reload();
  await waitLoaded(page);
  await section(page, "Themes");
  check("deletion persists", (await page.getByTitle("Custom 2", { exact: true }).count()) === 0 && (await page.getByTitle("QA Theme One", { exact: true }).count()) === 1);
  // Renaming custom themes is not a feature of the app (save under a new name + delete instead).
  note(`rename control present: ${(await page.getByRole("button", { name: /rename/i }).count()) > 0}`);
  await page.close();
};

/* ------------------------------------------------------------ backdrop */
groups.backdrop = async () => {
  const page = await newPage({ viewport: { width: 1600, height: 1400 } });
  await freshApp(page);
  await openPost(page, POSTS.short);
  await previewMode(page, "100%");
  const sec = await section(page, "Backdrop");
  const base = await exportImage(page, { name: "bd-base.png" });

  // none
  await seg(sec, "None");
  const none = await exportImage(page, { name: "bd-none.png" });
  const corner = await pixel(none.buf, 2, 2);
  check("backdrop none: PNG corner alpha = 0", corner[3] === 0, JSON.stringify(corner));
  const cardPx = await pixel(none.buf, none.w / 2, none.h / 2);
  check("backdrop none: card opaque", cardPx[3] === 255, JSON.stringify(cardPx));
  check("backdrop none: checkerboard in preview", (await page.locator(".checkerboard").count()) === 1);
  const jpg = await exportImage(page, { format: "JPEG", name: "bd-none.jpg" });
  const jc = await pixel(jpg.buf, 2, 2);
  check("backdrop none: JPEG corner white", jc[0] > 245 && jc[1] > 245 && jc[2] > 245, JSON.stringify(jc));
  const webp = await exportImage(page, { format: "WebP", name: "bd-none.webp" });
  const wc = await pixel(webp.buf, 2, 2);
  check("backdrop none: WebP keeps alpha", wc[3] === 0, JSON.stringify(wc));
  await seg(page.locator("main"), "PNG");

  // solid
  await seg(sec, "Solid");
  await color(page, "Color", "#123456");
  const solid = await exportImage(page, { name: "bd-solid.png" });
  const sp = await pixel(solid.buf, 3, 3);
  check("solid color picker -> export", Math.abs(sp[0] - 0x12) < 3 && Math.abs(sp[1] - 0x34) < 3 && Math.abs(sp[2] - 0x56) < 3, JSON.stringify(sp));
  const sw = await sec.locator("button[aria-label^='#']").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  check("16 solid swatches", sw.length === 16, String(sw.length));
  for (const c of sw) {
    await sec.getByRole("button", { name: c, exact: true }).click();
    const bg = await page.locator("[data-stage] > div").first().evaluate((e) => getComputedStyle(e).backgroundColor);
    const hex = "#" + bg.match(/\d+/g).slice(0, 3).map((v) => Number(v).toString(16).padStart(2, "0")).join("");
    if (hex !== c) check(`swatch ${c}`, false, bg);
  }
  check("all swatches apply", true);
  await sec.getByRole("button", { name: "#7856ff", exact: true }).click();
  const sw2 = await exportImage(page);
  const swp = await pixel(sw2.buf, 3, 3);
  check("swatch #7856ff in export", Math.abs(swp[0] - 0x78) < 3 && Math.abs(swp[2] - 0xff) < 3, JSON.stringify(swp));

  // gradients
  await seg(sec, "Gradient");
  const grads = sec.getByRole("button", { name: "Gradient preset" });
  const n = await grads.count();
  check("gradient presets", n >= 50, String(n));
  const thumbs = [];
  for (let i = 0; i < n; i++) {
    await grads.nth(i).click();
    const [want, got] = await Promise.all([grads.nth(i).evaluate((e) => getComputedStyle(e).backgroundImage), page.locator("[data-stage] > div").first().evaluate((e) => getComputedStyle(e).backgroundImage)]);
    if (want !== got) check(`gradient ${i} applies`, false, `${want} vs ${got}`);
    if (i % 6 === 0 || i >= n - 3) {
      const ex = await exportImage(page);
      thumbs.push(ex.buf);
      const shot = await stageShot(page);
      const d = await cmpPreview(`gradient ${i}`, shot, ex.buf);
      if (d) check(`gradient ${i} export matches preview`, d.mean < 2.5, JSON.stringify(d));
    }
  }
  save("bd-gradients-sheet.png", await sheet(thumbs, 300, 4));
  await grads.nth(0).click();
  const g0 = await exportImage(page);

  // sliders
  await slider(page, "Opacity", 30);
  const op30 = await exportImage(page, { name: "bd-opacity30.png" });
  const opx = await pixel(op30.buf, 2, 2);
  check("opacity 30: export corner alpha ~30%", Math.abs(opx[3] - 77) < 6, JSON.stringify(opx));
  check("opacity 30: preview shows transparency checkerboard", (await page.locator(".checkerboard").count()) === 1);
  await slider(page, "Opacity", 100);
  for (const [lab, v] of [["Noise", 80], ["Saturation", 20], ["Saturation", 200]]) {
    await slider(page, lab, v);
    await visualCheck(page, `${lab} ${v}`, g0);
    await slider(page, lab, lab === "Noise" ? 0 : 100);
  }
  // opacity 0 => transparent
  await slider(page, "Opacity", 0);
  const op0 = await exportImage(page);
  check("opacity 0 -> transparent corner", (await pixel(op0.buf, 2, 2))[3] === 0, JSON.stringify(await pixel(op0.buf, 2, 2)));
  await slider(page, "Opacity", 100);

  // patterns
  for (const p of ["Dots", "Grid", "Stripes", "Waves"]) {
    await seg(sec, p, "Pattern");
    await slider(page, "Pattern intensity", 80);
    await color(page, "Pattern color", "#ff00ff");
    await visualCheck(page, `pattern ${p}`, g0, { minChange: 1 });
  }
  await slider(page, "Pattern intensity", 0);
  const pi0 = await exportImage(page);
  const dpi = await diff(pi0.buf, g0.buf);
  check("pattern intensity 0 = no pattern", dpi.mean < 0.5, JSON.stringify(dpi));
  await seg(sec, "None", "Pattern");

  // vignette
  for (const v of ["Dark", "Light"]) {
    await seg(sec, v, "Vignette");
    await slider(page, "Vignette spread", 20);
    await slider(page, "Vignette intensity", 90);
    const ex = await visualCheck(page, `vignette ${v}`, g0, { minChange: 1 });
    const c = await pixel(ex.buf, 2, 2);
    check(`vignette ${v} darkens/lightens the corner`, v === "Dark" ? c[0] + c[1] + c[2] < 150 : c[0] + c[1] + c[2] > 600, JSON.stringify(c));
    await slider(page, "Vignette spread", 80);
    const ex2 = await exportImage(page);
    check(`vignette ${v} spread slider changes export`, (await diff(ex.buf, ex2.buf)).mean > 0.5);
  }
  await seg(sec, "None", "Vignette");
  void base;
  await page.close();
};

/* -------------------------------------------------------------- canvas */
groups.canvas = async () => {
  const page = await newPage({ viewport: { width: 1600, height: 1600 } });
  await freshApp(page);
  await openPost(page, POSTS.photo1);
  await previewMode(page, "Fit");
  const sec = await section(page, "Canvas & padding");
  const base = await exportImage(page);
  for (const p of [0, 120]) {
    await slider(page, "Padding", p);
    const ex = await exportImage(page, { name: `canvas-pad-${p}.png` });
    const card = await page.locator("[data-stage] [data-card]").evaluate((e) => e.offsetWidth);
    check(`padding ${p}: export width == card + 2*pad`, Math.abs(ex.w - (card + 2 * p)) <= 1, `${ex.w} vs ${card + 2 * p}`);
  }
  await slider(page, "Padding", 46);
  void base;
  await seg(sec, "Aspect ratio");
  const ratios = await sec.locator(".grid button").allTextContents();
  check("7 aspect ratios", ratios.length === 7, ratios.join(","));
  const shots = [];
  for (const r of ratios) {
    await sec.getByRole("button", { name: r, exact: true }).click();
    await page.waitForTimeout(200);
    const ex = await exportImage(page, { name: `canvas-ratio-${r.replace(/\W+/g, "_")}.png` });
    shots.push(ex.buf);
    const [a, b] = r.split(" ")[0].split(":").map(Number);
    check(`ratio ${r}: export aspect`, Math.abs(ex.w / ex.h - a / b) < 0.01, `${ex.w}x${ex.h}`);
    const shot = await stageShot(page);
    const d = await cmpPreview(`ratio ${r}`, shot, ex.buf);
    if (d) check(`ratio ${r}: export matches preview`, d.mean < 2.5, JSON.stringify(d));
  }
  save("canvas-ratios-sheet.png", await sheet(shots, 300, 4));
  await seg(sec, "Custom");
  await page.getByLabel("Canvas width").fill("1200");
  await page.getByLabel("Canvas height").fill("630");
  await page.waitForTimeout(200);
  const cu = await exportImage(page, { name: "canvas-custom-1200x630.png" });
  check("custom 1200×630", cu.w === 1200 && cu.h === 630, `${cu.w}x${cu.h}`);
  // typing a new value digit by digit must not get clamped mid-typing
  await page.getByLabel("Canvas width").fill("");
  await page.getByLabel("Canvas width").pressSequentially("800", { delay: 50 });
  await page.waitForTimeout(200);
  check("typing custom width digit-by-digit", (await page.getByLabel("Canvas width").inputValue()) === "800", await page.getByLabel("Canvas width").inputValue());

  // long post in 1:1 must scale and warn, never crop
  await openPost(page, POSTS.long6451);
  await seg(sec, "Aspect ratio");
  await sec.getByRole("button", { name: "1:1", exact: true }).click();
  await page.waitForTimeout(400);
  const warn = await page.getByTestId("banner-warn").first().textContent().catch(() => "");
  check("long post in 1:1 shows scale warning", /scaled to \d+%/.test(warn), warn);
  const ex = await exportImage(page, { name: "canvas-long-1x1.png" });
  check("long post 1:1 export is square", ex.w === ex.h, `${ex.w}x${ex.h}`);
  const box = await page.evaluate(() => {
    const st = document.querySelector("[data-stage]").getBoundingClientRect();
    const c = document.querySelector("[data-stage] [data-card]").getBoundingClientRect();
    return { top: c.top - st.top, bottom: st.bottom - c.bottom, left: c.left - st.left, right: st.right - c.right };
  });
  check("long post 1:1 card fully inside canvas", Object.values(box).every((v) => v >= -0.5), JSON.stringify(box));
  await seg(sec, "Auto");
  await page.close();
};

/* ---------------------------------------------------------------- card */
groups.card = async () => {
  const page = await newPage({ viewport: { width: 1600, height: 1600 } });
  await freshApp(page);
  await openPost(page, POSTS.photo2);
  await previewMode(page, "100%");
  const sec = await section(page, "Card style");
  const card = page.locator("[data-stage] [data-card]");
  const base = await exportImage(page, { name: "card-base.png" });

  // fonts
  const fonts = await sec.locator("select option").evaluateAll((o) => o.map((x) => [x.value, x.textContent]));
  check("11 fonts", fonts.length === 11, String(fonts.length));
  const fshots = [];
  for (const [v, label] of fonts) {
    await sec.locator("select").selectOption(v);
    await page.waitForTimeout(300);
    await page.evaluate(() => document.fonts.ready);
    const fam = await page.locator("[data-frame-stack]").evaluate((e) => getComputedStyle(e).fontFamily.split(",")[0].replace(/"/g, ""));
    const loaded = await page.evaluate((f) => document.fonts.check(`16px "${f}"`, "Hello"), fam);
    const faces = await page.evaluate((f) => [...document.fonts].filter((x) => x.family.replace(/"/g, "") === f && x.status === "loaded").length, fam);
    check(`font ${label}: loaded`, loaded && faces > 0, `${fam} faces=${faces}`);
    const ex = await visualCheck(page, `font ${label}`, v === "inter" ? null : base, { name: `card-font-${v}.png` });
    fshots.push(await crop(ex.buf, 0, 0, ex.w, Math.min(ex.h, 260)));
  }
  save("card-fonts-sheet.png", await sheet(fshots, 400, 3));
  await sec.locator("select").selectOption("inter");

  // radius
  for (const [lab, r] of [["Sharp", 0], ["Round", 32], ["Smooth", 16]]) {
    await seg(sec, lab, "Border radius");
    const got = await card.evaluate((e) => getComputedStyle(e).borderTopLeftRadius);
    check(`radius preset ${lab}`, got === `${r}px`, got);
  }
  await setRange(page.getByLabel("Border radius", { exact: true }), 60);
  check("radius slider 60", (await card.evaluate((e) => getComputedStyle(e).borderTopLeftRadius)) === "60px");
  await visualCheck(page, "radius 60", base);
  await seg(sec, "Smooth", "Border radius");

  // border
  await slider(page, "Border width", 6);
  await color(page, "Border color", "#ff0000");
  await setRange(page.getByLabel("Border color opacity"), 100);
  for (const st of ["Solid", "Dashed", "Dotted", "Double"]) {
    await seg(sec, st);
    const got = await card.evaluate((e) => getComputedStyle(e).borderTopStyle);
    check(`border style ${st}`, got === st.toLowerCase(), got);
    await visualCheck(page, `border ${st}`, base);
  }
  await seg(sec, "Solid");
  await slider(page, "Border width", 0);

  // shadow
  const shShots = [];
  for (const style of ["None", "Spread", "Hug"]) {
    await seg(sec, style, "Shadow");
    const ints = style === "None" ? [null] : ["Low", "Med", "High"];
    for (const i of ints) {
      if (i) await seg(sec, i);
      const ex = await visualCheck(page, `shadow ${style} ${i ?? ""}`, null);
      shShots.push(ex.buf);
    }
  }
  save("card-shadows-sheet.png", await sheet(shShots, 300, 4));
  await seg(sec, "Spread", "Shadow");
  await seg(sec, "High");
  await slider(page, "Light source X", 60);
  await slider(page, "Light source Y", -60);
  const lsx = await card.evaluate((e) => getComputedStyle(e).boxShadow);
  check("light source offset applied", /60px -60px/.test(lsx), lsx);
  await visualCheck(page, "light source", base);
  await slider(page, "Light source X", 0);
  await slider(page, "Light source Y", 12);
  await seg(sec, "Med");

  // colors
  for (const [lab, val, prop] of [
    ["Background", "#ffee00", "background"],
    ["Foreground", "#ff0000", "foreground"],
    ["Secondary", "#00aa00", "secondary"],
    ["Accent (links)", "#aa00ff", "accent"],
    ["Dividers", "#0000ff", "divider"],
  ]) {
    await color(page, lab, val);
    const s = await settings(page);
    check(`color ${lab} stored`, s.colors[prop].startsWith("rgba(" + parseInt(val.slice(1, 3), 16)), s.colors[prop]);
    await visualCheck(page, `color ${lab}`, base);
  }
  await setRange(page.getByLabel("Background opacity"), 40);
  const bgA = await card.evaluate((e) => getComputedStyle(e).backgroundColor);
  check("background alpha slider", /0\.4\)/.test(bgA), bgA);
  await page.getByRole("button", { name: "Reset all styling" }).click();
  await previewMode(page, "100%");

  // glass
  await section(page, "Card style");
  await setRange(page.getByLabel("Background opacity"), 35);
  const noGlass = await exportImage(page);
  await toggle(page, "Glass (backdrop blur)", true);
  await slider(page, "Blur", 40);
  // Glass is a blurred backdrop copy inside the card (backdrop-filter does not export correctly)
  const bf = await card.evaluate((e) => [...e.querySelectorAll("div[aria-hidden] > div")].map((d) => getComputedStyle(d).filter).join(" "));
  check("glass renders a blurred backdrop layer", /blur\(40px\)/.test(bf), bf);
  // put a pattern behind so blur is visible
  await section(page, "Backdrop");
  await seg(page.locator("section").filter({ has: page.getByRole("button", { name: "Backdrop", exact: true }) }), "Stripes", "Pattern");
  await slider(page, "Pattern intensity", 100);
  await color(page, "Pattern color", "#000000");
  await toggle(page, "Glass (backdrop blur)", false);
  const stripesNoGlass = await exportImage(page, { name: "card-glass-off.png" });
  await toggle(page, "Glass (backdrop blur)", true);
  const g = await visualCheck(page, "glass blur", stripesNoGlass, { name: "card-glass-on.png" });
  void g;
  void noGlass;
  await page.close();
};

/* --------------------------------------------------------------- frame */
groups.frame = async () => {
  const page = await newPage({ viewport: { width: 1600, height: 1600 } });
  await freshApp(page);
  await openPost(page, POSTS.photo1);
  await previewMode(page, "100%");
  const sec = await section(page, "Frame");
  const base = await exportImage(page);
  const shots = [];
  for (const f of ["macOS", "Windows", "Safari", "Card", "Stack", "None"]) {
    await sec.getByRole("button", { name: f, exact: true }).click();
    const ex = await visualCheck(page, `frame ${f}`, f === "None" ? null : base, { name: `frame-${f}.png` });
    shots.push(ex.buf);
    if (["macOS", "Windows", "Safari"].includes(f)) check(`frame ${f}: title shows handle`, (await page.locator("[data-stage]").innerText()).includes("x.com/akaworldwide") || (await page.locator("[data-stage]").innerText()).includes("x.com/"));
  }
  save("frames-sheet.png", await sheet(shots, 360, 3));
  // frames with a border + dark theme
  await section(page, "Themes");
  await page.getByTitle("X Dark", { exact: true }).click();
  const dshots = [];
  for (const f of ["macOS", "Windows", "Safari", "Card", "Stack"]) {
    await sec.getByRole("button", { name: f, exact: true }).click();
    const ex = await visualCheck(page, `frame ${f} (X Dark)`, null, { name: `frame-dark-${f}.png` });
    dshots.push(ex.buf);
  }
  save("frames-dark-sheet.png", await sheet(dshots, 360, 3));
  await page.close();
};

/* ----------------------------------------------------------- transform */
groups.transform = async () => {
  const page = await newPage({ viewport: { width: 1600, height: 1800 } });
  await freshApp(page);
  await openPost(page, POSTS.photo1);
  await previewMode(page, "100%");
  await section(page, "Transform");
  const base = await exportImage(page);
  const shots = [];
  for (const [lab, v] of [["Zoom", 1.5], ["Zoom", 0.6], ["Rotation", 12], ["Rotation", -45], ["3D tilt X", 20], ["3D tilt Y", -25]]) {
    await slider(page, lab, v);
    const ex = await visualCheck(page, `${lab} ${v}`, base, { name: `transform-${lab.replace(/\W+/g, "")}-${v}.png` });
    shots.push(ex.buf);
    const box = await page.evaluate(() => {
      const st = document.querySelector("[data-stage]").getBoundingClientRect();
      const c = document.querySelector("[data-stage] [data-card]").getBoundingClientRect();
      return { top: c.top - st.top, bottom: st.bottom - c.bottom, left: c.left - st.left, right: st.right - c.right };
    });
    check(`${lab} ${v}: card not clipped by canvas`, Object.values(box).every((x) => x >= -1), JSON.stringify(box));
    await page.getByRole("button", { name: "Reset transform" }).click();
  }
  await slider(page, "Rotation", 8);
  await slider(page, "3D tilt X", 15);
  await slider(page, "3D tilt Y", 15);
  const combo = await visualCheck(page, "rotate+tilt combo", base, { name: "transform-combo.png" });
  shots.push(combo.buf);
  save("transform-sheet.png", await sheet(shots, 360, 4));
  await page.getByRole("button", { name: "Reset transform" }).click();
  // glass (Deep Sea: glass + dots pattern) under zoom / rotation, and the Card frame's frosted rim
  await section(page, "Themes");
  await page.getByTitle("Deep Sea", { exact: true }).click();
  const gshots = [];
  for (const [lab, v] of [["Zoom", 1], ["Zoom", 1.4], ["Rotation", 10]]) {
    await slider(page, lab, v);
    gshots.push((await visualCheck(page, `glass theme ${lab} ${v}`, null, { name: `transform-glass-${lab}-${v}.png` })).buf);
  }
  await page.getByRole("button", { name: "Reset transform" }).click();
  await (await section(page, "Frame")).getByRole("button", { name: "Card", exact: true }).click();
  gshots.push((await visualCheck(page, "glass theme + Card frame", null, { name: "transform-glass-cardframe.png" })).buf);
  await (await section(page, "Frame")).getByRole("button", { name: "macOS", exact: true }).click();
  gshots.push((await visualCheck(page, "glass theme + macOS frame", null, { name: "transform-glass-macos.png" })).buf);
  save("transform-glass-sheet.png", await sheet(gshots, 400, 3));
  await (await section(page, "Frame")).getByRole("button", { name: "None", exact: true }).click();
  const s = await settings(page);
  check("Reset transform", s.transform.zoom === 1 && s.transform.rotate === 0 && s.transform.tiltX === 0 && s.transform.tiltY === 0, JSON.stringify(s.transform));
  await page.close();
};

/* -------------------------------------------------------------- export */
groups.export = async () => {
  const page = await newPage({ viewport: { width: 1600, height: 1200 } });
  await freshApp(page);
  await openPost(page, POSTS.photo3);
  const css = await page.locator("[data-stage]").evaluate((e) => ({ w: e.offsetWidth, h: e.offsetHeight }));
  const magic = { PNG: "89504e47", JPEG: "ffd8ff", WebP: "52494646" };
  for (const f of ["PNG", "JPEG", "WebP"]) {
    for (const sc of [1, 1.5, 3, 4.5]) {
      const ex = await exportImage(page, { format: f, scale: sc });
      const head = ex.buf.subarray(0, 4).toString("hex");
      const ew = Math.floor(css.w * sc);
      const eh = Math.floor(css.h * sc);
      const ext = { PNG: "png", JPEG: "jpg", WebP: "webp" }[f];
      check(`${f} ${sc}×: format + ${ew}×${eh}`, head.startsWith(magic[f]) && ex.w === ew && ex.h === eh && ex.uiSize.startsWith(`${ew} × ${eh}`), `${head} ${ex.w}x${ex.h} ui="${ex.uiSize}" ${ex.buf.length}B`);
      check(`${f} ${sc}×: filename`, ex.suggested === `pinchtoptacy-${POSTS.photo3}.${ext}` || ex.suggested.endsWith(`-${POSTS.photo3}.${ext}`), ex.suggested);
      if (sc === 3) save(`export-${f}-3x.${ext}`, ex.buf);
    }
  }
  await seg(page.locator("main"), "PNG");
  // huge post: auto scale-down
  await openPost(page, POSTS.long6451);
  const ex = await exportImage(page, { scale: 4.5, name: "export-long-4.5x.png" });
  const lc = await page.locator("[data-stage]").evaluate((e) => ({ w: e.offsetWidth, h: e.offsetHeight }));
  check("huge post 4.5×: scaled down within 16384px", ex.h <= 16384 && ex.w * ex.h <= 268435456 && ex.h > lc.h * 1.5, `${ex.w}x${ex.h} css ${lc.w}x${lc.h}`);
  check("huge post 4.5×: warning toast", /Scale lowered/.test(ex.toast), ex.toast);
  check("huge post 4.5×: UI size shows limit", /limit/.test(ex.uiSize), ex.uiSize);
  const bottom = await crop(ex.buf, 0, ex.h - 900, ex.w, 900);
  save("export-long-4.5x-bottom.png", bottom);
  await seg(page.locator("main"), "1.5×");

  // copy PNG
  await openPost(page, POSTS.short);
  await page.getByRole("button", { name: "Copy PNG" }).click();
  const toast = await page.getByTestId("toast").textContent({ timeout: 60_000 });
  const clip = await page.evaluate(async () => {
    const items = await navigator.clipboard.read();
    for (const it of items)
      if (it.types.includes("image/png")) {
        const b = await it.getType("image/png");
        const u = new Uint8Array(await b.arrayBuffer());
        let s = "";
        for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
        return btoa(s);
      }
    return null;
  });
  check("Copy PNG toast", /Copied/.test(toast), toast);
  if (clip) {
    const cb = Buffer.from(clip, "base64");
    const info = await imgInfo(cb);
    const c2 = await page.locator("[data-stage]").evaluate((e) => ({ w: e.offsetWidth, h: e.offsetHeight }));
    check("clipboard holds PNG of the card", info.w === Math.floor(c2.w * 1.5) && info.h === Math.floor(c2.h * 1.5), `${info.w}x${info.h}`);
    save("export-clipboard.png", cb);
  } else check("clipboard holds PNG", false, "no image/png item");

  // toast dismiss
  await page.getByRole("button", { name: "Dismiss" }).click();
  check("toast dismiss", (await page.getByTestId("toast").count()) === 0);
  // buttons disabled while busy
  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download", exact: true }).click();
  const busyDisabled = await page.getByRole("button", { name: "Copy PNG" }).isDisabled();
  await dl;
  note(`buttons disabled while rendering: ${busyDisabled}`);
  await page.close();
};

/* --------------------------------------------------------------- split */
groups.split = async () => {
  const page = await newPage({ viewport: { width: 1600, height: 1200 } });
  await freshApp(page);
  const runSplit = async (id, label, opts = {}) => {
    await openPost(page, id);
    const sec = await section(page, "Split export");
    if (opts.mode === "height") {
      await seg(sec, "Max height");
      await slider(page, "Max page height", opts.maxHeight);
    } else {
      await seg(sec, "Page ratio");
      await sec.getByRole("button", { name: opts.ratio ?? "4:5", exact: true }).click();
    }
    await seg(page.locator("main"), `${opts.scale ?? 1}×`);
    const [d] = await Promise.all([page.waitForEvent("download", { timeout: 300_000 }), page.getByRole("button", { name: "Split into images" }).click()]);
    const buf = readFileSync(await d.path());
    const toast = await page.getByTestId("toast").textContent({ timeout: 60_000 }).catch(() => "");
    let pages;
    if (d.suggestedFilename().endsWith(".zip")) {
      const files = unzipSync(new Uint8Array(buf));
      pages = Object.keys(files).sort().map((k) => ({ name: k, buf: Buffer.from(files[k]) }));
    } else pages = [{ name: d.suggestedFilename(), buf }];
    const infos = [];
    for (const p of pages) infos.push({ ...p, ...(await imgInfo(p.buf)) });
    const n = Number(toast.match(/Exported (\d+) page/)?.[1] ?? 0);
    check(`split ${label}: page count matches toast (${infos.length})`, n === infos.length, toast);
    check(`split ${label}: filenames numbered`, infos.every((p, i) => p.name.includes(`${String(i + 1).padStart(2, "0")}of${String(infos.length).padStart(2, "0")}`)), infos.map((p) => p.name).join(","));
    if (opts.mode !== "height") {
      const [a, b] = (opts.ratio ?? "4:5").split(":").map(Number);
      check(`split ${label}: every page ${a}:${b}`, infos.every((p) => Math.abs(p.w / p.h - a / b) < 0.01 && p.w === infos[0].w && p.h === infos[0].h), infos.map((p) => `${p.w}x${p.h}`).join(" "));
    } else {
      check(`split ${label}: every page <= max height`, infos.every((p) => p.h <= opts.maxHeight * (opts.scale ?? 1) + 1), infos.map((p) => `${p.w}x${p.h}`).join(" "));
    }
    if (opts.allowForced) check(`split ${label}: block taller than a page is reported`, /had to be cut/.test(toast), toast);
    else check(`split ${label}: no forced cut`, !/had to be cut/.test(toast), toast);
    const dir = join(OUT, `split-${label}`);
    mkdirSync(dir, { recursive: true });
    for (const p of infos) writeFileSync(join(dir, p.name), p.buf);
    save(`split-${label}-sheet.png`, await sheet(infos.map((p) => p.buf), 340, Math.min(6, infos.length)));
    // edge strips for "no line cut" inspection
    const strips = [];
    for (const p of infos) {
      strips.push(await crop(p.buf, 0, 0, p.w, Math.round(p.h * 0.12)));
      strips.push(await crop(p.buf, 0, Math.round(p.h * 0.88), p.w, Math.round(p.h * 0.12)));
    }
    save(`split-${label}-edges.png`, await sheet(strips, 540, 2));
    save(`split-${label}-last-bottom.png`, await crop(infos[infos.length - 1].buf, 0, Math.round(infos[infos.length - 1].h * 0.6), infos[0].w, Math.round(infos[infos.length - 1].h * 0.4)));
    return infos;
  };
  const a = await runSplit(POSTS.long6451, "long6451-4x5", { ratio: "4:5" });
  check("split long6451: several pages", a.length >= 4, String(a.length));
  await runSplit(POSTS.longQuoteLong, "longquote-1x1", { ratio: "1:1" });
  await runSplit(POSTS.longVideo, "longvideo-h1200", { mode: "height", maxHeight: 1200 });
  await runSplit(POSTS.hebrewLong, "hebrew-9x16", { ratio: "9:16", scale: 1.5 });
  const single = await runSplit(POSTS.short, "short", { ratio: "4:5" });
  check("split short post: single file", single.length === 1);
  // split with a frame + theme
  await section(page, "Themes");
  await page.getByTitle("Harbor", { exact: true }).click();
  await (await section(page, "Frame")).getByRole("button", { name: "macOS", exact: true }).click();
  await runSplit(POSTS.long2, "long2-macos-harbor", { ratio: "4:5" });
  await (await section(page, "Frame")).getByRole("button", { name: "Stack", exact: true }).click();
  // 3:2 pages are shorter than the post's diagrams, so one image must be cut (and the user warned).
  await runSplit(POSTS.longLinks, "longlinks-stack", { ratio: "3:2", allowForced: true });
  await page.close();
};

/* ------------------------------------------------------------------ ui */
groups.ui = async () => {
  const page = await newPage({ viewport: { width: 1440, height: 900 } });
  await freshApp(page, `/?id=${POSTS.long6451}`);
  await waitLoaded(page);
  // preview modes
  const cw = await page.locator("[data-stage]").evaluate((e) => e.offsetWidth);
  const outer = () => page.locator("[data-stage]").evaluate((e) => e.parentElement.parentElement.getBoundingClientRect());
  await previewMode(page, "Width");
  const w = await outer();
  const main = await page.locator("main > div.relative").evaluate((e) => ({ w: e.clientWidth, h: e.clientHeight }));
  check("preview Width fits width", w.width <= main.w && w.width >= Math.min(cw, main.w - 48) - 2, `${w.width} in ${main.w}`);
  await previewMode(page, "Fit");
  const f = await outer();
  check("preview Fit fits both", f.width <= main.w && f.height <= main.h, `${f.width}x${f.height} in ${main.w}x${main.h}`);
  await previewMode(page, "100%");
  const a = await outer();
  check("preview 100% is actual size", Math.abs(a.width - cw) < 1, `${a.width} vs ${cw}`);
  const pct = await page.getByText(/Preview \d+%/).textContent();
  check("preview % label", /Preview 100%/.test(pct), pct);
  await page.screenshot({ path: join(OUT, "ui-desktop-100.png") });
  await previewMode(page, "Width");

  // dark UI
  await page.getByTitle("Toggle dark mode").click();
  const isDark = await page.evaluate(() => document.documentElement.classList.contains("dark"));
  const bodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  check("dark UI toggle", isDark && bodyBg === "rgb(11, 13, 16)", bodyBg);
  for (const s of ["Backdrop", "Canvas & padding", "Card style"]) await section(page, s);
  await page.screenshot({ path: join(OUT, "ui-dark.png") });
  await page.reload();
  await waitLoaded(page);
  check("dark UI persists", await page.evaluate(() => document.documentElement.classList.contains("dark")));
  // contrast of sidebar labels in dark
  const lowContrast = await page.evaluate(() => {
    const bad = [];
    for (const el of document.querySelectorAll("aside span, aside button, aside label, aside p")) {
      const c = getComputedStyle(el).color.match(/[\d.]+/g).map(Number);
      if (!el.textContent.trim() || el.children.length) continue;
      const l = (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
      if (l < 0.3) bad.push(el.textContent.trim().slice(0, 20));
    }
    return bad;
  });
  check("dark UI: no dark-on-dark sidebar text", lowContrast.length === 0, lowContrast.slice(0, 10).join(" | "));
  await page.getByTitle("Toggle dark mode").click();

  // section collapse persists
  await page.getByRole("button", { name: "Themes", exact: true }).click();
  await page.reload();
  await waitLoaded(page);
  check("section collapse persists", (await page.getByRole("button", { name: "Themes", exact: true }).getAttribute("aria-expanded")) === "false");
  await page.getByRole("button", { name: "Themes", exact: true }).click();

  // reset all styling
  await section(page, "Card style");
  await slider(page, "Border width", 5);
  await page.getByRole("button", { name: "Reset all styling" }).click();
  const s = await settings(page);
  check("Reset all styling", s.border.width === 0 && s.backdrop.type === "gradient", JSON.stringify(s.border));
  await page.close();
};

/* -------------------------------------------------------------- mobile */
groups.mobile = async () => {
  const page = await newPage({ viewport: { width: 390, height: 844 }, mobile: true });
  await freshApp(page, `/?id=${POSTS.photo3}`);
  await waitLoaded(page);
  const overflow = () => page.evaluate(() => ({ doc: document.documentElement.scrollWidth, vw: window.innerWidth }));
  let o = await overflow();
  check("mobile: no horizontal page overflow (preview)", o.doc <= o.vw, JSON.stringify(o));
  await page.screenshot({ path: join(OUT, "mobile-preview.png") });
  // toolbar buttons reachable
  for (const b of ["Download", "Copy PNG", "Split into images"]) {
    const bb = await page.getByRole("button", { name: b, exact: true }).boundingBox();
    check(`mobile: "${b}" visible within viewport`, !!bb && bb.x >= 0 && bb.x + bb.width <= 390, JSON.stringify(bb));
  }
  const ex = await exportImage(page, { scale: 1 });
  check("mobile: download works", ex.w > 0, `${ex.w}x${ex.h}`);
  await page.getByRole("button", { name: "Style", exact: true }).click();
  const sections = ["Post content", "Display", "Themes", "Backdrop", "Canvas & padding", "Card style", "Frame", "Transform", "Split export"];
  let i = 0;
  for (const s of sections) {
    const sec = await section(page, s);
    if (s === "Backdrop") await seg(sec, "Solid");
    if (s === "Canvas & padding") await seg(sec, "Custom");
    if (s === "Card style") await slider(page, "Border width", 2);
    await sec.scrollIntoViewIfNeeded();
    o = await overflow();
    const wide = await sec.evaluate((el) => {
      const bad = [];
      for (const c of el.querySelectorAll("button, input, select, label")) {
        const r = c.getBoundingClientRect();
        if (r.width && (r.right > window.innerWidth + 0.5 || r.left < -0.5)) bad.push(`${c.tagName}:${(c.textContent || c.getAttribute("aria-label") || "").trim().slice(0, 20)}@${Math.round(r.right)}`);
      }
      return bad;
    });
    check(`mobile: section "${s}" fits 390px`, o.doc <= o.vw && wide.length === 0, wide.slice(0, 6).join(", ") || JSON.stringify(o));
    await sec.screenshot({ path: join(OUT, `mobile-section-${String(++i).padStart(2, "0")}-${s.replace(/\W+/g, "_")}.png`) });
  }
  // touch: custom theme delete must be reachable without hover
  await section(page, "Themes");
  await page.getByPlaceholder("Theme name").fill("Mobile T");
  await page.getByRole("button", { name: "Save current" }).click();
  const del = page.getByRole("button", { name: "Delete Mobile T" });
  check("mobile: custom theme delete reachable without hover", await del.isVisible());
  // the change shows in preview tab
  await page.getByRole("button", { name: "Preview & export", exact: true }).click();
  await page.screenshot({ path: join(OUT, "mobile-preview-after.png") });
  await page.close();
};

/* ================================================================== run */

const order = ["api", "input", "posts", "display", "edit", "themes", "backdrop", "canvas", "card", "frame", "transform", "export", "split", "ui", "mobile"];
const t0 = Date.now();
for (const g of order) {
  if (only && !only.includes(g)) continue;
  group = g;
  console.log(`\n=== ${g} ===`);
  const tg = Date.now();
  try {
    await groups[g]();
  } catch (e) {
    check("group crashed", false, e.stack?.split("\n").slice(0, 4).join(" | ") ?? String(e));
  }
  console.log(`--- ${g} took ${((Date.now() - tg) / 1000).toFixed(1)}s`);
}
group = "global";
check("no console errors / page errors", consoleErrors.length === 0, consoleErrors.slice(0, 8).map((e) => `[${e.group}] ${e.text.slice(0, 160)}`).join(" || "));
check("no failed network requests", failedRequests.length === 0, failedRequests.slice(0, 8).map((e) => `[${e.group}] ${e.url.slice(0, 120)} ${e.error}`).join(" || "));
await browser.close();

const failed = results.filter((r) => !r.ok);
writeFileSync(join(OUT, "results.json"), JSON.stringify({ base: BASE, at: new Date().toISOString(), seconds: (Date.now() - t0) / 1000, total: results.length, failed: failed.length, results, consoleErrors, failedRequests }, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} checks passed in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
for (const f of failed) console.log(`  FAIL [${f.group}] ${f.name} :: ${f.detail}`);
process.exit(failed.length ? 1 : 0);
