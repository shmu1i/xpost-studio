// End-to-end checks for the Compose app at a 390x844 touch viewport.
// Usage: BASE_URL=http://localhost:8090 node scripts/app-e2e.mjs [group,...]
// Groups: posts quotes controls ui export split share. Output: test-output/e2e (screenshots, exports, results.json).
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cmd, exportOnce, findChrome, openApp, waitPost, waitXps, xps } from "./app-test.mjs";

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
      check("export", `long post ${s}x`, e.files?.length === 1, { w: e.width, h: e.height, total: e.timings.total, mainRender: e.timings.mainRender, strips: e.timings.strips });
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
    await p3.touchscreen.tap(195, 352);
    await waitPost(p3, "20");
    await shot(p3, "taps-after-paste");
    const dl = p3.waitForEvent("download", { timeout: 60_000 }).catch(() => null);
    await p3.touchscreen.tap(333, 804);
    const d = await dl;
    if (d) await d.saveAs(join(OUT, "taps-" + d.suggestedFilename()));
    check("taps", "paste + save in two taps", !!d, d?.suggestedFilename());
    // Native <input> overlay: typing a link and pressing Enter.
    await cmd(p3, "home"); await p3.waitForTimeout(500);
    await p3.touchscreen.tap(150, 275);
    await p3.keyboard.type("x.com/kann_news/status/2127055083405779211");
    const focused = await p3.evaluate(() => document.activeElement?.className);
    await p3.keyboard.press("Enter");
    await waitPost(p3, "2127055083405779211");
    check("taps", "typing into the native input + Enter opens the post", focused === "xps-input", focused);
    await ctx.close();
  }

  if (want("share")) {
    const { ctx, page: p2 } = await openApp(browser, "/share?title=&text=" + encodeURIComponent("look at this https://x.com/jack/status/20?s=46") + "&url=");
    await waitPost(p2, "20");
    const url = p2.url();
    check("share", "share target opens the post", /\/\?id=20$/.test(url), url);
    await shot(p2, "share-target");
    await ctx.close();
  }
} finally {
  writeFileSync(join(OUT, "results.json"), JSON.stringify(results, null, 1));
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  await browser.close();
}
