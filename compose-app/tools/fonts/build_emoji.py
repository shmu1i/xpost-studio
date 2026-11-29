#!/usr/bin/env python3
"""Builds the chunked Twemoji (COLRv0) emoji fonts in composeResources/files/emoji/.

Inputs in <work> (argv[1]):
  - twemoji/            jdecked/twemoji source tree (v17.0.3); only assets/svg/*.svg is used
  - emoji-test.txt      Unicode emoji-test.txt matching the Twemoji version (17.0)
Requires: fonttools, brotli, nanoemoji (+ ninja) on PATH.

Steps:
  1. nanoemoji compiles the SVGs to one glyf + COLRv0/CPAL font (<work>/TwemojiFull.ttf).
  2. cmap and GSUB are rebuilt here: every emoji-test.txt sequence (fully-, minimally- and
     unqualified) becomes a ligature onto the Twemoji glyph of its FE0F-stripped form, and
     FE0F / ZWJ / U+20E3 / tag characters map to an empty zero-width glyph, so leftovers
     never trigger a font-fallback fetch.
  3. The font is split into chunks. A chunk owns a set of "starters" (first code points);
     it also contains every sequence that starts with an owned starter, every component
     those sequences use, and, recursively, every sequence starting with such a component
     (so whichever loaded chunk the text shaper picks for a code point, it can form every
     ligature that starts there). Ownership is a partition: EMOJI_CHUNK_RANGES routes each
     starter to exactly one chunk.
"""
import json
import re
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

import brotli
from fontTools.otlLib.builder import buildLigatureSubstSubtable, buildLookup
from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont, newTable
from fontTools.ttLib.tables import otTables as ot
from fontTools.ttLib.tables._c_m_a_p import cmap_format_4, cmap_format_12
from fontTools.ttLib.tables._g_l_y_f import Glyph

FE0F, ZWJ, KEYCAP = 0xFE0F, 0x200D, 0x20E3
TAGS = range(0xE0020, 0xE0080)
IGNORABLE = {FE0F, ZWJ, KEYCAP, *TAGS}  # never route a chunk on their own

work = Path(sys.argv[1])
root = Path(__file__).resolve().parents[2]
out_dir = root / "composeApp/src/commonMain/composeResources/files/emoji"
kotlin_out = root / "composeApp/src/commonMain/kotlin/studio/xpost/fonts/EmojiChunks.kt"
svg_dir = work / "twemoji/assets/svg"


def cps_of(name):
    return tuple(int(p, 16) for p in name.split("-"))


def strip(seq):
    return tuple(c for c in seq if c != FE0F)


# ---------------------------------------------------------------- 1. compile
full = work / "TwemojiFull.ttf"
svgs = sorted(p for p in svg_dir.glob("*.svg") if not (0xE000 <= cps_of(p.stem)[0] <= 0xF8FF))  # skip private-use extras
if not full.exists():
    subprocess.run(["nanoemoji", "--color_format", "glyf_colr_0", "--family", "Twemoji XPS", "--output_file", full.name,
                    "--build_dir", str(work / "nanoemoji-build"), "--keep_glyph_names", *map(str, svgs)], check=True, cwd=work)
    built = work / "nanoemoji-build" / full.name
    if built.exists():
        built.replace(full)

font = TTFont(full)
cmap0 = font.getBestCmap()


def ligatures_of(f):
    """(first glyph, rest glyphs) -> ligature glyph, from nanoemoji's GSUB."""
    out = {}
    if "GSUB" not in f:
        return out
    for lk in f["GSUB"].table.LookupList.Lookup:
        for st in lk.SubTable:
            if lk.LookupType == 7:
                st = st.ExtSubTable
            if getattr(st, "LookupType", lk.LookupType) != 4:
                continue
            for first, ligs in st.ligatures.items():
                for lg in ligs:
                    out[(first, tuple(lg.Component))] = lg.LigGlyph
    return out


ligs0 = ligatures_of(font)

# FE0F-stripped key -> glyph name, from the SVG file names
key_glyph = {}
for p in svgs:
    seq = cps_of(p.stem)
    if len(seq) == 1:
        g = cmap0.get(seq[0])
    else:
        first, rest = cmap0.get(seq[0]), tuple(cmap0.get(c) for c in seq[1:])
        g = ligs0.get((first, rest))
    if g is None:
        print("WARN no glyph for", p.name)
        continue
    key_glyph[strip(seq)] = g

