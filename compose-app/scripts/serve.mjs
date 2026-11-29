// Static server for the built site with on-the-fly (cached) brotli/gzip, like a CDN, and an /api proxy.
// Usage: API_UPSTREAM=<origin> node scripts/serve.mjs [dir] [port]
//   dir defaults to build/site (node scripts/build-site.mjs). /api/* is forwarded to $API_UPSTREAM
//   (e.g. a `wrangler pages dev` on :8788, or a deployment); without it, /api returns 502.
import { createServer } from "node:http";
import { readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { brotliCompressSync, gzipSync, constants } from "node:zlib";

const ROOT = process.argv[2] ?? "build/site";
const PORT = Number(process.argv[3] ?? 8090);
const UPSTREAM = process.env.API_UPSTREAM?.replace(/\/$/, "");
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm",
  ".ttf": "font/ttf", ".otf": "font/otf", ".woff2": "font/woff2", ".json": "application/json", ".png": "image/png",
  ".svg": "image/svg+xml", ".map": "application/json", ".txt": "text/plain", ".cvr": "application/octet-stream", ".webmanifest": "application/manifest+json",
};
const cache = new Map();

async function proxy(req, res) {
  if (!UPSTREAM) { res.writeHead(502, { "content-type": "text/plain" }); return res.end("Set API_UPSTREAM to proxy /api"); }
  const body = req.method === "POST" ? await new Promise((r) => { const c = []; req.on("data", (d) => c.push(d)); req.on("end", () => r(Buffer.concat(c))); }) : undefined;
  const headers = { "content-type": req.headers["content-type"] ?? "application/json" };
  // Present the upstream's own origin so origin-restricted endpoints (POST /api/exports) accept local tests.
  if (req.method === "POST") headers.origin = UPSTREAM;
  const r = await fetch(UPSTREAM + req.url, { method: req.method, headers, body });
  const buf = Buffer.from(await r.arrayBuffer());
  res.writeHead(r.status, { "content-type": r.headers.get("content-type") ?? "application/octet-stream", "cache-control": "no-store" });
  res.end(buf);
}

createServer((req, res) => {
  if (req.url.startsWith("/api/")) return void proxy(req, res).catch((e) => { res.writeHead(502); res.end(String(e)); });
  let path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (path.endsWith("/")) path += "index.html";
  let file = normalize(join(ROOT, path));
  if (!file.startsWith(normalize(ROOT))) return res.writeHead(403).end();
  let st;
  try { st = statSync(file); } catch {
    if (!extname(path)) { file = join(ROOT, "index.html"); st = statSync(file); } // SPA fallback (e.g. /share)
    else { res.writeHead(404); return res.end("not found"); }
  }
  const type = MIME[extname(file)] ?? "application/octet-stream";
  const ae = req.headers["accept-encoding"] ?? "";
  const enc = /\bbr\b/.test(ae) ? "br" : /\bgzip\b/.test(ae) ? "gzip" : null;
  const key = `${file}|${enc}|${st.mtimeMs}`;
  let body = cache.get(key);
  if (!body) {
    const raw = readFileSync(file);
    body = enc === "br" ? brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }) : enc === "gzip" ? gzipSync(raw, { level: 6 }) : raw;
    cache.set(key, body);
  }
  const h = { "content-type": type, "content-length": body.length, "cache-control": "no-store", vary: "accept-encoding" };
  if (enc) h["content-encoding"] = enc;
  res.writeHead(200, h);
  res.end(req.method === "HEAD" ? undefined : body);
}).listen(PORT, () => console.log(`serving ${ROOT} on http://localhost:${PORT}` + (UPSTREAM ? ` (api -> ${UPSTREAM})` : "")));
