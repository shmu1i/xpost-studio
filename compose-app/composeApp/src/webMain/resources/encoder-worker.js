// XPost Studio export encoder (module Web Worker).
// Receives the rendered image in horizontal strips of RGBA pixels and encodes it off the main
// thread: PNG (own writer, deflate via CompressionStream), JPEG (own streaming baseline encoder),
// WebP (OffscreenCanvas). Writes metadata (PNG tEXt/iTXt, JPEG APP1 XMP + COM, WebP XMP chunk)
// and embeds the invisible watermark per strip when the watermark module is available.
//
// Protocol (main -> worker):
//   { cmd: "begin", id, format, width, height, quality, text: [[k, v]...], xmp, wm: { exportId, cellPx } | null }
//   { cmd: "strip", id, y, height, rgba: ArrayBuffer (transferred) }
//   { cmd: "end", id }
//   { cmd: "hold", id, width, height }  (then strip/end as above: keeps the raw pixels, encodes nothing)
//   { cmd: "finalize", id, src: <held id>, format, quality, text, xmp, wm }  (watermark + encode a held render)
//   { cmd: "drop", id }  (forget a held render)
//   { cmd: "expect", id, lines: ArrayBuffer of Int32 [left, top, right, bottom]... }  (text line boxes to check for ink; before the first strip)
// Worker -> main: { ev: "ready", id, watermark: bool } | { ev: "ack", id, y } | { ev: "held", id, ink } | { ev: "done", id, blob, mime, watermarked, ink } | { ev: "error", id, message }
//   ink: "checked/missing/firstMissingY" when lines were expected (see inkStrip), else null.

let wm = null;
const wmReady = import(new URL("wm/xps-watermark.mjs", self.location.href).href)
  .then((m) => { wm = m; })
  .catch(() => { wm = null; });

/* ------------------------------------------------------------------ CRC32 */
const CRC = new Uint32Array(256);
for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; }
function crc32(buf, crc = 0xffffffff) { for (let i = 0; i < buf.length; i++) crc = CRC[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8); return crc; }
const enc = new TextEncoder();

/* -------------------------------------------------------------------- PNG */
function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, (crc32(out.subarray(4, 8 + data.length)) ^ 0xffffffff) >>> 0);
  return out;
}
function latin1(s) { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = Math.min(255, s.charCodeAt(i)); return b; }
function textChunk(k, v) {
  const ascii = /^[\x20-\x7e]*$/.test(v);
  if (ascii) return pngChunk("tEXt", concat([latin1(k), new Uint8Array([0]), latin1(v)]));
  return pngChunk("iTXt", concat([latin1(k), new Uint8Array([0, 0, 0, 0, 0]), enc.encode(v)]));
}
function concat(parts) { let n = 0; for (const p of parts) n += p.length; const o = new Uint8Array(n); let at = 0; for (const p of parts) { o.set(p, at); at += p.length; } return o; }

