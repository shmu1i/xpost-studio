#!/usr/bin/env python3
"""Prints the XPost Studio metadata found in exported images (PNG tEXt/iTXt, JPEG XMP + COM, WebP XMP) as JSON.
Usage: python3 -I scripts/inspect_meta.py <image>..."""
import json, re, struct, sys


def png(b):
    out, p = {}, 8
    while p + 8 <= len(b):
        n, t = struct.unpack(">I4s", b[p:p + 8])
        d = b[p + 8:p + 8 + n]
        if t == b"tEXt":
            k, v = d.split(b"\0", 1); out[k.decode("latin1")] = v.decode("latin1")
        elif t == b"iTXt":
            k, rest = d.split(b"\0", 1)
            v = rest[2:].split(b"\0", 2)[2]
            out[k.decode("latin1")] = v.decode("utf8")
        p += 12 + n
    return out


def jpeg(b):
    out, p = {}, 2
    while p + 4 <= len(b) and b[p] == 0xFF:
        m = b[p + 1]
        if m == 0xDA: break
        n = struct.unpack(">H", b[p + 2:p + 4])[0]
        d = b[p + 4:p + 2 + n]
        if m == 0xE1 and d.startswith(b"http://ns.adobe.com/xap/1.0/\0"): out["XMP"] = d[29:].decode("utf8")
        if m == 0xFE: out["COM"] = d.decode("utf8", "replace")
        p += 2 + n
    return out


def webp(b):
    out, p = {}, 12
    while p + 8 <= len(b):
        t, n = b[p:p + 4], struct.unpack("<I", b[p + 4:p + 8])[0]
        if t == b"XMP ": out["XMP"] = b[p + 8:p + 8 + n].decode("utf8")
        if t == b"VP8X": out["VP8X_flags"] = b[p + 8]
        p += 8 + n + (n & 1)
    return out


for f in sys.argv[1:]:
    b = open(f, "rb").read()
    kind = "png" if b[:4] == b"\x89PNG" else "jpeg" if b[:2] == b"\xff\xd8" else "webp" if b[8:12] == b"WEBP" else "?"
    meta = {"png": png, "jpeg": jpeg, "webp": webp}.get(kind, lambda _: {})(b)
    xmp = meta.get("XMP") or meta.get("XML:com.adobe.xmp") or ""
    stamp = meta.get("XPS-Stamp") or (re.search(r'xps:Stamp="([^"]+)"', xmp) or [None, None])[1]
    print(json.dumps({"file": f.split("/")[-1], "format": kind, "bytes": len(b), "stamp": stamp,
                      "software": meta.get("Software") or (re.search(r'xps:Software="([^"]+)"', xmp) or [None, None])[1],
                      "source": meta.get("Source") or (re.search(r'xps:Source="([^"]+)"', xmp) or [None, None])[1],
                      "com": meta.get("COM"), "keys": sorted(k for k in meta if k != "XMP")}, ensure_ascii=False))
