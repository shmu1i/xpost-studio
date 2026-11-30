// Builds the Compose web app into a deployable site directory.
//   node compose-app/scripts/build-site.mjs <outDir> [--no-gradle]
// 1. Gradle: composeCompatibilityBrowserDistribution (Wasm GC build + Kotlin/JS fallback) and the
//    watermark ES module (:watermark:adminDecoder) used by the export worker.
// 2. Copies the distribution (no source maps), gives fonts/emoji and the duplicate skiko.wasm
//    content-hashed names, and writes the path map into index.html (window.__xpsAssets), with
//    <link rel=preload> for the base fonts and the Wasm files so they download in parallel.
//    Fonts are shipped as WOFF2 (Skia reads it; ~26% smaller than brotli'd TTF). The app keeps
//    asking for the .ttf resource paths; the asset map points them at the .woff2 files. Needs
//    python3 with fontTools + brotli (cached in build/woff2-cache); without it, or with
//    XPS_NO_WOFF2=1, the TTFs are shipped as they are.
// 3. Fills the service worker's build id + precache lists and writes the site's _headers rules.
//    Hashed names depend only on file content, so unchanged files (skiko's wasm, fonts) keep their
//    URL across deploys and the service worker keeps them cached.
// 4. Stamps the unhashed loader chain with the build id (index.html -> bridge.js?v=, composeApp.js?v=
//    -> originWasmComposeApp.js?v=, bridge.js -> encoder-worker.js?v= -> wm/*.mjs?v=) and
//    sets window.__xpsBuild, so no HTTP or service worker cache can pair a new page with old loaders.
import { execFileSync, execSync } from "node:child_process";
import zlib, { brotliCompressSync } from "node:zlib";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const out = resolve(process.argv[2] ?? join(root, "build/site"));
const noGradle = process.argv.includes("--no-gradle");

if (!noGradle) {
  const tasks = [":composeApp:composeCompatibilityBrowserDistribution"];
  if (existsSync(join(root, "watermark/build.gradle.kts"))) tasks.push(":watermark:adminDecoder");
  execSync(`./gradlew ${tasks.join(" ")} --console=plain -q`, { cwd: root, stdio: "inherit" });
}

const dist = join(root, "composeApp/build/dist/composeWebCompatibility/productionExecutable");
if (!existsSync(join(dist, "index.html"))) throw new Error(`No Compose distribution at ${dist}`);
mkdirSync(out, { recursive: true });
// Drop outputs of earlier builds (hashed names change every build).
for (const n of readdirSync(out)) {
  if (/\.wasm(\.br)?$/.test(n) || ["fonts", "emoji", "wm", "composeResources"].includes(n)) rmSync(join(out, n), { recursive: true, force: true });
}

const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const hash = (buf) => createHash("sha256").update(buf).digest("hex").slice(0, 12);
const put = (rel, buf) => { const p = join(out, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, buf); };

// TTF -> WOFF2, converted once per distinct font (keyed by content) and cached across builds.
const woff2Cache = join(root, "build/woff2-cache");
function woff2All(files) {
  if (process.env.XPS_NO_WOFF2) return new Map();
  mkdirSync(woff2Cache, { recursive: true });
  const jobs = files.map((f) => ({ f, out: join(woff2Cache, `${hash(readFileSync(f))}.woff2`) }));
  const todo = jobs.filter((j) => !existsSync(j.out));
  if (todo.length) {
    const py = "import sys\nfrom fontTools.ttLib import TTFont\na=sys.argv[1:]\nfor i in range(0,len(a),2):\n  f=TTFont(a[i], recalcTimestamp=False); f.flavor='woff2'; f.save(a[i+1]+'.tmp')\n";
    try {
      execFileSync("python3", ["-I", "-c", py, ...todo.flatMap((j) => [j.f, j.out])], { stdio: ["ignore", "ignore", "pipe"] });
      for (const j of todo) writeFileSync(j.out, readFileSync(j.out + ".tmp")), rmSync(j.out + ".tmp");
    } catch (e) {
      console.warn(`build-site: WOFF2 conversion unavailable (python3 + fontTools + brotli), shipping TTF fonts: ${String(e.stderr || e.message).trim().split("\n").pop()}`);
      return new Map();
    }
  }
  return new Map(jobs.map((j) => [j.f, readFileSync(j.out)]));
}
const fontFiles = walk(dist).filter((f) => /^composeResources\/[^/]+\/files\/(fonts|emoji)\/[^/]+\.ttf$/.test(relative(dist, f).split("\\").join("/")));
const woff2 = woff2All(fontFiles);

