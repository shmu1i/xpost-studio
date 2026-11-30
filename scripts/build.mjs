// Builds the whole site into dist/ for Cloudflare Pages (advanced mode) and local preview:
//
//   dist/                 Compose app (site root): index.html, wasm, js, fonts, manifest, sw.js
//   dist/classic/         classic React editor (Vite, base /classic/)
//   dist/admin/           admin page (admin/) + dist/admin/wm/ watermark decoder (Kotlin/JS)
//   dist/_worker.js       the Worker (src/worker) bundled for Pages advanced mode
//   dist/_routes.json     which paths invoke the Worker
//   dist/_headers         caching + security headers (Compose's own _headers rules first)
//
// Usage: node scripts/build.mjs [--skip-typecheck] [--skip-compose] [--skip-classic] [--skip-wm]
//   --skip-compose keeps whatever Compose output is already in dist/ (fast iteration on the rest).
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
const COMPOSE = join(ROOT, "compose-app");
const args = new Set(process.argv.slice(2));
const isWin = process.platform === "win32";

const step = (msg) => console.log(`\n\x1b[1m▶ ${msg}\x1b[0m`);
const warn = (msg) => console.warn(`\x1b[33m⚠ ${msg}\x1b[0m`);
function run(cmd, argv, cwd = ROOT) {
  execFileSync(cmd, argv, { cwd, stdio: "inherit", shell: isWin });
}
const bin = (name) => join(ROOT, "node_modules", ".bin", isWin ? `${name}.cmd` : name);
const gradle = (...tasks) => run(join(COMPOSE, isWin ? "gradlew.bat" : "gradlew"), [...tasks, "--console=plain"], COMPOSE);

/* ------------------------------------------------------------ typecheck */
if (!args.has("--skip-typecheck")) {
  step("Typecheck (tsc -b)");
  run(bin("tsc"), ["-b"]);
}

/* -------------------------------------------------------------- compose */
const SITE_FILES = new Set([".assetsignore", "_worker.js", "_routes.json"]);
if (!args.has("--skip-compose")) {
  step("Compose app -> dist/");
  rmSync(DIST, { recursive: true, force: true });
  mkdirSync(DIST, { recursive: true });
  const buildSite = join(COMPOSE, "scripts", "build-site.mjs");
  if (existsSync(buildSite)) {
    run(process.execPath, [buildSite, DIST]);
  } else {
    warn("compose-app/scripts/build-site.mjs not found; using the raw compatibility distribution.");
    gradle(":composeApp:composeCompatibilityBrowserDistribution");
    const out = join(COMPOSE, "composeApp/build/dist/composeWebCompatibility/productionExecutable");
    cpSync(out, DIST, { recursive: true, filter: (src) => !src.endsWith(".map") });
  }
} else {
  // Keep the Compose output, drop everything this script generates itself.
  for (const d of ["classic", "admin"]) rmSync(join(DIST, d), { recursive: true, force: true });
  for (const f of SITE_FILES) rmSync(join(DIST, f), { force: true });
}
if (!existsSync(join(DIST, "index.html"))) throw new Error("dist/index.html missing: the Compose build produced no site");
// Compose's own header rules (if it emits any) are merged first, below. They are remembered outside
// dist/ so a --skip-compose rebuild does not mistake the generated file for Compose's.
const COMPOSE_HEADERS = join(ROOT, "node_modules", ".cache", "xps-compose-headers.txt");
if (!args.has("--skip-compose")) {
  mkdirSync(dirname(COMPOSE_HEADERS), { recursive: true });
  writeFileSync(COMPOSE_HEADERS, existsSync(join(DIST, "_headers")) ? readFileSync(join(DIST, "_headers"), "utf8") : "");
}
const composeHeaders = existsSync(COMPOSE_HEADERS) ? readFileSync(COMPOSE_HEADERS, "utf8") : "";

/* -------------------------------------------------------------- classic */
if (!args.has("--skip-classic")) {
  step("Classic editor (Vite) -> dist/classic/");
  run(bin("vite"), ["build"]);
}

/* ---------------------------------------------------------------- admin */
step("Admin page -> dist/admin/");
cpSync(join(ROOT, "admin"), join(DIST, "admin"), { recursive: true });
if (!args.has("--skip-wm")) {
  const wmDir = join(COMPOSE, "watermark");
  if (existsSync(wmDir)) {
    try {
      gradle(":watermark:adminDecoder");
      const out = join(wmDir, "build", "admin-decoder");
      if (!existsSync(out)) throw new Error(`${relative(ROOT, out)} was not produced`);
      cpSync(out, join(DIST, "admin", "wm"), { recursive: true, filter: (src) => !src.endsWith(".map") });
    } catch (e) {
      warn(`Watermark decoder not built (${e.message}); the admin page will verify metadata only.`);
    }
  } else {
    warn("compose-app/watermark does not exist yet; the admin page will verify metadata only.");
  }
}

