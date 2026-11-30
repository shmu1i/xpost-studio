// End-to-end checks for the Compose app at a 390x844 touch viewport.
// Usage: BASE_URL=http://localhost:8090 node scripts/app-e2e.mjs [group,...]
// Groups: posts quotes controls ui export split taps share (share target + Share button) contrast forcedark frames edit draft draw uidark qa
//   completeness (long posts: every line of text in every export path). Output: test-output/e2e (screenshots, exports, results.json).
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PHONE, cmd, exportOnce, findChrome, markTestExports, openApp, waitPost, waitXps, xps } from "./app-test.mjs";

const BASE = (process.env.BASE_URL ?? "http://localhost:8090").replace(/\/$/, "");
const READY_BUTTON_Y = 690; // "Ready — tap to share" in the ready sheet at 390x844

const OUT = process.env.OUT ?? join(process.cwd(), "test-output", "e2e");
process.env.OUT = OUT;
mkdirSync(OUT, { recursive: true });
const only = process.argv[2]?.split(",");
const want = (g) => !only || only.includes(g);
const results = [];
const check = (group, name, ok, detail = "") => {
  results.push({ group, name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} [${group}] ${name}${detail ? " :: " + (typeof detail === "string" ? detail : JSON.stringify(detail)) : ""}`);
};

const POSTS = {
  short: "20", long: "2015883857489522876", hebrew: "2127055083405779211", photos: "2126562531678322893", video: "2126416975677292624",
  quotes: "2126958980073480231", ancestors: "2124983125864489152", thread: "1925927309380321640", article: "2069465879696576844",
  articleLarge: "2064724789952958663", poll: "1604617643973124097",
};

function meta(files) {
  return execFileSync("python3", ["-I", join(process.cwd(), "scripts/inspect_meta.py"), ...files]).toString().trim().split("\n").map((l) => JSON.parse(l));
}
function decode(files) {
  const out = execFileSync("./gradlew", ["-q", ":watermark:wm", `--args=decode ${files.join(" ")}`], { cwd: process.cwd() }).toString();
  return files.map((f) => { const line = out.split("\n").find((l) => l.startsWith(f)) ?? ""; const m = /exportId=([A-Za-z0-9_-]{12})/.exec(line); return m ? m[1] : null; });
}
const shot = (page, name) => page.screenshot({ path: join(OUT, name + ".png") });
const env = async (page) => { await cmd(page, "env"); return JSON.parse(await xps(page, "env")); };
const UAS = {
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
  windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0",
  android: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
  ios: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
};
const py = (code, ...args) => execFileSync("python3", ["-I", "-c", code, ...args]).toString().trim();

const browser = await chromium.launch({ executablePath: findChrome(), headless: true, args: ["--enable-precise-memory-info", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
try {
  const { page, external } = await openApp(browser, "/");
  await waitXps(page, "appReadyMs");

  if (want("posts")) for (const [kind, id] of Object.entries(POSTS)) {
    await page.evaluate(() => { window.__xps.postId = undefined; });
    await cmd(page, `load:${id}`);
    await waitPost(page, id);
    await shot(page, `post-${kind}`);
    await cmd(page, "state");
    const st = JSON.parse(await xps(page, "state"));
    check("posts", `${kind} renders with auto style`, st.look === "auto" && st.contrast >= 4.5, st);
  }
  check("posts", "no third-party requests", external.length === 0, external.slice(0, 5));

  if (want("quotes")) {
    await page.evaluate(() => { window.__xps.postId = undefined; });
    await cmd(page, `load:${POSTS.quotes}`);
    await waitPost(page, POSTS.quotes);
    await cmd(page, "state");
    const before = JSON.parse(await xps(page, "state"));
    await cmd(page, "quotes:all");
    await page.waitForTimeout(1500);
    await cmd(page, "state");
    const after = JSON.parse(await xps(page, "state"));
    check("quotes", "show all quotes refetches deeper", after.quoteDepth === 10 && after.quoteLevels > before.quoteLevels, { before, after });
    await shot(page, "quotes-all");
    const e = await exportOnce(page, "png", 1);
    check("quotes", "deep chain exports", e.files?.length === 1, `${e.width}x${e.height}`);
  }

  if (want("controls")) {
    await page.evaluate(() => { window.__xps.postId = undefined; });
    await cmd(page, `load:${POSTS.photos}`);
    await waitPost(page, POSTS.photos);
    const base = await exportOnce(page, "png", 1);
    const variants = {
      themeNightfall: { theme: "nightfall" }, themePaper: { theme: "paper" }, wallpaperAurora: { wallpaper: "aurora-night" }, wallpaperWaves: { wallpaper: "waves-dune" },
      solid: { solid: 4280295456 }, gradient: { gradient: [4291611852, 4294952660] }, toneDark: { tone: "Dark" }, toneGlass: { theme: "aurora", tone: "Glass" },
      radius0: { radius: 0 }, shadow0: { shadow: 0 }, grain: { grain: 1 }, vignette: { vignette: 1 }, border: { border: 1 },
      fontBig: { fontSize: 26 }, cardWide: { cardWidth: 720 }, padding: { padding: 100 },
      sizeSquare: { size: "Square" }, sizePortrait: { size: "Portrait" }, sizeStory: { size: "Story" }, sizeWide: { size: "Wide" }, sizeBanner: { size: "Banner" },
      noMetrics: { show: { likes: false, views: false, replies: false, reposts: false, bookmarks: false } }, noMedia: { show: { media: false } },
      noDate: { show: { date: false } }, noLogo: { show: { xLogo: false, verified: false } }, noQuotes: { show: { quotes: false } },
      fontRubik: { font: "rubik" }, fontSerif: { font: "serif" }, fontMono: { font: "mono" }, outlineThick: { border: 1, window: "none" },
      zoom: { zoom: 1.5 }, rotate: { rotate: 12 }, tilt: { tiltX: 15, tiltY: -12 }, windowNone: { window: "none" }, windowMac: { window: "mac" },
    };
    for (const [name, p] of Object.entries(variants)) {
      await cmd(page, "prefs:" + JSON.stringify(p));
      await page.waitForTimeout(300);
      await shot(page, `control-${name}`);
      const e = await exportOnce(page, "png", 1);
      const r = e.width && e.height ? e.width / e.height : 0;
      const expect = { sizeSquare: 1, sizePortrait: 0.8, sizeStory: 9 / 16, sizeWide: 16 / 9, sizeBanner: 3 }[name];
      const changed = e.bytes !== base.bytes || e.width !== base.width || e.height !== base.height;
      check("controls", name, changed && (!expect || Math.abs(r - expect) < 0.01), `${e.width}x${e.height}`);
    }
    await cmd(page, "reset");
    // Content toggles that depend on the post: ancestors count, thread mode + exclusions.
    await page.evaluate(() => { window.__xps.postId = undefined; });
    await cmd(page, `load:${POSTS.ancestors}`);
    await waitPost(page, POSTS.ancestors);
    const all = await exportOnce(page, "png", 1);
    await cmd(page, "show:" + JSON.stringify({ ancestorCount: 1 }));
    const one = await exportOnce(page, "png", 1);
    await cmd(page, "show:" + JSON.stringify({ ancestors: false }));
    const none = await exportOnce(page, "png", 1);
    check("controls", "reply chain count + toggle", all.height > one.height && one.height > none.height, [all.height, one.height, none.height]);
    await cmd(page, "reset");
    await page.evaluate(() => { window.__xps.postId = undefined; });
    await cmd(page, `load:${POSTS.thread}`);
    await waitPost(page, POSTS.thread);
    const single = await exportOnce(page, "png", 1);
    await cmd(page, "show:" + JSON.stringify({ thread: true }));
    await shot(page, "thread-mode");
    const thread = await exportOnce(page, "png", 1);
    await cmd(page, "show:" + JSON.stringify({ thread: true, threadExcluded: ["1925927289029636536"] }));
    const excl = await exportOnce(page, "png", 1);
    check("controls", "thread mode + exclude item", thread.height > single.height && excl.height < thread.height, [single.height, thread.height, excl.height]);
    await cmd(page, "reset");
  }

  if (want("ui")) {
    await page.evaluate(() => { window.__xps.postId = undefined; });
    await cmd(page, `load:${POSTS.photos}`);
    await waitPost(page, POSTS.photos);
    await shot(page, "ui-basic");
    for (const [i, name] of ["look", "background", "card", "content", "size", "export"].entries()) {
      await cmd(page, `tab:${i}`);
      await page.waitForTimeout(700);
      await shot(page, `ui-customize-${name}`);
    }
    await cmd(page, "sheet:WhatToShow"); await page.waitForTimeout(600); await shot(page, "ui-what-to-show");
    await cmd(page, "sheet:About"); await page.waitForTimeout(600); await shot(page, "ui-about");
    await cmd(page, "sheet:None");
    await cmd(page, "prefs:" + JSON.stringify({ appTheme: "dark" })); await page.waitForTimeout(500); await shot(page, "ui-basic-dark");
    await cmd(page, "reset");
    await cmd(page, "home"); await page.waitForTimeout(600); await shot(page, "ui-home-recents");
    check("ui", "screens captured", true);
  }

  if (want("export")) {
    await page.evaluate(() => { window.__xps.postId = undefined; });
    await cmd(page, `load:${POSTS.hebrew}`);
    await waitPost(page, POSTS.hebrew);
    const rows = [];
    for (const fmt of ["png", "jpg", "webp"]) for (const scale of [1, 2, 3, 4.5]) {
      const e = await exportOnce(page, fmt, scale);
      if (!e.files?.length) { check("export", `${fmt} ${scale}x`, false, e); continue; }
      const m = meta(e.files)[0];
      rows.push({ fmt, scale, w: e.width, h: e.height, bytes: e.bytes, ms: e.timings.total, mainRender: e.timings.mainRender, stamp: e.stamp, file: e.files[0], meta: m });
    }
    const ids = decode(rows.map((r) => r.file));
    rows.forEach((r, i) => {
      const metaOk = r.meta.stamp === r.stamp && r.meta.software === "XPost Studio" && /x\.com\/.+\/status\/\d+/.test(r.meta.source ?? "");
      const wmOk = ids[i] === r.stamp.slice(4, 16);
      check("export", `${r.fmt} ${r.scale}x ${r.w}x${r.h}`, metaOk && wmOk, { ms: r.ms, mainRender: r.mainRender, kb: Math.round(r.bytes / 1024), meta: metaOk, watermark: ids[i] });
    });
    writeFileSync(join(OUT, "export-table.json"), JSON.stringify(rows.map(({ meta, ...r }) => r), null, 1));
    // Long post timing (the spike's 3.5 s blocking case).
    await page.evaluate(() => { window.__xps.postId = undefined; });
    await cmd(page, `load:${POSTS.long}`);
    await waitPost(page, POSTS.long);
    for (const s of [2, 3]) {
      const e = await exportOnce(page, "png", s);
      check("export", `long post ${s}x`, e.files?.length === 1 && e.timings.inkChecked > 0 && e.timings.inkMissing === 0 && e.timings.safeRetry === 0,
        { w: e.width, h: e.height, total: e.timings.total, mainRender: e.timings.mainRender, strips: e.timings.strips, inkChecked: e.timings.inkChecked, safeRetry: e.timings.safeRetry });
    }
    const big = POSTS.articleLarge;
    await page.evaluate(() => { window.__xps.postId = undefined; });
    await cmd(page, `load:${big}`);
    await waitPost(page, big);
    const e = await exportOnce(page, "jpg", 2);
    check("export", "large article 2x jpeg", e.files?.length === 1, { w: e.width, h: e.height, total: e.timings.total, mainRender: e.timings.mainRender, scale: e.scale });
  }

  if (want("split")) {
    await page.evaluate(() => { window.__xps.postId = undefined; });
    await cmd(page, `load:${POSTS.long}`);
    await waitPost(page, POSTS.long);
    const e = await exportOnce(page, "png", 2, true);
    check("split", "long post split into pages", e.pages > 1 && e.files?.length === 1 && e.files[0].endsWith(".zip"), { pages: e.pages, files: e.files });
    check("split", "every page passed the ink check the first time", e.timings?.inkChecked > 0 && e.timings.inkMissing === 0 && e.timings.safeRetry === 0, { inkChecked: e.timings?.inkChecked, inkMissing: e.timings?.inkMissing, safeRetry: e.timings?.safeRetry });
    if (e.files?.[0]?.endsWith(".zip")) {
      const dir = join(OUT, "split");
      mkdirSync(dir, { recursive: true });
      execFileSync("unzip", ["-o", "-q", e.files[0], "-d", dir]);
      const pages = execFileSync("ls", [dir]).toString().trim().split("\n").map((f) => join(dir, f));
      const ids = decode(pages);
      check("split", "every page carries metadata + watermark", ids.every((id) => id === e.exportId) && meta(pages).every((m) => m.stamp === e.stamp), ids);
    }
  }

  if (want("taps")) {
    // A first-time user: copy a link, tap "Paste link", tap "Save" — two taps, no reading.
    const { ctx, page: p3 } = await openApp(browser, "/");
    await waitXps(p3, "appReadyMs");
    await p3.evaluate(() => navigator.clipboard.writeText("https://x.com/jack/status/20"));
    await p3.waitForTimeout(500);
    // The "Paste link" button sits right under the link field (field 64dp, gap 14dp, button 60dp).
    const fieldBox = await (await p3.$("input.xps-input")).boundingBox();
    await p3.touchscreen.tap(195, fieldBox.y + fieldBox.height / 2 + 76);
    await waitPost(p3, "20");
    await shot(p3, "taps-after-paste");
    const dl = p3.waitForEvent("download", { timeout: 60_000 }).catch(() => null);
    await p3.touchscreen.tap(333, 804);
    const d = await dl;
    if (d) await d.saveAs(join(OUT, "taps-" + d.suggestedFilename()));
    check("taps", "paste + save in two taps", !!d, d?.suggestedFilename());
    // Native <input> overlay: typing a link and pressing Enter.
    await cmd(p3, "home"); await p3.waitForTimeout(500);
    const fb = await (await p3.$("input.xps-input")).boundingBox();
    await p3.touchscreen.tap(fb.x + 40, fb.y + fb.height / 2);
    await p3.keyboard.type("x.com/kann_news/status/2127055083405779211");
    const focused = await p3.evaluate(() => document.activeElement?.className);
    await p3.keyboard.press("Enter");
    await waitPost(p3, "2127055083405779211");
    check("taps", "typing into the native input + Enter opens the post", focused === "xps-input", focused);
    // Pasting a link opens it at once: into the field, and anywhere on the page (no field focused).
    await cmd(p3, "home"); await p3.waitForTimeout(500);
    await p3.evaluate(() => { window.__xps.postId = undefined; const el = document.querySelector("input.xps-input"); el.focus();
      const dt = new DataTransfer(); dt.setData("text", "https://x.com/jack/status/20"); el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true })); });
    await waitPost(p3, "20");
    check("taps", "pasting a link into the field opens it without Enter", true);
    await cmd(p3, "home"); await p3.waitForTimeout(500);
    await p3.evaluate(() => { window.__xps.postId = undefined; document.activeElement?.blur?.();
      const dt = new DataTransfer(); dt.setData("text", "look https://x.com/kann_news/status/2127055083405779211"); document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true })); });
    await waitPost(p3, "2127055083405779211");
    check("taps", "Ctrl+V anywhere on the home screen opens the link", true);
    await ctx.close();
  }

  if (want("share")) {
    const { ctx, page: p2 } = await openApp(browser, "/share?title=&text=" + encodeURIComponent("look at this https://x.com/jack/status/20?s=46") + "&url=");
    await waitPost(p2, "20");
    const url = p2.url();
    check("share", "share target opens the post", /\/\?id=20$/.test(url), url);
    await shot(p2, "share-target");
    await ctx.close();

    // The Share button. A context with stubs set before the app loads, and a counter on the export log.
    const host = new URL(BASE).host;
    const caption = `Post by @jack · clipped with ${host}\nhttps://x.com/jack/status/20\nhttps://${host}`;
    const SHARE_AT = [227, 804]; // Customize | Copy | Share | Save at 390 px (Save stays at the right, see "taps")
    async function shareContext(init, opts = {}) {
      const c = await browser.newContext({ ...PHONE, permissions: ["clipboard-read", "clipboard-write"], acceptDownloads: true, ...opts });
      await markTestExports(c);
      await c.addInitScript(init);
      const p = await c.newPage();
      p.on("pageerror", (e) => console.log("PAGEERROR", e.message));
      const posts = [];
      // fallback(), not continue(): the context's markTestExports route still adds the test headers.
      await p.route("**/api/exports", (r) => { if (r.request().method() === "POST") posts.push(Date.now()); return r.fallback(); });
      await p.goto(BASE + "/?id=20");
      await waitPost(p, "20");
      return { c, p, posts };
    }
    const waitPrepared = (p) => p.waitForFunction(() => window.__xps && window.__xps.prerender === "ready", null, { timeout: 90_000 });

    // 1. Native share sheet (Android, iOS, Windows, macOS, ChromeOS): navigator.share with the file + caption.
    {
      const { c, p, posts } = await shareContext(() => {
        window.__shares = [];
        Navigator.prototype.canShare = function (d) { return !!(d && (d.files || d.text || d.url)); };
        Navigator.prototype.share = function (d) {
          window.__shares.push({ at: performance.now(), title: d.title, text: d.text, url: d.url, files: (d.files || []).map((f) => ({ name: f.name, type: f.type, size: f.size })) });
          return Promise.resolve();
        };
      });
      await waitPrepared(p);
      await p.waitForTimeout(1500);
      check("share", "background pre-render logs no export", posts.length === 0, { posts: posts.length, prerenderMs: await xps(p, "prerenderMs") });
      await p.screenshot({ path: join(OUT, "share-row-light.png"), clip: { x: 0, y: 700, width: 390, height: 144 } });
      await shot(p, "share-editor-light");
      await cmd(p, "prefs:" + JSON.stringify({ appTheme: "dark" }));
      await p.waitForTimeout(600);
      await p.screenshot({ path: join(OUT, "share-row-dark.png"), clip: { x: 0, y: 700, width: 390, height: 144 } });
      await shot(p, "share-editor-dark");
      await cmd(p, "prefs:" + JSON.stringify({}));
      await waitPrepared(p);
      await p.waitForTimeout(800);
      await p.evaluate(() => navigator.clipboard.writeText("-"));
      const t0 = await p.evaluate(() => performance.now());
      await p.touchscreen.tap(...SHARE_AT);
      await p.waitForFunction(() => window.__shares.length > 0, null, { timeout: 30_000 });
      const e1 = await env(p);
      const s = (await p.evaluate(() => window.__shares))[0];
      const tapToSheet = Math.round(s.at - t0);
      const ex = JSON.parse(await xps(p, "export"));
      const f = s.files[0] ?? {};
      check("share", "Share opens the native sheet with one PNG of the export", s.files.length === 1 && f.type === "image/png" && /^jack-20\.png$/.test(f.name) && f.size === ex.bytes && f.size > 10_000,
        { file: f, exportBytes: ex.bytes, tapToSheetMs: tapToSheet, prepared: ex.timings.prepared, total: ex.timings.total });
      check("share", "caption: handle, runtime host, post link, site link (+ title)", s.text === caption && s.title === "Post by @jack", { text: s.text, title: s.title });
      check("share", "the pre-render made the share instant (no render after the tap)", ex.timings.prepared === 1 && tapToSheet < 4500, { tapToSheet, timings: ex.timings });
      const clip = await p.evaluate(() => navigator.clipboard.readText());
      check("share", "caption is also on the clipboard + toast says so", clip === caption && /Caption copied — paste it if the app doesn't add it/.test(e1.snackbar ?? ""), { clip, snackbar: e1.snackbar });
      check("share", "one share = exactly one export log row", posts.length === 1, posts.length);
      // A custom caption (Customize -> Export) and a second share: one more row, no more.
      await cmd(p, "prefs:" + JSON.stringify({ caption: "Look at this, via {domain}! {url}" }));
      await p.waitForTimeout(3000); // the toast (over the bottom row) is gone
      await p.touchscreen.tap(...SHARE_AT);
      await p.waitForFunction(() => window.__shares.length > 1, null, { timeout: 30_000 });
      const s2 = (await p.evaluate(() => window.__shares))[1];
      check("share", "custom caption template is used", s2.text === `Look at this, via ${host}! https://x.com/jack/status/20`, s2.text);
      check("share", "second share = second row (one per action)", posts.length === 2, posts.length);
      // Cancelling the share sheet is silent.
      await p.evaluate(() => { Navigator.prototype.share = () => Promise.reject(new DOMException("Share canceled", "AbortError")); });
      await cmd(p, "prefs:" + JSON.stringify({}));
      await p.waitForTimeout(3000); // the previous toast is gone
      await p.evaluate(() => { window.__xps.shareResult = undefined; });
      await p.touchscreen.tap(...SHARE_AT);
      await p.waitForFunction(() => window.__xps.shareResult !== undefined, null, { timeout: 30_000 });
      const e3 = await env(p);
      check("share", "cancelled share: no toast", (await xps(p, "shareResult")) === "cancel" && !e3.snackbar, { result: await xps(p, "shareResult"), snackbar: e3.snackbar });
      // Slow export (finishing takes 5 s, e.g. a big picture on a slow phone): the share call waits for a fresh tap in the "ready" sheet.
      await p.evaluate(() => { Navigator.prototype.share = function (d) { window.__shares.push({ text: d.text, files: (d.files || []).map((f) => ({ name: f.name, type: f.type, size: f.size })) }); return Promise.resolve(); }; });
      await p.evaluate(() => { const orig = window.XPS.encFinalize; window.XPS.encFinalize = function () { const a = arguments; setTimeout(() => orig.apply(window.XPS, a), 5000); }; });
      const before = await p.evaluate(() => window.__shares.length);
      await p.waitForTimeout(3000);
      await p.touchscreen.tap(...SHARE_AT);
      await p.waitForFunction(() => { window.__xpsCmd = "env"; return window.__xps.env && JSON.parse(window.__xps.env).sheet === "Ready"; }, null, { timeout: 60_000, polling: 300 }).catch(() => {});
      await p.waitForTimeout(700);
      await shot(p, "share-ready-sheet");
      const notYet = await p.evaluate(() => window.__shares.length);
      await p.touchscreen.tap(195, READY_BUTTON_Y);
      await p.waitForFunction((n) => window.__shares.length > n, before, { timeout: 15_000 }).catch(() => {});
      const after = await p.evaluate(() => window.__shares.length);
      const e4 = await env(p);
      check("share", "slow export: 'Ready — tap to share' sheet, the share happens on that tap", notYet === before && after === before + 1 && e4.readyFor === "Share", { before, notYet, after, sheet: e4.sheet });
      check("share", "slow share still logs exactly one row", posts.length === 4, posts.length);
      await c.close();
    }

    // 2. No Web Share (desktop Firefox, Linux): our own sheet of share links + copy / download.
    {
      const { c, p, posts } = await shareContext(() => {
        delete Navigator.prototype.share; delete Navigator.prototype.canShare;
        window.__opened = [];
        window.open = function (u, t, f) { window.__opened.push([u, t, f]); return null; };
      });
      await waitPrepared(p);
      await p.touchscreen.tap(...SHARE_AT);
      await p.waitForFunction(() => window.__xps && window.__xps.shareTargets, null, { timeout: 15_000 });
      await p.waitForTimeout(700);
      await shot(p, "share-fallback-sheet");
      await cmd(p, "prefs:" + JSON.stringify({ appTheme: "dark" }));
      await p.waitForTimeout(600);
      await shot(p, "share-fallback-sheet-dark");
      await cmd(p, "prefs:" + JSON.stringify({}));
      const t = JSON.parse(await xps(p, "shareTargets"));
      const post = "https://x.com/jack/status/20";
      const q = (u, k) => new URL(u).searchParams.get(k);
      const mail = (k) => { const m = new RegExp(`[?&]${k}=([^&]*)`).exec(t.Email); return m ? decodeURIComponent(m[1]) : null; };
      const noRaw = Object.values(t).every((u) => !/[\s·]/.test(u) && !/\+/.test(u.split("?")[1] ?? ""));
      const rows = {
        x: t.X.startsWith("https://x.com/intent/post?") && q(t.X, "text") === caption,
        whatsapp: t.WhatsApp.startsWith("https://wa.me/?") && q(t.WhatsApp, "text") === caption,
        telegram: t.Telegram.startsWith("https://t.me/share/url?") && q(t.Telegram, "url") === post && q(t.Telegram, "text") === caption.replace(`\n${post}`, ""),
        facebook: t.Facebook.startsWith("https://www.facebook.com/sharer/sharer.php?") && q(t.Facebook, "u") === post,
        linkedin: t.LinkedIn.startsWith("https://www.linkedin.com/sharing/share-offsite/?") && q(t.LinkedIn, "url") === post,
        reddit: t.Reddit.startsWith("https://www.reddit.com/submit?") && q(t.Reddit, "url") === post && q(t.Reddit, "title") === "Post by @jack",
        email: t.Email.startsWith("mailto:?") && mail("subject") === "Post by @jack" && mail("body") === caption,
      };
      check("share", "fallback sheet: every share link is encoded correctly", Object.values(rows).every(Boolean) && noRaw && Object.keys(t).length === 7, { rows, noRaw, targets: t });
      await cmd(p, "shareTarget:WhatsApp");
      const opened = await p.evaluate(() => window.__opened);
      check("share", "a target opens in a new tab with noopener", opened.length === 1 && opened[0][0] === t.WhatsApp && opened[0][1] === "_blank" && opened[0][2] === "noopener", opened);
      check("share", "opening the sheet / a link logs no export", posts.length === 0, posts.length);
      await c.close();
    }

    // 3. Web Share without files (e.g. Firefox on Android): caption + link are shared, the picture is copied.
    {
      const { c, p, posts } = await shareContext(() => {
        window.__shares = [];
        Navigator.prototype.canShare = function (d) { return !(d && d.files); };
        Navigator.prototype.share = function (d) { window.__shares.push({ title: d.title, text: d.text, url: d.url, files: d.files }); return Promise.resolve(); };
      });
      await waitPrepared(p);
      await p.touchscreen.tap(...SHARE_AT);
      await p.waitForFunction(() => window.__shares.length > 0 && window.__xps.exportState === "done", null, { timeout: 30_000 });
      await p.waitForTimeout(600);
      const s = (await p.evaluate(() => window.__shares))[0];
      const types = await p.evaluate(async () => { try { const items = await navigator.clipboard.read(); return items.flatMap((i) => i.types); } catch (e) { return ["error: " + e.message]; } });
      check("share", "text-only share: caption + post link, and the picture goes to the clipboard", !s.files && s.url === "https://x.com/jack/status/20" && s.text === caption.replace("\nhttps://x.com/jack/status/20", "") && types.includes("image/png") && posts.length === 1,
        { share: s, clipboard: types, posts: posts.length });
      await c.close();
    }

    // 4. The row at the narrowest common phone width.
    {
      const c = await browser.newContext({ ...PHONE, viewport: { width: 360, height: 780 } });
      await markTestExports(c);
      const p = await c.newPage();
      await p.goto(BASE + "/?id=20");
      await waitPost(p, "20");
      await p.screenshot({ path: join(OUT, "share-row-360.png"), clip: { x: 0, y: 636, width: 360, height: 144 } });
      await c.close();
      check("share", "screenshots of the bottom row (390 light/dark, 360) and the fallback sheet", true);
    }
  }

  if (want("uidark")) {
    // Every screen in the dark theme (owner report: some words were unreadable in dark mode).
    const { ctx, page: p } = await openApp(browser, "/", { colorScheme: "dark" });
    await waitXps(p, "appReadyMs");
    await cmd(p, "prefs:" + JSON.stringify({ appTheme: "dark" }));
    await p.waitForTimeout(500);
    await shot(p, "dark-home");
    await cmd(p, `load:${POSTS.photos}`);
    await waitPost(p, POSTS.photos);
    await shot(p, "dark-editor");
    for (const t of ["Look", "Background", "Card", "Frame", "Content", "Size", "Edit", "Export"]) {
      await cmd(p, `tab:${t}`); await p.waitForTimeout(700); await shot(p, `dark-customize-${t.toLowerCase()}`);
    }
    for (const sh of ["WhatToShow", "About"]) { await cmd(p, `sheet:${sh}`); await p.waitForTimeout(600); await shot(p, `dark-${sh.toLowerCase()}`); }
    await cmd(p, "sheet:None");
    await cmd(p, "draw:on"); await p.waitForTimeout(800); await shot(p, "dark-draw");
    await cmd(p, "draw:off");
    await cmd(p, "home"); await p.waitForTimeout(600); await shot(p, "dark-home-recents");
    check("uidark", "dark screens captured", true);
    await ctx.close();
  }

  if (want("contrast")) {
    // Every text/background pair of color roles in the app chrome, light + dark, default + accent-seeded schemes.
    for (const [label, path] of [["default", "/"], ["accent", "/?accent=c2185b"], ["accent2", "/?accent=2e7d32"]]) {
      const { ctx, page: p } = await openApp(browser, path);
      await waitXps(p, "appReadyMs");
      for (const theme of ["light", "dark"]) {
        await cmd(p, "prefs:" + JSON.stringify({ appTheme: theme }));
        await p.waitForTimeout(300);
        await cmd(p, "contrast");
        const rows = JSON.parse(await xps(p, "contrast"));
        const bad = rows.filter((r) => !r.ok);
        check("contrast", `${label} ${theme}: all text roles meet WCAG AA`, bad.length === 0, bad.length ? bad : { worst: rows[0] });
        await shot(p, `contrast-${label}-${theme}`);
      }
      await ctx.close();
    }
  }

  if (want("forcedark")) {
    // Chromium "Auto Dark Mode for Web Contents" / Brave night mode: the app must declare its own scheme ("only").
    const fd = await chromium.launch({ executablePath: findChrome(), headless: true, args: ["--blink-settings=forceDarkModeEnabled=true", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
    try {
      for (const scheme of ["dark", "light"]) for (const theme of ["system", "light", "dark"]) {
        const { ctx, page: p } = await openApp(fd, "/", { colorScheme: scheme });
        await p.evaluate((t) => localStorage.setItem("xps:prefs:v1", JSON.stringify({ appTheme: t })), theme);
        await p.reload();
        await waitXps(p, "appReadyMs");
        await p.waitForTimeout(700);
        const cs = await p.evaluate(() => ({ root: document.documentElement.style.colorScheme, meta: document.querySelector("meta[name=color-scheme]").content, bg: getComputedStyle(document.body).backgroundColor }));
        const wantDark = theme === "dark" || (theme === "system" && scheme === "dark");
        await shot(p, `forcedark-os${scheme}-app${theme}`);
        // Sample the headline pixel band: in a dark app the bold headline must be light, in a light app dark.
        const png = join(OUT, `forcedark-os${scheme}-app${theme}.png`);
        const lum = Number(py("from PIL import Image\nimport sys\nim=Image.open(sys.argv[1]).convert('L')\nw,h=im.size\nbox=im.crop((int(w*0.04),int(h*0.1),int(w*0.6),int(h*0.16)))\npx=sorted(box.getdata())\nprint(px[-1] if sys.argv[2]=='dark' else px[0])", png, wantDark ? "dark" : "light"));
        // The native link field: its placeholder must stay visible against the field.
        const fb = await p.evaluate(() => { const r = document.querySelector("input.xps-input").getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map((v) => v * devicePixelRatio); });
        const field = py("from PIL import Image\nimport sys,json\nim=Image.open(sys.argv[1]).convert('L')\nx,y,w,h=json.loads(sys.argv[2])\nbox=im.crop((int(x),int(y+h*0.2),int(x+w*0.6),int(y+h*0.8)))\npx=sorted(box.getdata())\nprint(px[0], px[-1])", png, JSON.stringify(fb)).split(" ").map(Number);
        const textOk = (wantDark ? lum > 180 : lum < 80) && field[1] - field[0] > 60;
        check("forcedark", `OS ${scheme}, app ${theme}: declares "${cs.root}" and text is readable`, /only/.test(cs.root) && cs.root.includes(wantDark ? "dark" : "light") && textOk, { ...cs, headlineExtremeLuma: lum, fieldLumaRange: field });
        await ctx.close();
      }
    } finally { await fd.close(); }
  }

  if (want("frames")) {
    // "Match my device": each OS (via the User-Agent) gets its own window frame; exports scale with it.
    const expect = { mac: "mac", windows: "windows", android: "android", ios: "ios", linux: "linux" };
    for (const [os, ua] of Object.entries(UAS)) {
      const { ctx, page: p } = await openApp(browser, `/?id=${POSTS.hebrew}`, { userAgent: ua });
      await waitPost(p, POSTS.hebrew);
      await p.waitForTimeout(1200);
      const e1 = await env(p);
      await shot(p, `frame-${os}`);
      const x1 = await exportOnce(p, "png", 1);
      const x3 = await exportOnce(p, "png", 3);
      const ratioOk = Math.abs(x3.width / x1.width - 3) < 0.02 && Math.abs(x3.height / x1.height - 3) < 0.03;
      check("frames", `${os}: auto frame = ${e1.window}, exports at 1x/3x scale together`, e1.window === expect[os] && ratioOk && x1.files?.length === 1, { os: e1.os, window: e1.window, x1: [x1.width, x1.height], x3: [x3.width, x3.height] });
      if (os === "windows") check("frames", "windows: one-time 'Edge? Bold choice.' toast", /Edge\? Bold choice\./.test(e1.snackbar ?? "") || /Edge/.test(JSON.stringify(await xps(p, "env"))), e1.snackbar);
      if (os === "linux") check("frames", "linux: monospace font loaded for the terminal frame", e1.mono === true, e1);
      await ctx.close();
    }
    // Manual choice + none, on one page.
    const { ctx, page: p } = await openApp(browser, `/?id=${POSTS.short}`);
    await waitPost(p, POSTS.short);
    const sizes = {};
    for (const w of ["none", "mac", "ios", "android", "windows", "linux"]) {
      await cmd(p, "prefs:" + JSON.stringify({ window: w }));
      await p.waitForTimeout(400);
      const x = await exportOnce(p, "png", 2);
      sizes[w] = [x.width, x.height, x.bytes];
      if (w !== "none") await shot(p, `frame-choice-${w}`);
    }
    check("frames", "every frame choice exports with its own chrome size", new Set(Object.values(sizes).map((s) => s[2])).size === 6 && sizes.ios[1] >= sizes.none[1], sizes);
    await cmd(p, "reset");
    await ctx.close();
  }

  if (want("edit")) {
    await page.evaluate(() => { window.__xps.postId = undefined; });
    await cmd(page, `load:${POSTS.short}`);
    await waitPost(page, POSTS.short);
    const before = await exportOnce(page, "png", 1);
    await cmd(page, "edits:" + JSON.stringify({ text: "Edited text with Hebrew: שלום עולם, and a #hashtag @jack https://x.com", name: "Edited Name", likes: 123456, views: 9876543 }));
    await page.waitForTimeout(500);
    const e = await env(page);
    await shot(page, "edit-applied");
    const after = await exportOnce(page, "png", 1);
    const m = meta(after.files)[0];
    check("edit", "edits change the picture and mark the file as edited", e.text.startsWith("Edited text") && e.name === "Edited Name" && e.likes === 123456 && after.bytes !== before.bytes && m.keys.includes("XPS-Edited"), { e, keys: m.keys });
    // Real typing into the native textarea of the Edit tab.
    await cmd(page, "tab:Edit");
    await page.waitForTimeout(900);
    await shot(page, "edit-tab");
    const ta = await page.$("textarea.xps-input");
    const vis = ta && await ta.evaluate((el) => getComputedStyle(el).visibility);
    if (ta && vis === "visible") {
      const box = await ta.boundingBox();
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await page.keyboard.press("Control+A");
      await page.keyboard.type("Typed in the box ✓ עברית");
      await page.waitForTimeout(400);
    }
    const typed = await env(page);
    check("edit", "typing into the post-text box (native textarea) updates the card", typed.text.startsWith("Typed in the box"), { visible: vis, text: typed.text });
    await cmd(page, "sheet:None");
    await cmd(page, "clearEdits");
    const restored = await env(page);
    check("edit", "restore original", !restored.text.startsWith("Typed"), restored.text);
  }

  if (want("draft")) {
    await page.evaluate(() => { window.__xps.postId = undefined; });
    await cmd(page, "draft");
    await page.waitForFunction(() => window.__xps && /^draft-/.test(window.__xps.postId ?? ""), null, { timeout: 30_000 });
    await page.waitForTimeout(800);
    await cmd(page, "edits:" + JSON.stringify({ text: "A post made from scratch.\nSecond line.", name: "Blank Test", handle: "blanktest", likes: 42 }));
    await page.waitForTimeout(500);
    await shot(page, "draft");
    const x = await exportOnce(page, "png", 2);
    const m = x.files?.length ? meta(x.files)[0] : {};
    check("draft", "blank post renders and exports without a link", x.files?.length === 1 && /made by hand/.test(m.source ?? ""), { size: [x.width, x.height], source: m.source });
  }

  if (want("draw")) {
    await page.evaluate(() => { window.__xps.postId = undefined; });
    await cmd(page, `load:${POSTS.short}`);
    await waitPost(page, POSTS.short);
    await cmd(page, "prefs:" + JSON.stringify({ window: "none" }));
    await cmd(page, "ann:[]");
    await page.waitForTimeout(300);
    const plain = await exportOnce(page, "png", 2);
    if (plain.files?.[0]) { const f = plain.files[0].replace(/\.png$/, "-plain.png"); renameSync(plain.files[0], f); plain.files[0] = f; }
    // Every tool, set directly (content coordinates, dp from the post's top-left).
    const anns = [
      { id: 1, kind: "Blur", pts: [20, 14, 330, 70] },
      { id: 2, kind: "Pen", pts: [30, 120, 80, 140, 140, 118, 200, 150], color: 4293281869, size: 5 },
      { id: 3, kind: "Highlighter", pts: [24, 100, 300, 100], color: 4294288676, size: 16 },
      { id: 4, kind: "Arrow", pts: [380, 220, 300, 160], color: 4281378013, size: 5 },
      { id: 5, kind: "Rect", pts: [16, 80, 470, 175], color: 4281378013, size: 4 },
      { id: 6, kind: "Ellipse", pts: [360, 10, 470, 70], color: 4293281869, size: 4 },
      { id: 7, kind: "Text", pts: [200, 190], color: 4293281869, size: 26, text: "Look! שלום" },
      { id: 8, kind: "Step", pts: [450, 120], color: 4282361565, size: 16, text: "1" },
      { id: 9, kind: "Sticker", pts: [60, 210], size: 44, text: "🔥" },
    ];
    await cmd(page, "ann:" + JSON.stringify(anns));
    await page.waitForTimeout(800);
    await shot(page, "draw-annotated-preview");
    const ann = await exportOnce(page, "png", 2);
    const m = meta(ann.files)[0];
    // Blur region really blurred in the export: Laplacian energy of the name/handle area drops sharply.
    const lap = (f) => Number(py(`from PIL import Image, ImageFilter\nimport sys\nim=Image.open(sys.argv[1]).convert('L')\nw,h=im.size\nimport json\nb=json.loads(sys.argv[2])\nr=im.crop(tuple(b)).filter(ImageFilter.FIND_EDGES)\nr=r.crop((3,3,r.size[0]-3,r.size[1]-3))\nd=sorted(r.getdata())\nprint(d[int(len(d)*0.995)])`, f, JSON.stringify(blurBox)));
    var blurBox = [ann.contentX + 24 * 2, ann.contentY + 18 * 2, ann.contentX + 320 * 2, ann.contentY + 66 * 2];
    const ePlain = lap(plain.files[0]);
    const eAnn = lap(ann.files[0]);
    check("draw", "annotations are in the export and the blur region is really blurred", ann.bytes !== plain.bytes && eAnn < ePlain * 0.3 && m.keys.includes("XPS-Annotated"), { strongEdgesPlain: ePlain, strongEdgesBlurred: eAnn, box: blurBox, file: ann.files[0] });
    // Split export keeps the drawings too.
    const sp = await exportOnce(page, "png", 1, true);
    check("draw", "split export with drawings", sp.state === undefined && (sp.files?.length ?? 0) >= 1, { pages: sp.pages });
    // Real touch drawing in the editor: pen stroke, then undo.
    await cmd(page, "ann:[]");
    await cmd(page, "draw:on");
    await page.waitForTimeout(900);
    await cmd(page, "drawTool:Pen");
    await shot(page, "draw-editor");
    const cdp = await page.context().newCDPSession(page);
    const pts = [[120, 300], [160, 320], [200, 300], [240, 330], [280, 310]];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: pts[0][0], y: pts[0][1] }] });
    for (const [x, y] of pts.slice(1)) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] }); await page.waitForTimeout(30); }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(400);
    await cmd(page, "drawTool:Rect");
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 100, y: 380 }] });
    for (let i = 1; i <= 5; i++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 100 + i * 30, y: 380 + i * 12 }] }); await page.waitForTimeout(30); }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(500);
    await shot(page, "draw-editor-touch");
    const afterTouch = await env(page);
    check("draw", "touch drawing adds strokes (pen + box)", afterTouch.anns === 2, afterTouch.anns);
    await cmd(page, "draw:off");
    await page.waitForTimeout(400);
    await cmd(page, "ann:[]");
    await cmd(page, "reset");
  }

  if (want("qa")) {
    // Findings of the adversarial QA pass.
    const load = async (id) => { await page.evaluate(() => { window.__xps.postId = undefined; }); await cmd(page, `load:${id}`); };
    for (const [id, name, re] of [["746791839861252096", "private", /protect|approved|private/i], ["1589419007954022400", "suspended", /suspend/i]]) {
      await load(id);
      await page.waitForFunction(() => { window.__xpsCmd = "env"; return true; });
      let e = {};
      for (let i = 0; i < 40; i++) { await page.waitForTimeout(500); e = await env(page); if (e.error) break; }
      await shot(page, `qa-unavailable-${name}`);
      check("qa", `${name} post shows the API's own explanation`, re.test(e.error ?? "") && !/Couldn't find that post/.test(e.error ?? ""), e.error);
    }
    await load("2127001004948262992"); await waitPost(page, "2127001004948262992");
    await shot(page, "qa-seven-photos");
    const seven = await env(page);
    check("qa", "post with 7 photos loads (grid shows 4 + a '+3' tile)", seven.media === 7, seven.media);
    await load("2120548437145919710"); await waitPost(page, "2120548437145919710");
    await shot(page, "qa-sensitive-blurred");
    const sens = await env(page);
    const blurred = await exportOnce(page, "png", 1);
    await cmd(page, "show:" + JSON.stringify({ blurSensitive: false }));
    const clear = await exportOnce(page, "png", 1);
    await cmd(page, "reset");
    check("qa", "sensitive media is blurred by default (toggle turns it off)", sens.sensitive === true && blurred.bytes !== clear.bytes, { sensitive: sens.sensitive, blurred: blurred.bytes, clear: clear.bytes });
    await load("946725057384108033");
    await page.waitForFunction(() => window.__xps && window.__xps.postId, null, { timeout: 60_000 });
    await page.waitForTimeout(1500);
    await shot(page, "qa-repost");
    const rp = await env(page);
    check("qa", "repost link shows who reposted", !!rp.repostedBy, rp.repostedBy);
    await load("2110115554380144925"); await waitPost(page, "2110115554380144925");
    await shot(page, "qa-old-version");
    const ov = await env(page);
    check("qa", "older version of an edited post offers the latest", !!ov.latest && ov.latest !== "2110115554380144925", ov.latest);
    for (const [txt, re] of [["https://x.com/i/spaces/1ZkJzbdvLgRJv", /Space/], ["https://x.com/i/broadcasts/1lPJqbdLWMoKb", /broadcast/], ["https://t.co/abc123", /t\.co/], ["https://x.com/jack/status/123456789012345678901234567", /too long/], ["https://x.com/jack", /profile/]]) {
      await cmd(page, "submit:" + txt);
      await page.waitForTimeout(200);
      const e = await env(page);
      check("qa", `friendly message for ${txt.slice(8, 40)}`, re.test(e.inputError ?? "") && e.current === null, e.inputError);
    }
    await cmd(page, "submit:https://xcancel.com/jack/status/20");
    await waitPost(page, "20");
    check("qa", "xcancel.com links open", true);
  }

  if (want("completeness")) {
    // The #1 rule: the full post text, always. Long posts through every export path (Copy / Save /
    // Share, with and without the background pre-render), at 1x / 2x / 3x, PNG / JPEG / WebP, with the
    // Android and Mac frames. No OCR: in each picture, no blank vertical run inside the card may exceed
    // 2.5 line pitches (images, avatars and lines count as ink), the lower part of the card must still
    // carry text, and the app's own ink check (every laid-out line painted) must have passed.
    const dir = join(OUT, "completeness");
    mkdirSync(dir, { recursive: true });
    const only = process.env.COMPLETENESS_POSTS?.split(","); // e.g. COMPLETENESS_POSTS=thread,article
    const LONG = [
      { id: "2126123713355772052", name: "sarosi-3998" },
      { id: "2015883857489522876", name: "karpathy-6451" },
      { id: "2126669478419386632", name: "writer-4421" },
      { id: "2122233780371083553", name: "weeks-4997" },
      { id: "2126710228506779999", name: "hebrew-2359" },
      { id: POSTS.article, name: "article" },
      { id: POSTS.thread, name: "thread", show: { thread: true } },
    ];
    const BTN = { copy: [147, 804], share: [227, 804], save: [333, 804] };
    const FMTS = ["png", "jpg", "webp"];
    async function context() {
      const c = await browser.newContext({ ...PHONE, permissions: ["clipboard-read", "clipboard-write"] });
      await markTestExports(c);
      await c.addInitScript(() => {
        window.__shares = [];
        Navigator.prototype.canShare = function (d) { return !!(d && (d.files || d.text || d.url)); };
        Navigator.prototype.share = async function (d) {
          const f = d.files[0];
          const buf = new Uint8Array(await f.arrayBuffer());
          let s = "";
          for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
          window.__shares.push({ name: f.name, type: f.type, b64: btoa(s) });
        };
      });
      const p = await c.newPage();
      p.on("pageerror", (e) => console.log("PAGEERROR", e.message));
      return { c, p };
    }
    /** Sets the prefs; "pre" then waits until the background pre-render of exactly these settings is held. */
    async function setup(p, prefs, pre) {
      await p.evaluate(() => { window.__xps.prerender = undefined; });
      await cmd(p, "prefs:" + JSON.stringify(prefs));
      if (pre) {
        // No report when the held picture already matches (same key): then nothing changes.
        await p.waitForFunction(() => window.__xps.prerender === "ready" || String(window.__xps.prerender).startsWith("error"), null, { timeout: 180_000 }).catch(() => {});
        await p.waitForTimeout(300);
      }
    }
    /** One tap on Copy / Save / Share; returns the picture (bytes) and the export report. */
    async function tapExport(p, action) {
      await p.evaluate(() => { window.__xps.exportState = undefined; window.__xps.export = undefined; window.__xps.inkCheck = undefined; window.__shares.length = 0; });
      await p.touchscreen.tap(...BTN[action]);
      await p.waitForFunction(() => window.__xps.exportState === "done" || String(window.__xps.exportState ?? "").startsWith("error"), null, { timeout: 300_000 });
      const state = await xps(p, "exportState");
      if (state !== "done") return { error: state };
      let bytes;
      if (action === "copy") {
        await p.waitForTimeout(300);
        bytes = await p.evaluate(async () => {
          const items = await navigator.clipboard.read();
          const buf = new Uint8Array(await (await items[0].getType("image/png")).arrayBuffer());
          let s = "";
          for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
          return btoa(s);
        });
      } else {
        // A long render can outlast the tap's activation: then the "Ready" sheet asks for one more tap.
        const got = await p.waitForFunction(() => window.__shares.length > 0, null, { timeout: 4000 }).then(() => true).catch(() => false);
        if (!got) {
          await p.waitForFunction(() => { window.__xpsCmd = "env"; return window.__xps.env && JSON.parse(window.__xps.env).sheet === "Ready"; }, null, { timeout: 30_000, polling: 300 }).catch(() => {});
          await p.waitForTimeout(500);
          await p.touchscreen.tap(195, READY_BUTTON_Y);
          await p.waitForFunction(() => window.__shares.length > 0, null, { timeout: 30_000 });
        }
        bytes = await p.evaluate(() => window.__shares[0].b64);
      }
      const ex = JSON.parse(await xps(p, "export"));
      return { bytes: Buffer.from(bytes, "base64"), ex, inkLog: await xps(p, "inkCheck") };
    }
    const analyze = (file, ex) => JSON.parse(execFileSync("python3", ["-I", join(process.cwd(), "scripts/ink_runs.py"), file, String(ex.contentX), String(ex.contentY), String(ex.scale)]).toString());
    function judge(label, file, r, wantPrepared, expectRetry = false) {
      if (r.error) { check("completeness", label, false, r.error); return; }
      const a = analyze(file, r.ex);
      const pitch = Math.min(Math.max(a.pitchDp, 16), 34);
      const t = r.ex.timings;
      const pathOk = wantPrepared === undefined || t.prepared === (wantPrepared ? 1 : 0);
      const inkOk = t.inkChecked > 0 && t.inkMissing === 0 && (expectRetry ? t.safeRetry >= 1 : t.safeRetry === 0);
      const ok = a.maxBlankDp <= 2.5 * pitch && a.bottomInk >= 0.15 && pathOk && inkOk;
      check("completeness", label, ok, { maxBlankDp: a.maxBlankDp, limitDp: +(2.5 * pitch).toFixed(1), blankAtDp: a.blankAtDp, bottomInk: a.bottomInk, cardHdp: a.cardHdp,
        size: `${r.ex.width}x${r.ex.height}`, origin: [r.ex.contentX, r.ex.contentY, r.ex.scale], prepared: t.prepared, inkChecked: t.inkChecked, inkMissing: t.inkMissing, safeRetry: t.safeRetry, inkLog: r.inkLog, file });
    }
    const toastGone = (p) => p.waitForTimeout(3200); // the "Copied"/"Saved" toast covers the bottom row

    for (const [k, post] of LONG.entries()) {
      if (only && !only.includes(post.name)) continue;
      const { c, p } = await context();
      await p.goto(`${BASE}/?id=${post.id}`);
      await waitPost(p, post.id);
      const base = { show: post.show ?? {} };
      const fmt = FMTS[k % FMTS.length];
      // [action, prefs, pre-rendered?] — consecutive steps change the render key, so "now" never finds a held picture.
      const steps = [
        ["copy", { window: "android", scale: 2 }, true],
        ["share", { window: "android", scale: 2 }, true],
        ["save", { window: "mac", scale: 1 }, false],
        ["copy", { window: "mac", scale: 1 }, true],
        ["copy", { window: "android", scale: 1 }, false],
        ["share", { window: "mac", scale: 2, format: fmt }, false],
        ["save", { window: "mac", scale: 2, format: fmt }, true],
      ];
      if (k === 0) steps.push(["copy", { window: "android", scale: 3 }, false], ["save", { window: "android", scale: 3, format: "jpg" }, true]);
      let last = null;
      for (const [action, prefs, pre] of steps) {
        const label = `${post.name} ${action} ${prefs.window} ${prefs.scale}x ${action === "copy" ? "png" : prefs.format ?? "png"} ${pre ? "pre-rendered" : "rendered on tap"}`;
        await toastGone(p);
        const all = JSON.stringify({ ...base, ...prefs });
        if (all !== last) await setup(p, { ...base, ...prefs }, pre); // same settings: the held picture is still there
        last = all;
        const r = await tapExport(p, action);
        const ext = r.ex?.format === "jpg" ? "jpg" : r.ex?.format ?? "png";
        const file = join(dir, `${post.name}-${action}-${prefs.window}-${prefs.scale}x-${pre ? "pre" : "tap"}.${ext}`);
        if (r.bytes) writeFileSync(file, r.bytes);
        judge(label, file, r, pre);
      }
      // The safety net: with culling broken on purpose (the old bug), the pre-render must be refused and
      // the export re-rendered the safe way, still with every line.
      if (k === 0 || post.name === "article") {
        await cmd(p, "fault:cull");
        await toastGone(p);
        await cmd(p, "prefs:" + JSON.stringify({ ...base, window: "mac", scale: 1.5 })); // a new key, so a new pre-render follows
        await p.waitForTimeout(200);
        await setup(p, { ...base, window: "android", scale: 2 }, true);
        const pr = await xps(p, "prerender");
        check("completeness", `${post.name} broken culling: pre-render refused by the ink check`, String(pr).startsWith("error: ink check"), pr);
        const r = await tapExport(p, "copy");
        const file = join(dir, `${post.name}-fault-copy-android-2x.png`);
        if (r.bytes) writeFileSync(file, r.bytes);
        judge(`${post.name} broken culling: Copy re-renders safely, full text`, file, r, false, true);
        await cmd(p, "fault:off");
      }
      await c.close();
    }
  }
} finally {
  writeFileSync(join(OUT, "results.json"), JSON.stringify(results, null, 1));
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  await browser.close();
}