const assets = {};
const precache = ["./", "bridge.js", "encoder-worker.js", "composeApp.js", "originWasmComposeApp.js", "manifest.webmanifest", "icons/icon.svg", "icons/icon-192.png"];
let skikoHashed = null;

for (const file of walk(dist)) {
  const rel = relative(dist, file).split("\\").join("/");
  if (rel.endsWith(".map") || rel === "_headers" || rel.endsWith(".LICENSE.txt")) continue;
  const m = /^composeResources\/[^/]+\/files\/(fonts|emoji)\/([^/]+)$/.exec(rel);
  const buf = (m && woff2.get(file)) || readFileSync(file);
  if (m) {
    const ext = woff2.has(file) ? ".woff2" : extname(m[2]);
    const name = `${m[1]}/${basename(m[2], extname(m[2]))}.${hash(buf)}${ext}`;
    put(name, buf);
    assets[rel] = name;
    continue;
  }
  if (rel === "skiko.wasm") {
    skikoHashed = `skiko.${hash(buf)}.wasm`;
    // The Wasm GC build already ships the same bytes under a webpack hash; reuse that file if identical.
    const twin = readdirSync(dist).find((n) => /^[0-9a-f]{16,}\.wasm$/.test(n) && statSync(join(dist, n)).size === buf.length && readFileSync(join(dist, n)).equals(buf));
    if (twin) skikoHashed = twin; else put(skikoHashed, buf);
    continue;
  }
  put(rel, buf);
}

// The JS fallback's skiko loader refers to "skiko.wasm" by name.
for (const f of ["skiko.mjs", "skikod8.mjs"]) {
  const p = join(out, f);
  if (skikoHashed && existsSync(p)) writeFileSync(p, readFileSync(p, "utf8").split('"skiko.wasm"').join(`"${skikoHashed}"`).split("'skiko.wasm'").join(`'${skikoHashed}'`));
}

// Watermark ES module for the encoder worker.
const wm = join(root, "watermark/build/admin-decoder");
if (existsSync(join(wm, "xps-watermark.mjs"))) {
  for (const f of walk(wm)) put(join("wm", relative(wm, f)), readFileSync(f));
} else console.warn("build-site: watermark module not built; exports will not be watermarked");

const wasm = readdirSync(out).filter((n) => /^[0-9a-f]{16,}\.wasm$/.test(n));
// Max-brotli copies of the Wasm files (~20% smaller than the CDN's on-the-fly brotli). The Pages
// Worker serves them with Content-Encoding: br (see serveWasm in src/worker/index.ts).
for (const n of readdirSync(out).filter((n) => /\.wasm$/.test(n))) {
  const br = join(out, n + ".br");
  if (existsSync(br) && statSync(br).mtimeMs >= statSync(join(out, n)).mtimeMs) continue;
  writeFileSync(br, brotliCompressSync(readFileSync(join(out, n)), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_LGWIN]: 24, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: statSync(join(out, n)).size } }));
}
const baseFonts = ["inter_regular", "inter_bold", "noto_sans_hebrew_regular", "noto_sans_hebrew_bold"].map((f) => Object.entries(assets).find(([k]) => k.endsWith(`/fonts/${f}.ttf`))?.[1]).filter(Boolean);
// Content-hashed files go to the service worker's long-lived cache; the rest to a per-build one.
const precacheHashed = [...wasm, ...baseFonts];
const emoji0 = Object.entries(assets).find(([k]) => k.endsWith("/emoji/emoji_0.ttf"))?.[1];
if (emoji0) precacheHashed.push(emoji0);
const allHashed = [...new Set([...wasm, ...Object.values(assets), ...(skikoHashed ? [skikoHashed] : [])])].sort();
if (existsSync(join(out, "wm/xps-watermark.mjs"))) precache.push(...walk(join(out, "wm")).map((f) => relative(out, f).split("\\").join("/")));

