"""Subset the two self-hosted fonts to the characters the city page uses.

Usage (from anywhere): python fonts/subset.py <DelaGothicOne-Regular.ttf> <DotGothic16-Regular.ttf>
Needs fontTools and brotli (pip install fonttools brotli). Re-run after adding any Japanese text.

Keeps every non-ASCII character found in index.html, app.js and sim.js, plus ASCII, Latin-1, kana,
CJK punctuation, full-width forms, ・ and ●. Writes fonts/dela-gothic-one.woff2 and
fonts/dotgothic16.woff2 next to this script, then lists any page character a font lacks.
"""
import os
import sys

from fontTools import subset
from fontTools.ttLib import TTFont

HERE = os.path.dirname(os.path.abspath(__file__))
CITY = os.path.dirname(HERE)
SOURCES = ["index.html", "app.js", "sim.js"]
RANGES = [(0x20, 0x7E), (0xA0, 0xFF), (0x3000, 0x303F), (0x3040, 0x30FF), (0xFF00, 0xFFEF)]
EXTRA = "・●"


def page_chars():
    chars = set()
    for name in SOURCES:
        with open(os.path.join(CITY, name), encoding="utf-8") as f:
            chars.update(c for c in f.read() if ord(c) > 0x7E)
    return chars


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    found = page_chars()
    wanted = set(found) | set(EXTRA)
    for a, b in RANGES:
        wanted.update(map(chr, range(a, b + 1)))
    unicodes = sorted(ord(c) for c in wanted)
    page_cjk = sorted((c for c in found if ord(c) >= 0x2E80), key=ord)
    print(f"{len(found)} non-ASCII characters in {', '.join(SOURCES)} ({len(page_cjk)} CJK); {len(unicodes)} code points requested")

    opts = subset.Options()
    opts.flavor = "woff2"
    opts.layout_features = ["*"]  # keep 'vert' for the vertical sign and awnings
    opts.hinting = False
    opts.desubroutinize = True
    for src, name in zip(sys.argv[1:], ["dela-gothic-one", "dotgothic16"]):
        font = subset.load_font(src, opts)
        sub = subset.Subsetter(opts)
        sub.populate(unicodes=unicodes)
        sub.subset(font)
        dst = os.path.join(HERE, name + ".woff2")
        subset.save_font(font, dst, opts)
        cmap = TTFont(dst).getBestCmap()
        missing = "".join(c for c in page_cjk if ord(c) not in cmap)
        print(f"{name}.woff2: {os.path.getsize(dst) / 1024:.1f} KB, {len(cmap)} code points")
        print(f"  page CJK the font lacks (would fall back): {missing or 'none'}")


if __name__ == "__main__":
    main()