# ---------------------------------------------------------------- emoji-test.txt
LINE = re.compile(r"^([0-9A-F ]+?)\s*;\s*(\S+)\s*#")
group = subgroup = ""
test_seqs = []
key_group = {}
for line in (work / "emoji-test.txt").read_text(encoding="utf-8").splitlines():
    if line.startswith("# group:"):
        group = line.split(":", 1)[1].strip()
    elif line.startswith("# subgroup:"):
        subgroup = line.split(":", 1)[1].strip()
    m = LINE.match(line)
    if m:
        seq = tuple(int(x, 16) for x in m.group(1).split())
        test_seqs.append(seq)
        key_group.setdefault(strip(seq), (group, subgroup))
missing = [k for k in {strip(s) for s in test_seqs} if k not in key_glyph and len(k) > 0]
missing = [k for k in missing if not (len(k) == 1 and k[0] in IGNORABLE)]
print("emoji-test sequences without a Twemoji glyph:", len(missing), [" ".join(f"{c:X}" for c in k) for k in missing[:20]])

# ---------------------------------------------------------------- 2. cmap + GSUB
# Each ignorable code point gets its own empty zero-width glyph: if FE0F and ZWJ shared one glyph,
# "❤️🔥" (heart, VS16, fire) would match the ligature of "❤‍🔥" (heart, ZWJ, fire).
def empty_name(cp):
    return f"xps_u{cp:X}"


go = list(font.getGlyphOrder())
for cp in sorted(IGNORABLE):
    n = empty_name(cp)
    if n in go:
        continue
    go.append(n)
    g = Glyph()
    g.numberOfContours = 0
    font["glyf"].glyphs[n] = g
    font["hmtx"].metrics[n] = (0, 0)
font.setGlyphOrder(go)
font["glyf"].glyphOrder = go
font["maxp"].numGlyphs = len(go)

cmap = {}
for key, g in key_glyph.items():
    if len(key) == 1:
        cmap[key[0]] = g
for cp in IGNORABLE:
    cmap[cp] = empty_name(cp)  # never visible on their own
# Keycap bases (#, *, 0-9) have no standalone Twemoji glyph. Map them to their keycap so the
# "1 FE0F 20E3" ligature can form; Inter always renders a plain digit first, so the emoji font is
# only consulted for the keycap cluster.
for key, g in key_glyph.items():
    if len(key) == 2 and key[1] == KEYCAP and key[0] not in cmap:
        cmap[key[0]] = g

# every code point used anywhere needs a cmap entry for ligatures to form
all_seqs = {}
for seq in test_seqs + [k for k in key_glyph if len(k) > 1]:
    key = strip(seq)
    g = key_glyph.get(key)
    if g is None or len(seq) < 2:
        continue
    all_seqs[seq] = g
for seq in list(all_seqs):
    for c in seq:
        if c not in cmap:
            print("WARN component without glyph", hex(c), "dropping", [hex(x) for x in seq])
            all_seqs.pop(seq, None)
            break

lig_map = {tuple(cmap[c] for c in seq): g for seq, g in all_seqs.items()}
sub = buildLigatureSubstSubtable(lig_map)
lookup = buildLookup([sub], table=None)
lookup.LookupFlag = 0
gsub = ot.GSUB()
gsub.Version = 0x00010000
gsub.ScriptList = ot.ScriptList()
sr = ot.ScriptRecord()
sr.ScriptTag = "DFLT"
sr.Script = ot.Script()
sr.Script.DefaultLangSys = ot.LangSys()
sr.Script.DefaultLangSys.ReqFeatureIndex = 0xFFFF
sr.Script.DefaultLangSys.FeatureIndex = [0]
sr.Script.DefaultLangSys.FeatureCount = 1
sr.Script.LangSysRecord = []
sr.Script.LangSysCount = 0
gsub.ScriptList.ScriptRecord = [sr]
gsub.ScriptList.ScriptCount = 1
gsub.FeatureList = ot.FeatureList()
fr = ot.FeatureRecord()
fr.FeatureTag = "ccmp"
fr.Feature = ot.Feature()
fr.Feature.FeatureParams = None
fr.Feature.LookupListIndex = [0]
fr.Feature.LookupCount = 1
gsub.FeatureList.FeatureRecord = [fr]
gsub.FeatureList.FeatureCount = 1
gsub.LookupList = ot.LookupList()
gsub.LookupList.Lookup = [lookup]
gsub.LookupList.LookupCount = 1
font["GSUB"] = newTable("GSUB")
font["GSUB"].table = gsub

