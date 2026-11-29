// Builds the Compose web app into a deployable site directory.
//   node compose-app/scripts/build-site.mjs <outDir> [--no-gradle]
// 1. Gradle: composeCompatibilityBrowserDistribution (Wasm GC build + Kotlin/JS fallback) and the
//    watermark ES module (:watermark:adminDecoder) used by the export worker.
// 2. Copies the distribution (no source maps), gives fonts/emoji and the duplicate skiko.wasm
//    content-hashed names, and writes the path map into index.html (window.__xpsAssets), with
//    <link rel=preload> for the base fonts and the Wasm files so they download in parallel.
// 3. Fills the service worker's build id + precache list and writes the site's _headers rules.
import { execSync } from "node:child_process";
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
  if (/\.wasm$/.test(n) || ["fonts", "emoji", "wm", "composeResources"].includes(n)) rmSync(join(out, n), { recursive: true, force: true });
}

const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const hash = (buf) => createHash("sha256").update(buf).digest("hex").slice(0, 12);
const put = (rel, buf) => { const p = join(out, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, buf); };

const assets = {};
const precache = ["./", "index.html", "bridge.js", "encoder-worker.js", "composeApp.js", "originWasmComposeApp.js", "manifest.webmanifest", "icons/icon.svg", "icons/icon-192.png"];
let skikoHashed = null;

for (const file of walk(dist)) {
  const rel = relative(dist, file).split("\\").join("/");
  if (rel.endsWith(".map") || rel === "_headers" || rel.endsWith(".LICENSE.txt")) continue;
  const buf = readFileSync(file);
  const m = /^composeResources\/[^/]+\/files\/(fonts|emoji)\/([^/]+)$/.exec(rel);
  if (m) {
    const name = `${m[1]}/${basename(m[2], extname(m[2]))}.${hash(buf)}${extname(m[2])}`;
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
const baseFonts = ["inter_regular", "inter_bold", "noto_sans_hebrew_regular", "noto_sans_hebrew_bold"].map((f) => Object.entries(assets).find(([k]) => k.endsWith(`/fonts/${f}.ttf`))?.[1]).filter(Boolean);
precache.push(...wasm, ...baseFonts);
const emoji0 = Object.entries(assets).find(([k]) => k.endsWith("/emoji/emoji_0.ttf"))?.[1];
if (emoji0) precache.push(emoji0);
if (existsSync(join(out, "wm/xps-watermark.mjs"))) precache.push(...walk(join(out, "wm")).map((f) => relative(out, f).split("\\").join("/")));

// index.html: asset map + preloads.
const inject = [
  `<script>window.__xpsAssets=${JSON.stringify(assets)};window.__xpsWasmPreload=${JSON.stringify(wasm)};</script>`,
  ...baseFonts.map((f) => `<link rel="preload" href="${f}" as="fetch" crossorigin="anonymous">`),
].join("\n  ");
const indexPath = join(out, "index.html");
writeFileSync(indexPath, readFileSync(indexPath, "utf8").replace("<!--XPS:PRELOAD-->", inject));

// Service worker: build id = hash of everything precached.
const build = hash(Buffer.from(precache.map((p) => (p === "./" ? "" : p) + ":" + (existsSync(join(out, p)) && p !== "./" ? hash(readFileSync(join(out, p))) : "")).join("|")));
const swPath = join(out, "sw.js");
writeFileSync(swPath, readFileSync(swPath, "utf8").replace("__XPS_BUILD__", build).replace("__XPS_PRECACHE__", JSON.stringify(precache)));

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
