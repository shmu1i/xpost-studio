// End-to-end check of the deploy layout and the admin page.
// Usage: ADMIN_TOKEN=... node scripts/admin-e2e.mjs [baseUrl]
//   baseUrl defaults to $BASE_URL, else http://localhost:8788 (`npm run preview:pages`).
//   ADMIN_TOKEN may also come from .dev.vars. Screenshots go to test-output/admin/.
import { chromium } from "playwright-core";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { markTestExports } from "./test-exports.mjs";

const BASE = (process.argv[2] ?? process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const OUT = join(process.cwd(), "test-output", "admin");
mkdirSync(OUT, { recursive: true });
const TOKEN = process.env.ADMIN_TOKEN ?? (existsSync(".dev.vars") ? /ADMIN_TOKEN=(.*)/.exec(readFileSync(".dev.vars", "utf8"))?.[1]?.trim() : null);
if (!TOKEN) throw new Error("Set ADMIN_TOKEN (or put it in .dev.vars)");

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` :: ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
};

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const cache = join(homedir(), ".cache", "ms-playwright");
  for (const d of readdirSync(cache).filter((d) => d.startsWith("chromium-")).sort().reverse()) {
    const p = join(cache, d, "chrome-linux64", "chrome");
    if (existsSync(p)) return p;
  }
  throw new Error("No Chromium found; set CHROME_PATH");
}

/* --------------------------------------------- a PNG with XPost metadata */
const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (b) => { let c = -1; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return ~c >>> 0; };
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0); out.write(type, 4, "latin1"); data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
function png(w, h, text) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * (w * 3 + 1) + 1 + x * 3; raw[i] = 40 + x; raw[i + 1] = 120; raw[i + 2] = 200 - y; }
  const texts = Object.entries(text).map(([k, v]) => chunk("tEXt", Buffer.from(`${k}\0${v}`, "latin1")));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), ...texts, chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/* ------------------------------------------------------------------ run */
const browser = await chromium.launch({ executablePath: findChrome(), headless: true });
try {
  // 0. Layout: routing, fallbacks, headers (plain HTTP).
  const head = async (path) => { const r = await fetch(BASE + path, { redirect: "manual", headers: { "Accept-Encoding": "br, gzip", Accept: "text/html" } }); await r.arrayBuffer(); return r; };
  const root = await head("/");
  check("GET / is the Compose app", root.status === 200 && (await (await fetch(BASE + "/")).text()).includes("composeApp.js"));
  const deep = await fetch(BASE + "/some/deep/path", { headers: { Accept: "text/html" } });
  check("deep path falls back to Compose index.html", deep.status === 200 && (await deep.text()).includes("composeApp.js"));
  const classicDeep = await fetch(BASE + "/classic/some/route", { headers: { Accept: "text/html" } });
  check("/classic/<deep> falls back to classic index.html", classicDeep.status === 200 && (await classicDeep.text()).includes("/classic/assets/"));
  const adminNoSlash = await head("/admin");
  check("/admin redirects to /admin/", [301, 302, 307, 308].includes(adminNoSlash.status) && /\/admin\/$/.test(adminNoSlash.headers.get("location") ?? ""), `${adminNoSlash.status} ${adminNoSlash.headers.get("location")}`);
  const admin = await head("/admin/");
  check("/admin/ is no-store", admin.status === 200 && /no-store/.test(admin.headers.get("cache-control") ?? ""), admin.headers.get("cache-control"));
  // Wasm files have content-hashed names: take one from the page's preload list.
  const wasmName = /__xpsWasmPreload=\["([^"]+\.wasm)"/.exec(await (await fetch(BASE + "/")).text())?.[1] ?? "missing.wasm";
  const wasmRes = await fetch(BASE + "/" + wasmName, { headers: { "Accept-Encoding": "br, gzip" } });
  check("wasm served as application/wasm", wasmRes.headers.get("content-type")?.startsWith("application/wasm"), `${wasmRes.headers.get("content-type")} enc=${wasmRes.headers.get("content-encoding")} cc=${wasmRes.headers.get("cache-control")}`);

  // 1. Classic app loads and fetches /api/tweet/20.
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await markTestExports(ctx);
    const page = await ctx.newPage();
    const tweet = page.waitForResponse((r) => r.url().includes("/api/tweet/20"), { timeout: 30_000 }).catch(() => null);
    await page.goto(`${BASE}/classic/?id=20`);
    const r = await tweet;
    check("classic loads and fetches /api/tweet/20 (root /api)", r && r.status() === 200 && new URL(r.url()).pathname === "/api/tweet/20", r ? `${r.status()} ${r.url()}` : "no request");
    await page.waitForTimeout(2500);
    await page.screenshot({ path: join(OUT, "classic-mobile.png") });
    await ctx.close();
  }

  for (const [label, opts] of [["mobile", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }], ["desktop", { viewport: { width: 1280, height: 900 } }]]) {
    const ctx = await browser.newContext(opts);
    await markTestExports(ctx);
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    // The wrong-token step logs one expected 401.
    page.on("console", (m) => m.type() === "error" && !/status of 401/.test(m.text()) && errors.push(m.text()));

    // 2. Wrong token.
    await page.goto(`${BASE}/admin/`);
    await page.fill("#token", "definitely-wrong");
    await page.click("#login-form button[type=submit]");
    await page.waitForSelector("#login-error:not([hidden])", { timeout: 15_000 });
    check(`[${label}] wrong token rejected`, /not accepted/.test(await page.textContent("#login-error")));
    await page.screenshot({ path: join(OUT, `${label}-login-wrong.png`) });

    // 3. Right token -> stats.
    await page.fill("#token", TOKEN);
    await page.click("#login-form button[type=submit]");
    await page.waitForSelector("#app:not([hidden])", { timeout: 15_000 });
    await page.waitForSelector("#tiles .tile", { timeout: 15_000 });
    check(`[${label}] signed in, stats tiles shown`, (await page.$$("#tiles .tile")).length === 3);
    check(`[${label}] token kept in sessionStorage only`, await page.evaluate(() => !!sessionStorage.getItem("xps:admin-token") && !localStorage.getItem("xps:admin-token")));
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(OUT, `${label}-stats.png`), fullPage: true });

    // 4. Exports list + filters. Test runs' own exports are hidden by default: include them here.
    await page.click('.tabs button[data-tab="exports"]');
    await page.check("#include-tests");
    await page.waitForTimeout(800);
    await page.waitForFunction(() => document.querySelector("#exports-list .rec, #exports-list .empty"), null, { timeout: 15_000 });
    const n = (await page.$$("#exports-list .rec")).length;
    check(`[${label}] exports list renders`, n > 0, `${n} records`);
    await page.screenshot({ path: join(OUT, `${label}-exports.png`), fullPage: false });
    const firstStamp = n ? await page.textContent("#exports-list .rec .rec-id") : null;
    if (firstStamp) {
      await page.fill('#filters input[name="stamp"]', firstStamp);
      await page.click('#filters button[type="submit"]');
      await page.waitForSelector("#exports-note:not([hidden])", { timeout: 15_000 });
      check(`[${label}] stamp filter shows stampValid`, /valid/i.test(await page.textContent("#exports-note")), await page.textContent("#exports-note"));
      await page.click('#filters button[type="reset"]');
      await page.waitForTimeout(800);
      await page.fill('#filters input[name="country"]', "zz");
      await page.click('#filters button[type="submit"]');
      await page.waitForSelector("#exports-list .empty", { timeout: 15_000 });
      check(`[${label}] country filter (no match) shows empty state`, true);
      await page.click('#filters button[type="reset"]');
    }

    // 5. Verify an image with metadata (stamp from the log if any, else a made-up one).
    await page.click('.tabs button[data-tab="verify"]');
    const stamp = firstStamp ?? "XS1-AAAAAAAAAAAA-BBBBBB";
    const file = join(OUT, "meta-test.png");
    writeFileSync(file, png(120, 80, { Software: "XPost Studio", "XPS-Stamp": stamp, "XPS-ExportId": stamp.split("-")[1], Source: "x.com/jack/status/20" }));
    await page.setInputFiles("#file", file);
    await page.waitForFunction(() => document.querySelector("#lookup-out h3, #lookup-out p:not(.muted)"), null, { timeout: 60_000 });
    await page.waitForTimeout(500);
    const metaText = await page.textContent("#meta-out");
    check(`[${label}] verify reads PNG tEXt stamp`, metaText.includes(stamp) && metaText.includes("XPost Studio"), metaText.slice(0, 160));
    const lookupText = await page.textContent("#lookup-out");
    check(`[${label}] verify looks up the stamp`, firstStamp ? /Export found/.test(lookupText) && /Signature valid/.test(lookupText) : /No export record/.test(lookupText), lookupText.slice(0, 160));
    check(`[${label}] watermark panel resolved`, !(await page.textContent("#wm-out")).includes("Decoding"), (await page.textContent("#wm-out")).slice(0, 160));
    await page.screenshot({ path: join(OUT, `${label}-verify.png`), fullPage: true });

    // 6. Sign out clears the token.
    await page.click("#signout");
    check(`[${label}] sign out clears token`, await page.evaluate(() => !sessionStorage.getItem("xps:admin-token")) && (await page.isVisible("#login")));
    check(`[${label}] no page errors`, errors.length === 0, errors.slice(0, 3));
    await ctx.close();
  }
} finally {
  await browser.close();
  writeFileSync(join(OUT, "results.json"), JSON.stringify(results, null, 1));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exitCode = 1;
}