c12 = cmap_format_12(12)
c12.platformID, c12.platEncID, c12.format, c12.reserved, c12.length, c12.language, c12.nGroups = 3, 10, 12, 0, 0, 0, 0
c12.cmap = dict(cmap)
c4 = cmap_format_4(4)
c4.platformID, c4.platEncID, c4.language = 3, 1, 0
c4.cmap = {k: v for k, v in cmap.items() if k <= 0xFFFF}
font["cmap"].tables = [c4, c12]
for nid, val in ((0, "Twemoji graphics: Copyright 2014-2021 Twitter, Inc; 2022-present Jason Sofonia, Justine De Caires and contributors. CC-BY 4.0."),
                 (13, "Graphics licensed under CC-BY 4.0: https://creativecommons.org/licenses/by/4.0/"),
                 (14, "https://creativecommons.org/licenses/by/4.0/")):
    font["name"].setName(val, nid, 3, 1, 0x409)
prepared = work / "TwemojiPrepared.ttf"
font.save(prepared)

# ---------------------------------------------------------------- 3. chunking
by_starter = defaultdict(set)  # starter -> FE0F-stripped keys (incl. the single code point)
for key in key_glyph:
    by_starter[key[0]].add(key)
for seq in all_seqs:
    by_starter[seq[0]].add(strip(seq))


def components(c):
    """Every code point (except FE0F/ZWJ) used by the sequences starting with c."""
    return {x for k in by_starter.get(c, ()) for x in k if x not in (FE0F, ZWJ)}


multi = {c for c, ks in by_starter.items() if any(len(k) > 1 for k in ks)}
reach_cache = {}


def reach(c):
    """Starters whose sequences must ship with c."""
    if c in reach_cache:
        return reach_cache[c]
    seen, todo = {c}, [c]
    while todo:
        x = todo.pop()
        for y in components(x):
            if y in multi and y not in seen and y not in IGNORABLE:
                seen.add(y)
                todo.append(y)
    reach_cache[c] = seen
    return seen


starters = sorted(c for c in by_starter if c not in IGNORABLE and c in cmap)
grp = {c: key_group.get((c,), key_group.get(next(iter(sorted(by_starter[c], key=len))), ("Symbols", "other"))) for c in starters}

COMMON_SUBGROUPS = {"hand-fingers-open", "hand-fingers-partial", "hand-single-finger", "hand-fingers-closed", "hands", "hand-prop", "body-parts"}
COMMON_EXTRA = {0x1F525, 0x2728, 0x2B50, 0x1F31F, 0x2705, 0x2714, 0x274C, 0x2757, 0x2753, 0x26A0, 0x1F680, 0x1F389, 0x1F38A, 0x1F381,
                0x1F4C8, 0x1F4C9, 0x1F4CA, 0x1F4B0, 0x1F4B5, 0x1F4B8, 0x1F534, 0x1F7E2, 0x1F7E1, 0x1F535, 0x26AA, 0x26AB, 0x27A1,
                0x2B05, 0x2B06, 0x2B07, 0x2197, 0x2198, 0x2199, 0x2196, 0x1F3C6, 0x1F947, 0x2600, 0x1F30D, 0x1F30E, 0x1F30F, 0x1F4E2,
                0x1F4E3, 0x1F6A8, 0x1F4A1, 0x1F517, 0x1F4CC, 0x1F4CD, 0x1F3AF, 0x1F4F8, 0x1F4F1, 0x1F4BB, 0x1F6A9, 0x1F3C1, 0x2615,
                0x1F37F, 0x1F37B, 0x1F942, 0x1F340, 0x1F308, 0x26A1, 0x2744, 0x1F4C5, 0x1F4C6, 0x23F0, 0x231B, 0x23F3, 0x1F512, 0x1F513,
                0x1F50D, 0x1F4DD, 0x270D, 0x1F4E9, 0x1F4E7, 0x2709, 0x1F4F0, 0x1F5DE, 0x1F4AC, 0x1F5E8, 0x1F4AD, 0x1F51D, 0x1F195,
                0x1F193, 0x2B55, 0x1F6AB, 0x26D4, 0x2122, 0xA9, 0xAE, 0x203C, 0x2049, 0x1F3B5, 0x1F3B6, 0x1F3A5, 0x1F3AC, 0x1F4FA,
                0x1F3AE, 0x1F3C0, 0x26BD, 0x1F3C8, 0x1F436, 0x1F431, 0x1F98B, 0x1F339, 0x1F33A, 0x1F338, 0x1F33B, 0x1F334, 0x1F4F7,
                0x1F451, 0x1F48E, 0x1F4B2, 0x1F4B1, 0x1F4B9, 0x1F3E0, 0x1F3E1, 0x1F697, 0x2708, 0x1F30A, 0x1F319, 0x1F31E, 0x2601,
                0x1F327, 0x1F32A, 0x1F4AF, *range(0x1F3FB, 0x1F400)}