// index.html: asset map + preloads.
const inject = [
  `<script>window.__xpsAssets=${JSON.stringify(assets)};window.__xpsWasmPreload=${JSON.stringify(wasm)};</script>`,
  ...baseFonts.map((f) => `<link rel="preload" href="${f}" as="fetch" crossorigin="anonymous">`),
].join("\n  ");
const indexPath = join(out, "index.html");
writeFileSync(indexPath, readFileSync(indexPath, "utf8").replace("<!--XPS:PRELOAD-->", inject));

// Service worker: build id = hash of everything precached (hashed names already encode content).
const build = hash(Buffer.from(["index.html", ...precache, ...precacheHashed].map((p) => (p === "./" ? "" : p) + ":" + (existsSync(join(out, p)) && p !== "./" ? hash(readFileSync(join(out, p))) : "")).join("|")));
const swPath = join(out, "sw.js");
writeFileSync(swPath, readFileSync(swPath, "utf8").replace("__XPS_BUILD__", build).replace("__XPS_PRECACHE__", JSON.stringify(precache))
  .replace("__XPS_PRECACHE_HASHED__", JSON.stringify(precacheHashed)).replace("__XPS_HASHED__", JSON.stringify(allHashed)));

// Version-stamp the loader chain (see 4. above). Every rewrite must hit, or a stale loader could slip through.
const stamp = (file, from, to = from + "?v=" + build) => {
  const p = join(out, file);
  if (!existsSync(p)) return console.warn(`build-site: ${file} missing, not stamped`);
  const text = readFileSync(p, "utf8");
  if (!text.includes(from)) throw new Error(`build-site: ${JSON.stringify(from)} not found in ${file}; update the loader stamping`);
  writeFileSync(p, text.split(from).join(to));
};
stamp("index.html", '<script src="bridge.js">', `<script src="bridge.js?v=${build}">`);
stamp("index.html", '<script src="composeApp.js">', `<script src="composeApp.js?v=${build}">`);
stamp("index.html", "<script>window.__xpsAssets=", `<script>window.__xpsBuild=${JSON.stringify(build)};window.__xpsAssets=`);
stamp("composeApp.js", '"originWasmComposeApp.js"', `"originWasmComposeApp.js?v=${build}"`);
stamp("composeApp.js", '"originJsComposeApp.js"', `"originJsComposeApp.js?v=${build}"`);
stamp("bridge.js", '"encoder-worker.js"', `"encoder-worker.js?v=${build}"`);
if (existsSync(join(out, "wm/xps-watermark.mjs"))) {
  stamp("encoder-worker.js", '"wm/xps-watermark.mjs"', `"wm/xps-watermark.mjs?v=${build}"`);
  // The module's own relative imports ("./x.mjs"), so the whole module graph is one build.
  for (const f of readdirSync(join(out, "wm")).filter((n) => n.endsWith(".mjs"))) {
    const p = join(out, "wm", f);
    writeFileSync(p, readFileSync(p, "utf8").replace(/(["'])\.\/([\w.-]+\.mjs)\1/g, `$1./$2?v=${build}$1`));
  }
}

writeFileSync(join(out, "_headers"), [
  "# Compose app (generated by compose-app/scripts/build-site.mjs)",
  "/*.wasm", "  Cache-Control: public, max-age=31536000, immutable",
  "/fonts/*", "  Cache-Control: public, max-age=31536000, immutable",
  "/emoji/*", "  Cache-Control: public, max-age=31536000, immutable",
  "/sw.js", "  Cache-Control: no-cache",
  "/manifest.webmanifest", "  Cache-Control: no-cache",
  "",
].join("\n"));

const size = walk(out).reduce((a, f) => a + statSync(f).size, 0);
console.log(`build-site: ${out} (${(size / 1048576).toFixed(1)} MB, ${Object.keys(assets).length} hashed resources, build ${build})`);
