#!/usr/bin/env python3
"""Rebuilds the bundled fonts in composeApp/src/commonMain/composeResources/files/.

Inputs (downloaded into a work dir you pass as argv[1]):
  - Inter 4.1 release zip (github.com/rsms/inter/releases), extracted into <work>/inter/
  - NotoSansHebrew[wdth,wght].ttf from github.com/google/fonts (ofl/notosanshebrew)
  - NotoSansMath-Regular.ttf from github.com/google/fonts (ofl/notosansmath)
  - Optional card fonts (loaded on demand) from github.com/google/fonts: Rubik[wght].ttf (ofl/rubik),
    FrankRuhlLibre[wght].ttf (ofl/frankruhllibre), JetBrainsMono[wght].ttf (ofl/jetbrainsmono)
  - Emoji inputs, see build_emoji.py: the jdecked/twemoji v17.0.3 source tree as <work>/twemoji/
    and Unicode 17.0 emoji-test.txt as <work>/emoji-test.txt

Requires: fonttools, brotli; for emoji also nanoemoji (+ ninja).  Usage: tools/fonts/build_fonts.py <work-dir>
(build_emoji.py <work-dir> rebuilds only the emoji chunks.)
"""
import json, re, subprocess, sys
from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

work = Path(sys.argv[1])
root = Path(__file__).resolve().parents[2]
res = root / "composeApp/src/commonMain/composeResources/files"
(res / "fonts").mkdir(parents=True, exist_ok=True)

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

# Optional card fonts, Regular + Bold instances (Rubik and Frank Ruhl Libre include Hebrew).
for src, name, ranges in (("Rubik[wght].ttf", "rubik", LATIN + "," + HEBREW), ("FrankRuhlLibre[wght].ttf", "frank_ruhl", LATIN + "," + HEBREW),
                          ("JetBrainsMono[wght].ttf", "jetbrains_mono", LATIN)):
    for w, wght in (("regular", 400), ("bold", 700)):
        tmp = work / f"{name}-{w}.ttf"
        instancer.instantiateVariableFont(TTFont(work / src), {"wght": wght}).save(tmp)
        subset(tmp, res / f"fonts/{name}_{w}.ttf", ranges)

subset(work / "NotoSansMath-Regular.ttf", res / "fonts/noto_sans_math_alnum.ttf", "U+1D400-1D7FF,U+2100-214F", "")

# Emoji: chunked Twemoji (COLRv0), see build_emoji.py.
subprocess.run([sys.executable, str(Path(__file__).with_name("build_emoji.py")), str(work)], check=True)

print(json.dumps({p.name: p.stat().st_size for p in sorted(res.rglob("*.ttf"))}, indent=1))