PEOPLE_CORE = {0x1F468, 0x1F469, 0x1F9D1, 0x1F9D2, 0x1F466, 0x1F467, 0x1F9D3, 0x1F474, 0x1F475, 0x1F476, 0x1F46A, 0x1F46B, 0x1F46C,
               0x1F46D, 0x1F48F, 0x1F491, 0x1F9B0, 0x1F9B1, 0x1F9B2, 0x1F9B3}


def bucket(c):
    g, sg = grp[c]
    if c in COMMON_EXTRA or g == "Smileys & Emotion" or sg in COMMON_SUBGROUPS or (g == "Component" and c < 0x1F9B0):
        return "common"
    if 0x1F1E6 <= c <= 0x1F1FF or sg in ("country-flag", "subdivision-flag", "flag"):
        return "flags"
    if c in PEOPLE_CORE or sg in ("family", "person-symbol") or g == "Component":
        return "people-core"
    if g == "People & Body":
        return "people-" + ("role" if sg in ("person-role", "person-fantasy") else "activity" if sg in ("person-activity", "person-sport", "person-resting") else "gesture")
    return {"Animals & Nature": "nature", "Food & Drink": "food", "Travel & Places": "travel", "Activities": "activities",
            "Objects": "objects", "Symbols": "symbols"}.get(g, "symbols")


ORDER = ["common", "flags", "people-core", "people-gesture", "people-role", "people-activity", "nature", "food", "travel",
         "activities", "objects", "symbols"]
owned = defaultdict(set)
for c in starters:
    owned[bucket(c)].add(c)

# Glyph sets per chunk follow from subsetting by unicodes: the chunk's code point set is the
# closure of its owned starters, plus FE0F/ZWJ/keycap/tags so ligatures can form.
results = []
for f in out_dir.glob("emoji_*.ttf"):
    f.unlink()
kotlin_rows = []
for i, name in enumerate(ORDER):
    own = owned.get(name, set())
    cps = set()
    for c in own:
        for s in reach(c):
            cps |= components(s) | {s}
    cps |= {FE0F, ZWJ}  # keycap mark and tags only where a sequence uses them
    opts = Options()
    opts.layout_features = ["*"]
    opts.name_IDs = ["*"]
    opts.name_languages = ["*"]
    opts.notdef_outline = False
    opts.hinting = False
    opts.drop_tables += ["FFTM"]
    f = TTFont(prepared)
    ss = Subsetter(opts)
    ss.populate(unicodes=sorted(cps))
    ss.subset(f)
    dest = out_dir / f"emoji_{i}.ttf"
    f.save(dest)
    raw = dest.read_bytes()
    br = len(brotli.compress(raw, quality=11))
    results.append((i, name, len(own), len(f.getGlyphOrder()), len(raw), br))
    pairs = []
    for c in sorted(own):
        if c in IGNORABLE:
            continue
        if pairs and pairs[-1] == c - 1:
            pairs[-1] = c
        else:
            pairs += [c, c]
    kotlin_rows.append(f"        // {i}: {name} — {len(own)} starters, {len(raw):,} bytes raw, {br:,} brotli\n"
                       "        intArrayOf(" + ", ".join(f"0x{v:x}" for v in pairs) + "),")

kotlin_out.write_text(
    "package studio.xpost.fonts\n\n"
    "// Generated by tools/fonts/build_emoji.py from Twemoji 17.0.3 (COLRv0, CC-BY 4.0; see THIRD_PARTY_NOTICES.md).\n"
    "// Chunk i lives at composeResources/files/emoji/emoji_i.ttf. Pairs are inclusive [start, end] ranges of the\n"
    "// code points that chunk owns; each code point is owned by exactly one chunk, and that chunk contains every\n"
    "// emoji sequence starting with it. FE0F and ZWJ are in every chunk; U+20E3 and tags only where a sequence\n"
    "// uses them. None of them route.\n"
    "internal val EMOJI_CHUNK_RANGES: Array<IntArray> = arrayOf(\n" + "\n".join(kotlin_rows) + "\n)\n",
    encoding="utf-8",
)
total_raw = sum(r[4] for r in results)
total_br = sum(r[5] for r in results)
print(json.dumps({"chunks": [dict(zip(("i", "name", "starters", "glyphs", "raw", "brotli"), r)) for r in results],
                  "totalRaw": total_raw, "totalBrotli": total_br, "fullRaw": prepared.stat().st_size,
                  "fullBrotli": len(brotli.compress(prepared.read_bytes(), quality=11))}, indent=1))
