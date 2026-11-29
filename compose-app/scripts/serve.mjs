// Static server for the wasmJs distribution with on-the-fly (cached) brotli/gzip, like a CDN.
// Usage: node scripts/serve.mjs [dir] [port]
import { createServer } from "node:http";
import { readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { brotliCompressSync, gzipSync, constants } from "node:zlib";

const ROOT = process.argv[2] ?? "composeApp/build/dist/wasmJs/productionExecutable";
const PORT = Number(process.argv[3] ?? 8090);
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm",
  ".ttf": "font/ttf", ".otf": "font/otf", ".woff2": "font/woff2", ".json": "application/json", ".png": "image/png",
  ".svg": "image/svg+xml", ".map": "application/json", ".txt": "text/plain", ".cvr": "application/octet-stream",
};
const cache = new Map();
createServer((req, res) => {
  let path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (path.endsWith("/")) path += "index.html";
  const file = normalize(join(ROOT, path));
  if (!file.startsWith(normalize(ROOT))) return res.writeHead(403).end();
  let st;
  try { st = statSync(file); } catch { res.writeHead(404); return res.end("not found"); }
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
}).listen(PORT, () => console.log(`serving ${ROOT} on http://localhost:${PORT}`));
