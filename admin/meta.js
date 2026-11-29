// Reads XPost Studio export metadata from image bytes, without any library:
//   PNG  tEXt / zTXt / iTXt chunks (incl. XMP in iTXt "XML:com.adobe.xmp")
//   JPEG APP1 XMP, APP1 EXIF (IFD0 strings + UserComment), COM segments
//   WebP RIFF "XMP " and "EXIF" chunks
// Everything is parsed leniently: unknown or broken parts are skipped, never fatal.

export const STAMP_RE = /XS1-[A-Za-z0-9_-]{12}-[A-Za-z0-9_-]{6}/;

const latin1 = new TextDecoder("latin1");
const utf8 = new TextDecoder("utf-8");

/** @returns {Promise<{format: string, fields: {key: string, value: string, where: string}[], stamp: string|null, exportId: string|null, source: string|null, software: string|null}>} */
export async function readMetadata(buffer) {
  const b = new Uint8Array(buffer);
  const fields = [];
  let format = "unknown";
  try {
    if (isPng(b)) { format = "PNG"; await readPng(b, fields); }
    else if (b[0] === 0xff && b[1] === 0xd8) { format = "JPEG"; readJpeg(b, fields); }
    else if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") { format = "WebP"; readWebp(b, fields); }
  } catch (e) {
    fields.push({ key: "parse error", value: String(e?.message ?? e), where: format });
  }
  return summarize(format, fields);
}

function summarize(format, fields) {
  const find = (...keys) => {
    for (const k of keys) {
      const f = fields.find((x) => x.key.toLowerCase() === k.toLowerCase() && x.value);
      if (f) return f.value.trim();
    }
    return null;
  };
  let stamp = find("XPS-Stamp", "xps:Stamp", "Stamp");
  if (!stamp) {
    // Fall back to any field that contains something stamp-shaped.
    for (const f of fields) { const m = f.value.match(STAMP_RE); if (m) { stamp = m[0]; break; } }
  } else {
    const m = stamp.match(STAMP_RE);
    if (m) stamp = m[0];
  }
  let exportId = find("XPS-ExportId", "xps:ExportId", "ExportId");
  if (!exportId && stamp) exportId = stamp.split("-")[1];
  return {
    format,
    fields,
    stamp: stamp || null,
    exportId: exportId || null,
    source: find("Source", "xps:Source", "dc:source"),
    software: find("Software", "xps:Software", "xmp:CreatorTool"),
  };
}

const ascii = (b, from, to) => latin1.decode(b.subarray(from, Math.min(to, b.length)));
const u32be = (b, i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const u16be = (b, i) => (b[i] << 8) | b[i + 1];
const u32le = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

function isPng(b) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  return b.length > 8 && sig.every((v, i) => b[i] === v);
}

async function inflate(bytes) {
  if (typeof DecompressionStream === "undefined") throw new Error("DecompressionStream unsupported");
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function readPng(b, fields) {
  let p = 8;
  while (p + 12 <= b.length) {
    const len = u32be(b, p);
    const type = ascii(b, p + 4, p + 8);
    const data = b.subarray(p + 8, Math.min(p + 8 + len, b.length));
    if (type === "tEXt") {
      const z = data.indexOf(0);
      if (z > 0) fields.push({ key: latin1.decode(data.subarray(0, z)), value: latin1.decode(data.subarray(z + 1)), where: "PNG tEXt" });
    } else if (type === "zTXt") {
      const z = data.indexOf(0);
      if (z > 0) {
        const key = latin1.decode(data.subarray(0, z));
        try { fields.push({ key, value: latin1.decode(await inflate(data.subarray(z + 2))), where: "PNG zTXt" }); } catch { /* skip */ }
      }
    } else if (type === "iTXt") {
      const z = data.indexOf(0);
      if (z > 0) {
        const key = latin1.decode(data.subarray(0, z));
        const compressed = data[z + 1] === 1;
        let q = z + 3;
        const langEnd = data.indexOf(0, q); q = langEnd + 1;
        const tkEnd = data.indexOf(0, q); q = tkEnd + 1;
        if (langEnd >= 0 && tkEnd >= 0) {
          let text = data.subarray(q);
          try {
            if (compressed) text = await inflate(text);
            const value = utf8.decode(text);
            if (key === "XML:com.adobe.xmp") readXmp(value, fields, "PNG XMP");
            else fields.push({ key, value, where: "PNG iTXt" });
          } catch { /* skip */ }
        }
      }
    } else if (type === "eXIf") {
      readTiff(data, fields, "PNG eXIf");
    } else if (type === "IEND") break;
    p += 12 + len;
  }
}

function readJpeg(b, fields) {
  let p = 2;
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) { p++; continue; }
    const marker = b[p + 1];
    if (marker === 0xff) { p++; continue; }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { p += 2; continue; }
    if (marker === 0xda || marker === 0xd9) break; // start of scan / end of image: no more metadata
    const len = u16be(b, p + 2);
    const data = b.subarray(p + 4, Math.min(p + 2 + len, b.length));
    if (marker === 0xe1) {
      const xmpSig = "http://ns.adobe.com/xap/1.0/\0";
      if (ascii(data, 0, xmpSig.length) === xmpSig) readXmp(utf8.decode(data.subarray(xmpSig.length)), fields, "JPEG XMP");
      else if (ascii(data, 0, 6) === "Exif\0\0") readTiff(data.subarray(6), fields, "JPEG EXIF");
    } else if (marker === 0xfe) {
      readComment(utf8.decode(data), fields, "JPEG COM");
    }
    p += 2 + len;
  }
}

