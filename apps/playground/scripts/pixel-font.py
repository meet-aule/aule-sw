"""Draws Aule Pixel, the digits of the session's clock (FIGMA.md D90, D100): squares of the scene's grid,
8 to an em, each digit 5 by 7. Run it again after changing a drawing:

  uvx --from "fonttools[woff]==4.60.1" --with brotli python scripts/pixel-font.py web/public/fonts/aule-pixel.woff2
"""
import sys
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
S = 128  # a square; the em is 8 of them
G = {
 "zero": ("0", "01110 10001 10001 10001 10001 10001 01110"), "one": ("1", "00100 01100 00100 00100 00100 00100 01110"),
 "two": ("2", "01110 10001 00001 00110 01000 10000 11111"), "three": ("3", "01110 10001 00001 00110 00001 10001 01110"),
 "four": ("4", "00010 00110 01010 10010 11111 00010 00010"), "five": ("5", "11111 10000 11110 00001 00001 10001 01110"),
 "six": ("6", "01110 10000 10000 11110 10001 10001 01110"), "seven": ("7", "11111 00001 00010 00100 00100 00100 00100"),
 "eight": ("8", "01110 10001 10001 01110 10001 10001 01110"), "nine": ("9", "01110 10001 10001 01111 00001 00001 01110"),
 "colon": (":", "0 0 1 0 1 0 0"), "plus": ("+", "00000 00100 00100 11111 00100 00100 00000"),
}
def draw(rows):
    pen = TTGlyphPen(None)
    for y, row in enumerate(rows.split()):
        x = 0
        while x < len(row):
            if row[x] == "1":
                e = x
                while e < len(row) and row[e] == "1": e += 1
                a, b, t = x * S, e * S, (7 - y) * S
                pen.moveTo((a, t - S)); pen.lineTo((a, t)); pen.lineTo((b, t)); pen.lineTo((b, t - S)); pen.closePath(); x = e
            else: x += 1
    return pen.glyph()
empty = TTGlyphPen(None).glyph()
f = FontBuilder(8 * S, isTTF=True); names = [".notdef", "space", *G]
f.setupGlyphOrder(names); f.setupCharacterMap({32: "space", **{ord(c): n for n, (c, _) in G.items()}})
f.setupGlyf({".notdef": empty, "space": empty, **{n: draw(r) for n, (_, r) in G.items()}})
# A browser draws a glyph's first square at its left bearing: 0 for the 1, whose first column is empty, put it a square to the left.
left = lambda r: min(row.index("1") for row in r.split() if "1" in row)
f.setupHorizontalMetrics({".notdef": (6 * S, 0), "space": (3 * S, 0), **{n: ((len(r.split()[0]) + 1) * S, left(r) * S) for n, (_, r) in G.items()}})
f.setupHorizontalHeader(ascent=7 * S, descent=-S)
f.setupNameTable({"familyName": "Aule Pixel", "styleName": "Regular", "copyright": "Aule"})
f.setupOS2(sTypoAscender=7 * S, sTypoDescender=-S, sTypoLineGap=0, usWinAscent=7 * S, usWinDescent=S); f.setupPost()
f.font["head"].created = f.font["head"].modified = 0
f.font.flavor = "woff2"; f.save(sys.argv[1])