/* --------------------------------------------------------------- worker */
step("Worker -> dist/_worker.js (Pages advanced mode)");
run(bin("esbuild"), [
  "src/worker/index.ts", "--bundle", "--format=esm", "--platform=neutral", "--target=es2022",
  "--main-fields=module,main", "--external:node:*", "--minify-syntax", `--outfile=${join(DIST, "_worker.js")}`, "--log-level=warning",
]);
// Only these paths invoke the Worker on Pages; everything else is a plain static file.
// Keep in sync with run_worker_first in wrangler.dev.jsonc (local Workers-mode dev).
writeFileSync(join(DIST, "_routes.json"), JSON.stringify({
  version: 1,
  // The Compose Wasm files go through the Worker so it can serve their pre-compressed (max brotli) copies.
  include: ["/api/*", "/classic", "/classic/*", "/admin", "/admin/*", ...readdirSync(DIST).filter((n) => /\.wasm$/.test(n) && existsSync(join(DIST, n + ".br"))).map((n) => "/" + n)],
  exclude: ["/classic/assets/*", "/admin/wm/*"],
}, null, 2) + "\n");
// No .assetsignore: Pages would publish it as a file. Pages never serves _worker.js/_routes.json;
// only local Workers-mode dev (wrangler.dev.jsonc) can see them, which is harmless.

/* -------------------------------------------------------------- headers */
step("Headers -> dist/_headers");
writeFileSync(join(DIST, "_headers"), buildHeaders(composeHeaders));
console.log(readFileSync(join(DIST, "_headers"), "utf8"));

const total = du(DIST);
console.log(`\nDone: dist/ ${(total.bytes / 1024 / 1024).toFixed(1)} MB in ${total.files} files.`);

/* ============================================================ helpers */

/**
 * Pages/Workers `_headers` semantics: every matching rule applies, and a header set by two rules
 * gets both values joined with a comma. So each path must get Cache-Control from exactly one
 * rule: root files get exact-path rules (hashed name -> immutable), folders get one splat rule,
 * and anything Compose's own _headers already covers is left to it.
 */
function buildHeaders(composeText) {
  const IMMUTABLE = "public, max-age=31536000, immutable";
  // Unhashed files keep their URL across deploys: always revalidate (a cheap 304 via ETag), so a
  // deploy is never hidden behind an hour of HTTP cache.
  const REVALIDATE = "no-cache";
  const composeRules = parseHeaders(composeText);
  const covered = (path) => composeRules.some((r) => globToRegex(r.path).test(path) && r.headers.some((h) => /^cache-control$/i.test(h.name)));

  const rules = [];
  const add = (path, ...headers) => {
    if (covered(path) || composeRules.some((r) => r.path === path)) return;
    rules.push(`${path}\n${headers.map((h) => `  ${h}`).join("\n")}`);
  };

  // Every response: security headers (names that no other rule sets).
  if (!composeRules.some((r) => r.path === "/*")) {
    rules.push(["/*", "  X-Content-Type-Options: nosniff", "  Referrer-Policy: strict-origin-when-cross-origin"].join("\n"));
  }
  // Entry points must revalidate so a deploy is picked up immediately.
  for (const p of ["/", "/index.html", "/sw.js", "/manifest.webmanifest"]) add(p, "Cache-Control: no-cache");
  // Content-addressed folders.
  for (const dir of ["classic/assets", "fonts", "emoji"]) if (existsSync(join(DIST, dir))) add(`/${dir}/*`, `Cache-Control: ${IMMUTABLE}`);
  for (const dir of ["composeResources", "wm", "icons"]) if (existsSync(join(DIST, dir))) add(`/${dir}/*`, `Cache-Control: ${REVALIDATE}`);
  add("/admin/*", "Cache-Control: no-store");
  // Root-level files: hashed names are immutable, the rest (loader scripts, skiko glue) revalidate.
  for (const name of readdirSync(DIST).sort()) {
    const full = join(DIST, name);
    if (statSync(full).isDirectory() || name.startsWith("_") || name.startsWith(".") || name === "index.html") continue;
    if (["sw.js", "manifest.webmanifest"].includes(name)) continue;
    add(`/${name}`, `Cache-Control: ${isHashed(name) ? IMMUTABLE : REVALIDATE}`);
  }
  const all = [composeText.trim(), ...rules].filter(Boolean);
  if (all.length > 100) warn(`_headers has ${all.length} rules; Pages allows 100.`);
  return "# Generated by scripts/build.mjs. Compose app rules (if any) come first.\n" + all.join("\n\n") + "\n";
}

/** True for names that carry a content hash: webpack's 20-hex names, or Vite-style name-<hash>.ext. */
function isHashed(name) {
  return /(^|[.-])[0-9a-f]{16,}(\.|$)/i.test(name) || /-[A-Za-z0-9_-]{8,}\.[a-z0-9]+$/.test(name) && /\d/.test(name);
}

function parseHeaders(text) {
  const rules = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, "");
    if (!line || line.trimStart().startsWith("#")) continue;
    if (!/^\s/.test(line)) rules.push({ path: line.trim(), headers: [] });
    else if (rules.length) {
      const m = line.trim().match(/^!?\s*([^:]+):?\s*(.*)$/);
      if (m) rules[rules.length - 1].headers.push({ name: m[1].trim(), value: m[2] });
    }
  }
  return rules;
}

function globToRegex(pattern) {
  const p = pattern.replace(/^https?:\/\/[^/]+/, "");
  const re = p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/:[A-Za-z]\w*/g, "[^/]+");
  return new RegExp(`^${re}$`);
}

function du(dir) {
  let bytes = 0, files = 0;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) { const r = du(full); bytes += r.bytes; files += r.files; }
    else { bytes += st.size; files++; }
  }
  return { bytes, files };
}
