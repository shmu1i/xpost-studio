#!/usr/bin/env python3
"""Text completeness heuristic for an exported picture (no OCR): inside the card, finds the longest
vertical run of rows without "ink" (pixels that differ clearly from the card background, or a quarter
of the row that differs faintly: images, avatars and connector lines count as ink) and the typical
line pitch of the text.

Usage: python3 -I scripts/ink_runs.py <image> <contentX> <contentY> <scale>
  contentX/contentY: top-left of the post content in the picture (the export report's contentX/Y).
Prints JSON: card bounds, maxBlankDp (+ where), pitchDp (median distance between text line starts),
bottomInk (share of ink rows in the lower quarter of the card above the footer)."""
import json, sys

import numpy as np
from PIL import Image

path, cx, cy, scale = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), float(sys.argv[4])
im = np.asarray(Image.open(path).convert("RGB")).astype(np.int16)
H, W, _ = im.shape
x0 = min(W - 1, cx + int(4 * scale))
bg = im[min(H - 1, cy + int(4 * scale)), x0]

# Card bottom: last row of the left padding column that still shows the card background.
col = np.abs(im[:, x0] - bg).max(axis=1)
bottom = cy
for y in range(cy, H):
    if col[y] <= 12:
        bottom = y
    elif y - bottom > int(8 * scale):
        break

L, R = cx + int(8 * scale), W - cx - int(8 * scale)
# Each row against the card background at its own left padding (follows a gradient sheen).
rowbg = im[cy:bottom + 1, x0][:, None, :]
diff = np.abs(im[cy:bottom + 1, L:R] - rowbg).max(axis=2)
# Ink: glyphs, lines, avatars (strong contrast) or a surface such as a white photo on a cream card
# (a faint but wide difference).
ink = ((diff > 48).sum(axis=1) >= max(2, int(scale))) | ((diff >= 4).mean(axis=1) >= 0.25)

best = cur = 0
best_at = None
start = 0
for i, v in enumerate(ink):
    if v:
        cur = 0
        start = i + 1
    else:
        cur += 1
        if cur > best:
            best, best_at = cur, cy + start

# Ink runs (text lines, images...): pitch = median distance between consecutive run starts.
starts = [i for i in range(1, len(ink)) if ink[i] and not ink[i - 1]]
diffs = np.diff(starts) if len(starts) > 2 else np.array([0])
pitch = float(np.median(diffs)) if len(diffs) else 0.0

# Lower quarter of the card, minus the footer (date + metrics + window bottom, ~110 dp).
foot = int(110 * scale)
lo, hi = int(len(ink) * 0.75), max(int(len(ink) * 0.75) + 1, len(ink) - foot)
bottom_ink = float(ink[lo:hi].mean()) if hi > lo else 0.0

print(json.dumps({
    "w": W, "h": H, "cardTop": cy, "cardBottom": int(bottom), "cardHdp": round((bottom - cy) / scale),
    "maxBlankDp": round(best / scale, 1), "blankAtDp": round((best_at or 0) / scale), "pitchDp": round(pitch / scale, 1),
    "inkRows": int(ink.sum()), "bottomInk": round(bottom_ink, 3),
}))