function readWebp(b, fields) {
  let p = 12;
  while (p + 8 <= b.length) {
    const type = ascii(b, p, p + 4);
    const len = u32le(b, p + 4);
    const data = b.subarray(p + 8, Math.min(p + 8 + len, b.length));
    if (type === "XMP ") readXmp(utf8.decode(data), fields, "WebP XMP");
    else if (type === "EXIF") readTiff(ascii(data, 0, 6) === "Exif\0\0" ? data.subarray(6) : data, fields, "WebP EXIF");
    p += 8 + len + (len & 1);
  }
}

/** "XPS-Stamp=..." lines (or plain text) from a JPEG COM segment. */
function readComment(text, fields, where) {
  let any = false;
  for (const line of text.split(/[\r\n;]+/)) {
    const m = line.match(/^\s*([A-Za-z][\w:.-]*)\s*[=:]\s*(.+?)\s*$/);
    if (m && !/^https?$/i.test(m[1])) { fields.push({ key: m[1], value: m[2], where }); any = true; }
  }
  if (!any && text.trim()) fields.push({ key: "Comment", value: text.trim(), where });
}

const XPS_NS = "https://ns.xpost.studio/1.0/";
const XMP_KEYS = [
  ["xps", "Stamp"], ["xps", "ExportId"], ["xps", "Source"], ["xps", "Software"],
  ["dc", "source"], ["xmp", "CreatorTool"], ["dc", "description"], ["dc", "title"],
];

function readXmp(xml, fields, where) {
  const seen = new Set();
  const push = (key, value) => {
    const v = (value ?? "").replace(/\s+/g, " ").trim();
    if (!v || seen.has(key)) return;
    seen.add(key);
    fields.push({ key, value: v, where });
  };
  try {
    const doc = new DOMParser().parseFromString(xml.replace(/^[^<]*/, "").replace(/\0+$/, ""), "application/xml");
    if (!doc.getElementsByTagName("parsererror").length) {
      for (const el of doc.getElementsByTagName("*")) {
        for (const attr of el.attributes) {
          const local = attr.localName;
          if (attr.namespaceURI === XPS_NS || attr.prefix === "xps") push(`xps:${local}`, attr.value);
          else if (attr.name === "dc:source" || attr.name === "xmp:CreatorTool") push(attr.name, attr.value);
        }
        if (el.namespaceURI === XPS_NS || el.prefix === "xps") push(`xps:${el.localName}`, el.textContent);
        else if (["dc:source", "xmp:CreatorTool", "dc:description", "dc:title"].includes(el.nodeName)) push(el.nodeName, el.textContent);
      }
    }
  } catch { /* fall back to regexes below */ }
  for (const [ns, name] of XMP_KEYS) {
    const key = `${ns}:${name}`;
    if (seen.has(key)) continue;
    const attr = xml.match(new RegExp(`${ns}:${name}\\s*=\\s*"([^"]*)"`));
    const elem = xml.match(new RegExp(`<${ns}:${name}[^>]*>([\\s\\S]*?)</${ns}:${name}>`));
    const v = attr?.[1] ?? elem?.[1]?.replace(/<[^>]+>/g, " ");
    if (v) push(key, v);
  }
}

/** Minimal TIFF/EXIF reader: ASCII tags of IFD0 and the EXIF sub-IFD's UserComment. */
function readTiff(t, fields, where) {
  if (t.length < 8) return;
  const le = t[0] === 0x49 && t[1] === 0x49;
  const u16 = (i) => (le ? t[i] | (t[i + 1] << 8) : (t[i] << 8) | t[i + 1]);
  const u32 = (i) => (le ? (t[i] | (t[i + 1] << 8) | (t[i + 2] << 16) | (t[i + 3] << 24)) >>> 0 : u32be(t, i));
  const NAMES = { 0x010e: "ImageDescription", 0x0131: "Software", 0x013b: "Artist", 0x8298: "Copyright", 0x9286: "UserComment", 0x9c9c: "XPComment" };
  const visit = (off, depth) => {
    if (off + 2 > t.length || depth > 2) return;
    const n = u16(off);
    for (let k = 0; k < n; k++) {
      const e = off + 2 + k * 12;
      if (e + 12 > t.length) return;
      const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
      if (tag === 0x8769) { visit(u32(e + 8), depth + 1); continue; } // EXIF sub-IFD
      const name = NAMES[tag];
      if (!name) continue;
      const size = type === 2 || type === 7 || type === 1 ? count : 0;
      if (!size) continue;
      const at = size <= 4 ? e + 8 : u32(e + 8);
      if (at + size > t.length) continue;
      let bytes = t.subarray(at, at + size);
      let value;
      if (tag === 0x9286) {
        const code = ascii(bytes, 0, 8);
        bytes = bytes.subarray(8);
        value = code.startsWith("UNICODE") ? new TextDecoder(le ? "utf-16le" : "utf-16be").decode(bytes) : utf8.decode(bytes);
      } else if (tag === 0x9c9c) {
        value = new TextDecoder("utf-16le").decode(bytes);
      } else value = utf8.decode(bytes);
      value = value.replace(/\0+$/, "").trim();
      if (value) {
        fields.push({ key: name, value, where });
        // Stamps may also be written as "XPS-Stamp=..." inside a comment field.
        if (tag === 0x9286 || tag === 0x9c9c || tag === 0x010e) readComment(value, fields, where);
      }
    }
  };
  visit(u32(4), 0);
}
