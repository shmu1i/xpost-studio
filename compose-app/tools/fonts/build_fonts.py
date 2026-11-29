#!/usr/bin/env python3
"""Rebuilds the bundled fonts in composeApp/src/commonMain/composeResources/files/.

Inputs (downloaded into a work dir you pass as argv[1]):
  - Inter 4.1 release zip (github.com/rsms/inter/releases), extracted into <work>/inter/
  - NotoSansHebrew[wdth,wght].ttf from github.com/google/fonts (ofl/notosanshebrew)
  - NotoSansMath-Regular.ttf from github.com/google/fonts (ofl/notosansmath)
  - Noto Color Emoji from fonts.gstatic.com (the TTF the Google Fonts CSS API serves to non-browser
    user agents; it carries COLRv1 + an SVG table) saved as <work>/NotoColorEmoji-gstatic.ttf
  - The Google Fonts CSS for "Noto Color Emoji" fetched with a Chrome UA, saved as <work>/emoji.css
    (only its unicode-range slices are used, to split the font the same way)

Requires: fonttools, brotli.  Usage: tools/fonts/build_fonts.py <work-dir>
"""
import json, re, subprocess, sys
from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

work = Path(sys.argv[1])
root = Path(__file__).resolve().parents[2]
res = root / "composeApp/src/commonMain/composeResources/files"
(res / "fonts").mkdir(parents=True, exist_ok=True)
(res / "emoji").mkdir(parents=True, exist_ok=True)

LATIN = "U+0000-024F,U+0259,U+02B0-02FF,U+0300-036F,U+1E00-1EFF,U+2000-206F,U+20A0-20CF,U+2100-214F,U+2190-21FF,U+2200-22FF,U+2C60-2C7F,U+A720-A7FF,U+FEFF,U+FFFD"
HEBREW = "U+0590-05FF,U+200C-2010,U+20AA,U+25CC,U+FB1D-FB4F"


def subset(src, out, unicodes, features="kern,liga,calt,ccmp,locl,mark,mkmk"):
    subprocess.run(["pyftsubset", str(src), f"--unicodes={unicodes}", f"--layout-features={features}", "--no-hinting", f"--output-file={out}"], check=True)


for w in ("Regular", "Bold"):
    subset(work / f"inter/extras/ttf/Inter-{w}.ttf", res / f"fonts/inter_{w.lower()}.ttf", LATIN)
    inst = instancer.instantiateVariableFont(TTFont(work / "NotoSansHebrew[wdth,wght].ttf"), {"wght": 400 if w == "Regular" else 700, "wdth": 100})
    tmp = work / f"heb-{w}.ttf"
    inst.save(tmp)
    subset(tmp, res / f"fonts/noto_sans_hebrew_{w.lower()}.ttf", HEBREW, "*")

subset(work / "NotoSansMath-Regular.ttf", res / "fonts/noto_sans_math_alnum.ttf", "U+1D400-1D7FF,U+2100-214F", "")

emoji = TTFont(work / "NotoColorEmoji-gstatic.ttf")
if "SVG " in emoji:
    del emoji["SVG "]  # Skia renders COLRv1 directly; the SVG table doubles the size
colr = work / "NotoColorEmoji-COLRv1.ttf"
emoji.save(colr)

ranges = re.findall(r"unicode-range:\s*([^;]+);", (work / "emoji.css").read_text())
IGNORE = {0x200D, 0xFE0F, 0x20E3}
kotlin_rows = []
for i, r in enumerate(ranges):
    uni = r.replace(" ", "")
    subset(colr, res / f"emoji/emoji_{i}.ttf", uni, "*")
    pairs = []
    for part in uni.split(","):
        a, _, b = part.replace("U+", "").replace("u+", "").partition("-")
        lo, hi = int(a, 16), int(b or a, 16)
        if (lo == hi and lo in IGNORE) or 0xE0000 <= lo <= 0xE007F:
            continue  # sequence components / tag characters never select a chunk on their own
        pairs += [lo, hi]
    kotlin_rows.append("        intArrayOf(" + ", ".join(f"0x{v:x}" for v in pairs) + "),")

(root / "composeApp/src/commonMain/kotlin/studio/xpost/fonts/EmojiChunks.kt").write_text(
    "package studio.xpost.fonts\n\n"
    "// Generated from the Noto Color Emoji (COLRv1) unicode-range slices; see tools/fonts/build_fonts.py.\n"
    "// Chunk i lives at composeResources/files/emoji/emoji_i.ttf. Pairs are inclusive [start, end] ranges.\n"
    "internal val EMOJI_CHUNK_RANGES: Array<IntArray> = arrayOf(\n" + "\n".join(kotlin_rows) + "\n)\n"
)
print(json.dumps({p.name: p.stat().st_size for p in sorted(res.rglob("*.ttf"))}, indent=1))
