// Checks the admin/worker ES module (build/admin-decoder) from Node: embed throughput, and a
// round trip through ImageMagick (PNG / JPEG) using raw RGBA dumps.
// Usage: node watermark/scripts/node-check.mjs <image.png>...   (run ./gradlew :watermark:adminDecoder first)
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const wm = await import(pathToFileURL(join(here, "../build/admin-decoder/xps-watermark.mjs")).href);
const { embedWatermark, decodeWatermark, cellPxFor, stripAlign } = wm;

function embedStrips(rgba, w, h, id, scale, strip = 512) {
  const c = cellPxFor(scale);
  const a = stripAlign(c);
  const rows = Math.max(a, Math.floor(strip / a) * a);
  for (let y = 0; y < h; y += rows) {
    const sh = Math.min(rows, h - y);
    embedWatermark(rgba.subarray(y * w * 4, (y + sh) * w * 4), w, sh, y, h, id, c);
  }
}

// 1. Throughput on a synthetic 2076 x 4000 image (8.3 Mpx).
{
  const w = 2076, h = 4000;
  const px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < px.length; i++) px[i] = i % 4 === 3 ? 255 : ((i >> 2) % 997) * 7;
  for (const scale of [1, 2, 3, 4.5]) {
    embedStrips(px, w, h, "AAAAAAAAAAAA", scale); // warm-up
    const t0 = performance.now();
    embedStrips(px, w, h, "nkK7GGeOg7WR", scale);
    const ms = performance.now() - t0;
    console.log(`embed scale ${scale} cell ${cellPxFor(scale)}: ${(ms / ((w * h) / 1e6)).toFixed(1)} ms/Mpx (${ms.toFixed(0)} ms for ${((w * h) / 1e6).toFixed(1)} Mpx)`);
  }
}

// 2. Round trips on real images.
const tmp = mkdtempSync(join(tmpdir(), "xpswm-"));
const raw = (file) => {
  const [w, h] = execFileSync("identify", ["-format", "%w %h", file + "[0]"]).toString().trim().split(" ").map(Number);
  const out = join(tmp, "x.rgba");
  execFileSync("convert", [file + "[0]", "-depth", "8", `rgba:${out}`]);
  return { w, h, px: new Uint8ClampedArray(readFileSync(out)) };
};
try {
  for (const file of process.argv.slice(2)) {
    const { w, h, px } = raw(file);
    embedStrips(px, w, h, "Zz09_-AbCdEf", 2);
    const rawPath = join(tmp, "m.rgba");
    writeFileSync(rawPath, px);
    const png = join(tmp, "m.png");
    const jpg = join(tmp, "m.jpg");
    execFileSync("convert", ["-size", `${w}x${h}`, "-depth", "8", `rgba:${rawPath}`, png]);
    execFileSync("convert", [png, "-quality", "85", jpg]);
    for (const f of [png, jpg]) {
      const t = raw(f);
      const t0 = performance.now();
      const r = decodeWatermark(t.px, t.w, t.h);
      console.log(`${file.split("/").pop()} ${f.endsWith(".png") ? "png" : "jpeg-q85"}: ${JSON.stringify(r)} in ${(performance.now() - t0).toFixed(0)} ms`);
    }
    const plain = raw(file);
    const t0 = performance.now();
    console.log(`${file.split("/").pop()} unmarked: ${JSON.stringify(decodeWatermark(plain.px, plain.w, plain.h))} in ${(performance.now() - t0).toFixed(0)} ms`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