class PngWriter {
  constructor(w, h, text, xmp) {
    this.w = w; this.h = h; this.parts = [];
    this.parts.push(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const ihdr = new Uint8Array(13); const dv = new DataView(ihdr.buffer);
    dv.setUint32(0, w); dv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB (exports are opaque)
    this.parts.push(pngChunk("IHDR", ihdr));
    for (const [k, v] of text) this.parts.push(textChunk(k, v));
    if (xmp) this.parts.push(pngChunk("iTXt", concat([latin1("XML:com.adobe.xmp"), new Uint8Array([0, 0, 0, 0, 0]), enc.encode(xmp)])));
    this.prev = new Uint8Array(w * 3); this.cur = new Uint8Array(w * 3);
    this.cands = [new Uint8Array(1 + w * 3), new Uint8Array(1 + w * 3), new Uint8Array(1 + w * 3), new Uint8Array(1 + w * 3)];
    const cs = new CompressionStream("deflate");
    this.writer = cs.writable.getWriter();
    this.reading = this.collect(cs.readable.getReader());
    this.idat = [];
  }
  async collect(reader) {
    let pend = []; let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      pend.push(value); size += value.length;
      if (size >= 1 << 20) { this.idat.push(pngChunk("IDAT", concat(pend))); pend = []; size = 0; }
    }
    if (size) this.idat.push(pngChunk("IDAT", concat(pend)));
  }
  async rows(rgba, nrows) {
    const w = this.w, bpr = w * 3;
    const out = new Uint8Array(nrows * (1 + bpr)); let o = 0;
    for (let r = 0; r < nrows; r++) {
      const cur = this.cur, prev = this.prev;
      for (let x = 0, s = r * w * 4; x < bpr; x += 3, s += 4) { cur[x] = rgba[s]; cur[x + 1] = rgba[s + 1]; cur[x + 2] = rgba[s + 2]; }
      // Filters: 1 Sub, 2 Up, 4 Paeth, 0 None; pick the smallest sum of |signed bytes|.
      const [fs, fu, fp, fn] = this.cands; fs[0] = 1; fu[0] = 2; fp[0] = 4; fn[0] = 0;
      let ss = 0, su = 0, sp = 0, sn = 0;
      for (let i = 0; i < bpr; i++) {
        const a = i >= 3 ? cur[i - 3] : 0, b = prev[i], c = i >= 3 ? prev[i - 3] : 0, v = cur[i];
        const vs = (v - a) & 255, vu = (v - b) & 255;
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        const vp = (v - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
        fs[i + 1] = vs; fu[i + 1] = vu; fp[i + 1] = vp; fn[i + 1] = v;
        ss += vs < 128 ? vs : 256 - vs; su += vu < 128 ? vu : 256 - vu; sp += vp < 128 ? vp : 256 - vp; sn += v < 128 ? v : 256 - v;
      }
      let best = fn, bs = sn;
      if (ss < bs) { best = fs; bs = ss; } if (su < bs) { best = fu; bs = su; } if (sp < bs) { best = fp; bs = sp; }
      out.set(best, o); o += 1 + bpr;
      this.prev = cur; this.cur = prev;
    }
    await this.writer.write(out);
  }
  async finish() {
    await this.writer.close();
    await this.reading;
    return new Blob([...this.parts, ...this.idat, pngChunk("IEND", new Uint8Array(0))], { type: "image/png" });
  }
}

/* ------------------------------------------------------------------- JPEG */
// Baseline JPEG, 4:2:0, standard Huffman tables, AAN float DCT. Streams 16-row MCU bands.
const ZZ = [0,1,5,6,14,15,27,28,2,4,7,13,16,26,29,42,3,8,12,17,25,30,41,43,9,11,18,24,31,40,44,53,10,19,23,32,39,45,52,54,20,22,33,38,46,51,55,60,21,34,37,47,50,56,59,61,35,36,48,49,57,58,62,63];
const YQ = [16,11,10,16,24,40,51,61,12,12,14,19,26,58,60,55,14,13,16,24,40,57,69,56,14,17,22,29,51,87,80,62,18,22,37,56,68,109,103,77,24,35,55,64,81,104,113,92,49,64,78,87,103,121,120,101,72,92,95,98,112,100,103,99];
const CQ = [17,18,24,47,99,99,99,99,18,21,26,66,99,99,99,99,24,26,56,99,99,99,99,99,47,66,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99];
const DC_L_N = [0,1,5,1,1,1,1,1,1,0,0,0,0,0,0,0], DC_L_V = [0,1,2,3,4,5,6,7,8,9,10,11];
const DC_C_N = [0,3,1,1,1,1,1,1,1,1,1,0,0,0,0,0], DC_C_V = DC_L_V;
const AC_L_N = [0,2,1,3,3,2,4,3,5,5,4,4,0,0,1,0x7d];
const AC_L_V = [0x01,0x02,0x03,0x00,0x04,0x11,0x05,0x12,0x21,0x31,0x41,0x06,0x13,0x51,0x61,0x07,0x22,0x71,0x14,0x32,0x81,0x91,0xa1,0x08,0x23,0x42,0xb1,0xc1,0x15,0x52,0xd1,0xf0,0x24,0x33,0x62,0x72,0x82,0x09,0x0a,0x16,0x17,0x18,0x19,0x1a,0x25,0x26,0x27,0x28,0x29,0x2a,0x34,0x35,0x36,0x37,0x38,0x39,0x3a,0x43,0x44,0x45,0x46,0x47,0x48,0x49,0x4a,0x53,0x54,0x55,0x56,0x57,0x58,0x59,0x5a,0x63,0x64,0x65,0x66,0x67,0x68,0x69,0x6a,0x73,0x74,0x75,0x76,0x77,0x78,0x79,0x7a,0x83,0x84,0x85,0x86,0x87,0x88,0x89,0x8a,0x92,0x93,0x94,0x95,0x96,0x97,0x98,0x99,0x9a,0xa2,0xa3,0xa4,0xa5,0xa6,0xa7,0xa8,0xa9,0xaa,0xb2,0xb3,0xb4,0xb5,0xb6,0xb7,0xb8,0xb9,0xba,0xc2,0xc3,0xc4,0xc5,0xc6,0xc7,0xc8,0xc9,0xca,0xd2,0xd3,0xd4,0xd5,0xd6,0xd7,0xd8,0xd9,0xda,0xe1,0xe2,0xe3,0xe4,0xe5,0xe6,0xe7,0xe8,0xe9,0xea,0xf1,0xf2,0xf3,0xf4,0xf5,0xf6,0xf7,0xf8,0xf9,0xfa];
const AC_C_N = [0,2,1,2,4,4,3,4,7,5,4,4,0,1,2,0x77];
const AC_C_V = [0x00,0x01,0x02,0x03,0x11,0x04,0x05,0x21,0x31,0x06,0x12,0x41,0x51,0x07,0x61,0x71,0x13,0x22,0x32,0x81,0x08,0x14,0x42,0x91,0xa1,0xb1,0xc1,0x09,0x23,0x33,0x52,0xf0,0x15,0x62,0x72,0xd1,0x0a,0x16,0x24,0x34,0xe1,0x25,0xf1,0x17,0x18,0x19,0x1a,0x26,0x27,0x28,0x29,0x2a,0x35,0x36,0x37,0x38,0x39,0x3a,0x43,0x44,0x45,0x46,0x47,0x48,0x49,0x4a,0x53,0x54,0x55,0x56,0x57,0x58,0x59,0x5a,0x63,0x64,0x65,0x66,0x67,0x68,0x69,0x6a,0x73,0x74,0x75,0x76,0x77,0x78,0x79,0x7a,0x82,0x83,0x84,0x85,0x86,0x87,0x88,0x89,0x8a,0x92,0x93,0x94,0x95,0x96,0x97,0x98,0x99,0x9a,0xa2,0xa3,0xa4,0xa5,0xa6,0xa7,0xa8,0xa9,0xaa,0xb2,0xb3,0xb4,0xb5,0xb6,0xb7,0xb8,0xb9,0xba,0xc2,0xc3,0xc4,0xc5,0xc6,0xc7,0xc8,0xc9,0xca,0xd2,0xd3,0xd4,0xd5,0xd6,0xd7,0xd8,0xd9,0xda,0xe2,0xe3,0xe4,0xe5,0xe6,0xe7,0xe8,0xe9,0xea,0xf2,0xf3,0xf4,0xf5,0xf6,0xf7,0xf8,0xf9,0xfa];

function huffTable(nrcodes, values) {
  const codes = [], lens = []; let code = 0, k = 0;
  for (let l = 1; l <= 16; l++) { for (let j = 0; j < nrcodes[l - 1]; j++) { codes[values[k]] = code; lens[values[k]] = l; code++; k++; } code <<= 1; }
  return { codes, lens };
}
const HDCL = huffTable(DC_L_N, DC_L_V), HDCC = huffTable(DC_C_N, DC_C_V), HACL = huffTable(AC_L_N, AC_L_V), HACC = huffTable(AC_C_N, AC_C_V);
const AAN = [1, 1.387039845, 1.306562965, 1.175875602, 1, 0.785694958, 0.5411961, 0.275899379];

class JpegWriter {
  constructor(w, h, quality, comment, xmp) {
    this.w = w; this.h = h;
    const q = Math.max(1, Math.min(100, Math.round(quality * 100)));
    const sf = q < 50 ? Math.floor(5000 / q) : 200 - q * 2;
    this.yq = new Uint8Array(64); this.cq = new Uint8Array(64);
    for (let i = 0; i < 64; i++) {
      this.yq[ZZ[i]] = Math.max(1, Math.min(255, Math.floor((YQ[i] * sf + 50) / 100)));
      this.cq[ZZ[i]] = Math.max(1, Math.min(255, Math.floor((CQ[i] * sf + 50) / 100)));
    }
    this.fy = new Float32Array(64); this.fc = new Float32Array(64);
    for (let r = 0, k = 0; r < 8; r++) for (let c = 0; c < 8; c++, k++) {
      this.fy[k] = 1 / (this.yq[ZZ[k]] * AAN[r] * AAN[c] * 8);
      this.fc[k] = 1 / (this.cq[ZZ[k]] * AAN[r] * AAN[c] * 8);
    }
    this.out = []; this.buf = new Uint8Array(1 << 16); this.bp = 0;
    this.bitBuf = 0; this.bitCnt = 0; this.dcY = 0; this.dcU = 0; this.dcV = 0;
    this.carry = null; // rows not yet forming a full 16-row band
    this.header(comment, xmp);
  }
  byte(b) { if (this.bp === this.buf.length) { this.out.push(this.buf); this.buf = new Uint8Array(1 << 16); this.bp = 0; } this.buf[this.bp++] = b; }
  word(v) { this.byte((v >> 8) & 255); this.byte(v & 255); }
  bytes(a) { for (let i = 0; i < a.length; i++) this.byte(a[i]); }
  header(comment, xmp) {
    this.word(0xffd8);
    this.word(0xffe0); this.word(16); this.bytes([0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
    if (xmp) {
      const ns = enc.encode("http://ns.adobe.com/xap/1.0/\0"), x = enc.encode(xmp);
      if (ns.length + x.length + 2 < 65535) { this.word(0xffe1); this.word(ns.length + x.length + 2); this.bytes(ns); this.bytes(x); }
    }
    if (comment) { const c = enc.encode(comment).subarray(0, 65000); this.word(0xfffe); this.word(c.length + 2); this.bytes(c); }
    this.word(0xffdb); this.word(132); this.byte(0); for (let i = 0; i < 64; i++) this.byte(this.yq[i]);
    this.byte(1); for (let i = 0; i < 64; i++) this.byte(this.cq[i]);
    this.word(0xffc0); this.word(17); this.byte(8); this.word(this.h); this.word(this.w); this.byte(3);
    this.bytes([1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
    this.word(0xffc4); this.word(0x01a2);
    const ht = (cls, n, v) => { this.byte(cls); this.bytes(n); this.bytes(v); };
    ht(0x00, DC_L_N, DC_L_V); ht(0x10, AC_L_N, AC_L_V); ht(0x01, DC_C_N, DC_C_V); ht(0x11, AC_C_N, AC_C_V);
    this.word(0xffda); this.word(12); this.byte(3); this.bytes([1, 0, 2, 0x11, 3, 0x11]); this.bytes([0, 0x3f, 0]);
  }
  bits(code, len) {
    this.bitBuf = (this.bitBuf << len) | code; this.bitCnt += len;
    while (this.bitCnt >= 8) { const b = (this.bitBuf >>> (this.bitCnt - 8)) & 255; this.byte(b); if (b === 255) this.byte(0); this.bitCnt -= 8; }
    this.bitBuf &= (1 << this.bitCnt) - 1;
  }
  block(data, fdtbl, dc, dcT, acT) {
    // AAN forward DCT, rows then columns
    for (let i = 0; i < 64; i += 8) {
      const t0 = data[i] + data[i + 7], t7 = data[i] - data[i + 7], t1 = data[i + 1] + data[i + 6], t6 = data[i + 1] - data[i + 6];
      const t2 = data[i + 2] + data[i + 5], t5 = data[i + 2] - data[i + 5], t3 = data[i + 3] + data[i + 4], t4 = data[i + 3] - data[i + 4];
      let t10 = t0 + t3, t13 = t0 - t3, t11 = t1 + t2, t12 = t1 - t2;
      data[i] = t10 + t11; data[i + 4] = t10 - t11;
      const z1 = (t12 + t13) * 0.707106781; data[i + 2] = t13 + z1; data[i + 6] = t13 - z1;
      t10 = t4 + t5; t11 = t5 + t6; t12 = t6 + t7;
      const z5 = (t10 - t12) * 0.382683433, z2 = 0.5411961 * t10 + z5, z4 = 1.306562965 * t12 + z5, z3 = t11 * 0.707106781;
      const z11 = t7 + z3, z13 = t7 - z3;
      data[i + 5] = z13 + z2; data[i + 3] = z13 - z2; data[i + 1] = z11 + z4; data[i + 7] = z11 - z4;
    }
    for (let i = 0; i < 8; i++) {
      const t0 = data[i] + data[i + 56], t7 = data[i] - data[i + 56], t1 = data[i + 8] + data[i + 48], t6 = data[i + 8] - data[i + 48];
      const t2 = data[i + 16] + data[i + 40], t5 = data[i + 16] - data[i + 40], t3 = data[i + 24] + data[i + 32], t4 = data[i + 24] - data[i + 32];
      let t10 = t0 + t3, t13 = t0 - t3, t11 = t1 + t2, t12 = t1 - t2;
      data[i] = t10 + t11; data[i + 32] = t10 - t11;
      const z1 = (t12 + t13) * 0.707106781; data[i + 16] = t13 + z1; data[i + 48] = t13 - z1;
      t10 = t4 + t5; t11 = t5 + t6; t12 = t6 + t7;
      const z5 = (t10 - t12) * 0.382683433, z2 = 0.5411961 * t10 + z5, z4 = 1.306562965 * t12 + z5, z3 = t11 * 0.707106781;
      const z11 = t7 + z3, z13 = t7 - z3;
      data[i + 40] = z13 + z2; data[i + 24] = z13 - z2; data[i + 8] = z11 + z4; data[i + 56] = z11 - z4;
    }
    const q = this.q || (this.q = new Int32Array(64));
    for (let i = 0; i < 64; i++) { const v = data[i] * fdtbl[i]; q[ZZ[i]] = v > 0 ? Math.floor(v + 0.5) : Math.ceil(v - 0.5); }
    const diff = q[0] - dc; this.cat(diff, dcT, 0);
    let end = 63; while (end > 0 && q[end] === 0) end--;
    let run = 0;
    for (let i = 1; i <= end; i++) {
      if (q[i] === 0) { run++; if (run === 16) { this.bits(acT.codes[0xf0], acT.lens[0xf0]); run = 0; } continue; }
      this.cat(q[i], acT, run); run = 0;
    }
    if (end < 63) this.bits(acT.codes[0], acT.lens[0]);
    return q[0];
  }
  cat(v, t, run) {
    const a = v < 0 ? -v : v; let n = 0; while ((1 << n) <= a) n++;
    const sym = (run << 4) | n;
    this.bits(t.codes[sym], t.lens[sym]);
    if (n) this.bits(v < 0 ? (v - 1) & ((1 << n) - 1) : v, n);
  }
  /** Encodes one 16-row band from an RGBA buffer (rows beyond `rows` repeat the last row). */
  band(rgba, rows) {
    const w = this.w;
    const Y = [new Float32Array(64), new Float32Array(64), new Float32Array(64), new Float32Array(64)], U = new Float32Array(64), V = new Float32Array(64);
    for (let bx = 0; bx < w; bx += 16) {
      U.fill(0); V.fill(0);
      for (let yy = 0; yy < 16; yy++) {
        const ry = Math.min(yy, rows - 1);
        for (let xx = 0; xx < 16; xx++) {
          const rx = Math.min(bx + xx, w - 1);
          const s = (ry * w + rx) * 4;
          const r = rgba[s], g = rgba[s + 1], b = rgba[s + 2];
          const yb = (yy >> 3) * 2 + (xx >> 3), k = (yy & 7) * 8 + (xx & 7);
          Y[yb][k] = 0.299 * r + 0.587 * g + 0.114 * b - 128;
          const ck = (yy >> 1) * 8 + (xx >> 1);
          U[ck] += (-0.168736 * r - 0.331264 * g + 0.5 * b) * 0.25;
          V[ck] += (0.5 * r - 0.418688 * g - 0.081312 * b) * 0.25;
        }
      }
      for (let i = 0; i < 4; i++) this.dcY = this.block(Y[i], this.fy, this.dcY, HDCL, HACL);
      this.dcU = this.block(U, this.fc, this.dcU, HDCC, HACC);
      this.dcV = this.block(V, this.fc, this.dcV, HDCC, HACC);
    }
  }
  rows(rgba, nrows, isLast) {
    let data = rgba, n = nrows;
    if (this.carry) { const c = this.carry; data = concat([c.data, rgba.subarray(0, nrows * this.w * 4)]); n = c.rows + nrows; this.carry = null; }
    const rowBytes = this.w * 4;
    let r = 0;
    for (; r + 16 <= n; r += 16) this.band(data.subarray(r * rowBytes, (r + 16) * rowBytes), 16);
    if (r < n) {
      if (isLast) this.band(data.subarray(r * rowBytes, n * rowBytes), n - r);
      else this.carry = { data: data.slice(r * rowBytes, n * rowBytes), rows: n - r };
    }
  }
  finish() {
    if (this.bitCnt > 0) this.bits((1 << (8 - this.bitCnt)) - 1, 8 - this.bitCnt);
    this.word(0xffd9);
    this.out.push(this.buf.subarray(0, this.bp));
    return new Blob(this.out, { type: "image/jpeg" });
  }
}

/* ------------------------------------------------------------------- WebP */
class WebpWriter {
  constructor(w, h, quality, xmp) {
    this.w = w; this.h = h; this.q = quality; this.xmp = xmp;
    this.canvas = new OffscreenCanvas(w, h);
    this.ctx = this.canvas.getContext("2d");
    if (!this.ctx) throw new Error("This image is too large for WebP here. Try PNG or JPEG.");
  }
  rows(rgba, nrows, y) {
    const img = new ImageData(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, nrows * this.w * 4), this.w, nrows);
    this.ctx.putImageData(img, 0, y);
  }
  async finish() {
    const blob = await this.canvas.convertToBlob({ type: "image/webp", quality: this.q });
    if (blob.type !== "image/webp") throw new Error("This browser can't create WebP images. Try PNG or JPEG.");
    return this.xmp ? addWebpXmp(new Uint8Array(await blob.arrayBuffer()), this.w, this.h, this.xmp) : blob;
  }
}

function addWebpXmp(b, w, h, xmp) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const chunks = []; let p = 12;
  while (p + 8 <= b.length) { const type = String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]); const len = dv.getUint32(p + 4, true); chunks.push({ type, data: b.subarray(p + 8, p + 8 + len) }); p += 8 + len + (len & 1); }
  let vp8x = chunks.find((c) => c.type === "VP8X");
  if (!vp8x) {
    const d = new Uint8Array(10);
    const hasAlpha = chunks.some((c) => c.type === "ALPH") || (chunks[0]?.type === "VP8L" && (chunks[0].data[4] & 0x10));
    d[0] = 0x04 | (hasAlpha ? 0x10 : 0);
    d[4] = (w - 1) & 255; d[5] = ((w - 1) >> 8) & 255; d[6] = ((w - 1) >> 16) & 255;
    d[7] = (h - 1) & 255; d[8] = ((h - 1) >> 8) & 255; d[9] = ((h - 1) >> 16) & 255;
    vp8x = { type: "VP8X", data: d }; chunks.unshift(vp8x);
  } else { vp8x.data = vp8x.data.slice(); vp8x.data[0] |= 0x04; }
  chunks.push({ type: "XMP ", data: enc.encode(xmp) });
  const parts = []; let size = 4;
  for (const c of chunks) {
    const hdr = new Uint8Array(8); const hv = new DataView(hdr.buffer);
    for (let i = 0; i < 4; i++) hdr[i] = c.type.charCodeAt(i);
    hv.setUint32(4, c.data.length, true);
    parts.push(hdr, c.data); size += 8 + c.data.length;
    if (c.data.length & 1) { parts.push(new Uint8Array(1)); size++; }
  }
  const riff = new Uint8Array(12); const rv = new DataView(riff.buffer);
  riff.set([0x52, 0x49, 0x46, 0x46]); rv.setUint32(4, size, true); riff.set([0x57, 0x45, 0x42, 0x50], 8);
  return new Blob([riff, ...parts], { type: "image/webp" });
}

/* -------------------------------------------------------------- ink check */
// Every text line of the picture must have been painted: in the middle of its line box there must be
// a real luminance range (glyphs against the card). A blank band means the text was never drawn.
// Checked on the raw strips, before the watermark (whose +-1 changes are far below the threshold).
const INK_RANGE = 32;
function inkCheck(buf) { const lines = new Int32Array(buf); return { lines, n: lines.length / 4, inked: new Uint8Array(lines.length / 4) }; }
function inkStrip(c, rgba, w, y0, nrows) {
  const L = c.lines;
  for (let i = 0; i < c.n; i++) {
    if (c.inked[i]) continue;
    const l = Math.max(0, L[4 * i]), r = Math.min(w, L[4 * i + 2]), t = L[4 * i + 1], b = L[4 * i + 3];
    const lh = b - t;
    const ys = Math.max(Math.floor(t + lh * 0.2), y0), ye = Math.min(Math.ceil(b - lh * 0.2), y0 + nrows);
    if (ys >= ye || r - l < 1) continue;
    let mn = 255, mx = 0;
    for (let y = ys; y < ye && mx - mn < INK_RANGE; y++) {
      for (let x = l, s = ((y - y0) * w + l) * 4; x < r; x++, s += 4) {
        const v = (rgba[s] * 77 + rgba[s + 1] * 150 + rgba[s + 2] * 29) >> 8;
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
    }
    if (mx - mn >= INK_RANGE) c.inked[i] = 1;
  }
}
function inkResult(c) {
  if (!c) return null;
  let missing = 0, first = -1;
  for (let i = 0; i < c.n; i++) if (!c.inked[i]) { missing++; if (first < 0 || c.lines[4 * i + 1] < first) first = c.lines[4 * i + 1]; }
  return `${c.n}/${missing}/${first}`;
}

/* ------------------------------------------------------------------ jobs */
const jobs = new Map();
let queue = Promise.resolve();

self.onmessage = (e) => {
  const m = e.data;
  // Strips are processed strictly in order.
  queue = queue.then(() => handle(m)).catch((err) => {
    jobs.delete(m.id);
    self.postMessage({ ev: "error", id: m.id, message: String(err && err.message || err) });
  });
};

// Held renders: the pixels of a background pre-render, kept raw (no watermark, no encoding)
// until the user saves / shares / copies. Only then is the export logged and its id known, so the
// watermark and metadata are applied at "finalize" (which may run several times on one held render).
const held = new Map();

async function finalize(m) {
  const src = held.get(m.src);
  if (!src || !src.done) throw new Error("The prepared picture is gone. Please try again.");
  await wmReady;
  const comment = m.text.filter(([k]) => k === "XPS-Stamp").map(([k, v]) => `${k}=${v}`).join("\n");
  const w = src.width, h = src.height;
  let writer;
  if (m.format === "png") writer = new PngWriter(w, h, m.text, m.xmp);
  else if (m.format === "jpeg") writer = new JpegWriter(w, h, m.quality, comment, m.xmp);
  else writer = new WebpWriter(w, h, m.quality, m.xmp);
  let useWm = !!(m.wm && wm && wm.embedWatermark), wmError = null;
  for (const s of src.strips) {
    // The held strip stays untouched (the watermark differs per export): embed into a copy.
    const rgba = useWm ? s.rgba.slice() : s.rgba;
    if (useWm) {
      try { wm.embedWatermark(rgba, w, s.height, s.y, h, m.wm.exportId, m.wm.cellPx); }
      catch (err) { useWm = false; wmError = String(err && err.message || err); }
    }
    const last = s.y + s.height >= h;
    if (m.format === "png") await writer.rows(rgba, s.height);
    else if (m.format === "jpeg") writer.rows(rgba, s.height, last);
    else writer.rows(rgba, s.height, s.y);
  }
  const blob = await writer.finish();
  self.postMessage({ ev: "done", id: m.id, blob, mime: blob.type, watermarked: useWm, wmError });
}

async function handle(m) {
  if (m.cmd === "hold") {
    held.set(m.id, { width: m.width, height: m.height, strips: [], done: false });
    self.postMessage({ ev: "ready", id: m.id, watermark: false });
    return;
  }
  if (m.cmd === "drop") { held.delete(m.id); return; }
  if (m.cmd === "finalize") { await finalize(m); return; }
  const h = held.get(m.id);
  if (h) {
    if (m.cmd === "expect") h.check = inkCheck(m.lines);
    else if (m.cmd === "strip") {
      const rgba = new Uint8Array(m.rgba);
      if (h.check) inkStrip(h.check, rgba, h.width, m.y, m.height);
      h.strips.push({ y: m.y, height: m.height, rgba });
      self.postMessage({ ev: "ack", id: m.id, y: m.y + m.height });
    }
    else if (m.cmd === "end") { h.done = true; self.postMessage({ ev: "held", id: m.id, ink: inkResult(h.check) }); h.check = null; }
    return;
  }
  if (m.cmd === "begin") {
    await wmReady;
    const comment = m.text.filter(([k]) => k === "XPS-Stamp").map(([k, v]) => `${k}=${v}`).join("\n");
    let writer;
    if (m.format === "png") writer = new PngWriter(m.width, m.height, m.text, m.xmp);
    else if (m.format === "jpeg") writer = new JpegWriter(m.width, m.height, m.quality, comment, m.xmp);
    else writer = new WebpWriter(m.width, m.height, m.quality, m.xmp);
    const useWm = !!(m.wm && wm && wm.embedWatermark);
    jobs.set(m.id, { m, writer, useWm, wmError: null });
    self.postMessage({ ev: "ready", id: m.id, watermark: useWm });
    return;
  }
  const job = jobs.get(m.id);
  if (!job) return;
  if (m.cmd === "expect") { job.check = inkCheck(m.lines); return; }
  if (m.cmd === "strip") {
    const rgba = new Uint8Array(m.rgba);
    if (job.check) inkStrip(job.check, rgba, job.m.width, m.y, m.height);
    if (job.useWm) {
      try { wm.embedWatermark(rgba, job.m.width, m.height, m.y, job.m.height, job.m.wm.exportId, job.m.wm.cellPx); }
      catch (err) { job.useWm = false; job.wmError = String(err && err.message || err); }
    }
    const last = m.y + m.height >= job.m.height;
    if (job.m.format === "png") await job.writer.rows(rgba, m.height);
    else if (job.m.format === "jpeg") job.writer.rows(rgba, m.height, last);
    else job.writer.rows(rgba, m.height, m.y);
    self.postMessage({ ev: "ack", id: m.id, y: m.y + m.height });
    return;
  }
  if (m.cmd === "end") {
    const blob = await job.writer.finish();
    jobs.delete(m.id);
    self.postMessage({ ev: "done", id: m.id, blob, mime: blob.type, watermarked: job.useWm, wmError: job.wmError, ink: inkResult(job.check) });
  }
}
