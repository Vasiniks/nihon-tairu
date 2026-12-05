#!/usr/bin/env python3
"""
make_backup_board.py - breadboard drawing for the backup board: ONE tile module
on a 400-point half breadboard (see BACKUP_TILE_BOARD.md).

It is tile A's section of the main board (rows 3-23, same holes), with the
LEDs, capacitor and GND bridge moved into rows 22-30. Reuses the drawing helpers
and the netlist check from make_diagrams.py: the placement tables below are
checked against the one-tile circuit before anything is drawn.

    python3 schematic/make_backup_board.py

Writes backup_board_layout.svg (and .png if headless Chrome is available).
"""

import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import make_diagrams as md  # noqa: E402

P = md.P
ROWS = 30

# ---------------- placement tables (edit here) ----------------
DIODES = [               # name, anode hole, cathode (band) hole: same holes as tile A on the main board
    ("D1", "7c", "15c"), ("D2", "11b", "15b"), ("D3", "3d", "7d"), ("D4", "3e", "11e"),
    ("D5", "7h", "15h"), ("D6", "11i", "15i"), ("D7", "3g", "7g"), ("D8", "3f", "11f"),
    ("D9", "15g", "19g"),
]
RES = [
    ("R1", "10 kΩ", "15d", "19d", ("brown", "black", "orange", "gold")),
    ("R2", "2 kΩ", "19c", "23c", ("red", "black", "red", "gold")),
]
JUMPERS = [
    ("3a", ("T-", 3), md.GNDW, False),      # bridge 1 DC- -> GND
    ("3j", ("B-", 3), md.GNDW, False),      # bridge 2 DC- -> GND
    ("15e", "15f", md.VG, False),           # VGEN: both DC+ rows across the gap
    ("23a", ("T-", 23), md.GNDW, False),    # R2 -> GND
    ("19j", ("B+", 21), md.VG, False),      # VLED strip -> bottom + rail
    (("T-", 30), ("B-", 30), md.GNDW, False),  # GND rails bridge
]
CAPS = [("C", "B", 29)]
LEDS = [("LED_1", "B", 22, "#e53935"), ("LED_2", "B", 25, "#fdd835")]   # LED short leg -> B- at N+3
OFFBOARD = [
    ("MOT.1a", "7a"), ("MOT.1b", "11a"), ("MOT.2a", "7j"), ("MOT.2b", "11j"),
    ("ESP.GPIO1", "19a"), ("ESP.GND", ("T-", 16)),
]
EXPECTED = {
    "VGEN": ["D1.K", "D2.K", "D5.K", "D6.K", "D9.A", "R1.1"],
    "ADC": ["R1.2", "R2.1", "ESP.GPIO1"],
    "VLED": ["D9.K", "C.+", "RL1.1", "RL2.1"],
    "GND": ["D3.A", "D4.A", "D7.A", "D8.A", "R2.2", "ESP.GND", "C.-", "LED_1.K", "LED_2.K"],
    "C1_AC1": ["MOT.1a", "D1.A", "D3.K"],
    "C1_AC2": ["MOT.1b", "D2.A", "D4.K"],
    "C2_AC1": ["MOT.2a", "D5.A", "D7.K"],
    "C2_AC2": ["MOT.2b", "D6.A", "D8.K"],
    "LED_1_MID": ["RL1.2", "LED_1.A"],
    "LED_2_MID": ["RL2.2", "LED_2.A"],
}


def use_tables():
    """Point make_diagrams' netlist check at this board's tables."""
    md.BB_DIODES, md.BB_RES, md.BB_JUMPERS = DIODES, RES, JUMPERS
    md.BB_CAPS, md.BB_LEDS, md.OFFBOARD = CAPS, LEDS, OFFBOARD
    md.OFFBOARD_PREFIX = ("MOT", "ESP")
    md.HAT_WIRES, md.HAT_SIGNALS = [], {}
    md.EXPECTED_NETS = EXPECTED
    md.REQUIRED_PARTS = [n for n, _a, _k in DIODES] + ["R1", "R2", "LED_1", "LED_2"]


def draw(path, leave_empty):
    W, H = 1500, 1000
    md.BX, md.BY = 470, 250
    BX, BY, rx, loc = md.BX, md.BY, md.rx, md.loc
    s = md.Svg(W, H, "#f3f4f6", "Nihon no Tairu - backup board, one tile module - Hack the Ridge 2026")
    s.text(30, 44, "Backup board: one tile module", size=24, weight="bold")
    for i, ln in enumerate(("400-point half breadboard, top view. Rows 3–23 are tile A's section of the main",
                            "board, hole for hole; LEDs, capacitor and GND bridge sit in rows 22–30.",
                            "Swap in: motor + LEDs here, GND → ESP GND, 19a → GPIO1 (tile A) or GPIO2 (tile B).")):
        s.text(30, 70 + i * 19, ln, size=14, fill="#555")

    # board
    bx0, bx1 = BX - 2.2 * P, BX + (ROWS + 1.2) * P
    by1 = BY + 20.7 * P
    s.rect(bx0, BY, bx1 - bx0, by1 - BY, rx=10, fill="#fbfbf7", stroke="#c3c3ba", width=2)
    s.rect(bx0 + 8, BY + 9.8 * P, bx1 - bx0 - 16, 1.2 * P, rx=3, fill="#e7e7e0")
    for yy, col in ((0.5, md.RED), (2.9, md.RAIL_BLUE), (17.7, md.RAIL_BLUE), (20.1, md.RED)):
        s.line(rx(2), BY + yy * P, rx(ROWS), BY + yy * P, stroke=col, width=2.6)
    for name, yy in md.RAILY.items():
        sign = "+" if name.endswith("+") else "−"
        col = md.RED if sign == "+" else md.RAIL_BLUE
        for x in (bx0 + 16, bx1 - 16):
            s.text(x, BY + yy * P + 5, sign, size=15, weight="bold", anchor="middle", fill=col)
    for r in range(1, ROWS + 1):
        for c in md.YC:
            x, y = loc(f"{r}{c}")
            s.rect(x - 3.6, y - 3.6, 7.2, 7.2, rx=1.5, fill="#4a4a4a", opacity=0.75)
        if md.has_rail_hole(r):
            for rn in md.RAILY:
                x, y = loc((rn, r))
                s.rect(x - 3.6, y - 3.6, 7.2, 7.2, rx=1.5, fill="#4a4a4a", opacity=0.75)
        if r == 1 or r % 5 == 0:
            s.text(rx(r), BY + 3.75 * P, str(r), size=10, anchor="middle", fill="#777")
            s.text(rx(r), BY + 17.35 * P, str(r), size=10, anchor="middle", fill="#777")
    for c in md.YC:
        for x in (BX - 1.25 * P, BX + (ROWS + 0.25) * P):
            s.text(x, BY + md.YC[c] * P + 4.5, c, size=12, anchor="middle", weight="bold", fill="#555")
    s.text(bx1 + 12, BY + 1.2 * P + 5, "top + : unused", size=12, fill="#888")
    s.text(bx1 + 12, BY + 2.2 * P + 5, "top − : GND", size=12, fill=md.RAIL_BLUE)
    s.text(bx1 + 12, BY + 18.4 * P + 5, "bottom − : GND", size=12, fill=md.RAIL_BLUE)
    s.text(bx1 + 12, BY + 19.4 * P + 5, "bottom + : VLED", size=12, fill=md.RED)

    gy = BY + 10.4 * P + 4
    for r, txt, col, dy, dx in [(3, "DC−", md.BLK, 0, 0), (7, "AC1", "#444", 0, 0), (11, "AC2", "#444", 0, 0),
                                (15, "VGEN", md.VG, 0, 32), (19, "ADC", "#9a7000", -6, 0),
                                (19, "VLED", md.VG, 8, 0), (23, "GND", md.BLK, -6, 0)]:
        s.text(rx(r) + dx, gy + dy, txt, size=10.5, anchor="middle", weight="bold", fill=col)

    # parts
    for name, a, k in DIODES:
        md.bb_diode(s, name, a, k)
    for name, val, h1, h2, bands in RES:
        md.bb_res(s, loc(h1), loc(h2), bands)
    for name, val, h1, h2, _b in RES:
        lab_row = {"R1": "e", "R2": "b"}[name]
        x1, _ = loc(h1)
        x2, _ = loc(h2)
        txt = f"{name} {val.replace(' kΩ', 'k')}"
        w = 9 + len(txt) * 6.2
        s.rect((x1 + x2) / 2 - w / 2, BY + md.YC[lab_row] * P - 8, w, 15, rx=4, fill="#ffffff", opacity=0.92)
        s.text((x1 + x2) / 2, BY + md.YC[lab_row] * P + 4, txt, size=11, anchor="middle", weight="bold")
    for name, pair, r in CAPS:
        md.bb_cap(s, pair, r, name, by1 + 18)
    for name, pair, n, colr in LEDS:
        rh, lh = md.led_holes(pair, n)
        md.bb_res(s, loc((pair + "+", n)), loc(rh), ("red", "red", "brown", "gold"))
        md.bb_led(s, lh, (pair + "-", n + 3), colr)
        s.text(rx(n), by1 + 36, "220Ω", size=11, anchor="middle", weight="bold")
        s.text(rx(n), by1 + 52, name.replace("_", " "), size=11, anchor="middle", weight="bold", fill=md.BLU)
    for a, b, col, dashed in JUMPERS:
        arc = -0.18 if a == "19j" else (-0.06 if isinstance(a, tuple) else 0.0)
        md.bb_wire(s, [loc(a), loc(b)], col, dashed, arc=arc)
    for hole in leave_empty:
        x, y = loc(hole)
        s.circle(x, y, 6, fill="none", stroke="#d32f2f", width=1.4)

    # motor, off board on the left
    mx0, my0 = 40, BY + 120
    s.rect(mx0, my0, 120, 120, rx=10, fill="#b4b8bc", stroke="#6b7075", width=2)
    for cx, cy in ((16, 16), (104, 16), (16, 104), (104, 104)):
        s.circle(mx0 + cx, my0 + cy, 5, fill="#7d8287")
    s.circle(mx0 + 60, my0 + 60, 30, fill="#8e9398", stroke="#6b7075", width=1.5)
    s.circle(mx0 + 60, my0 + 60, 8, fill="#e0e0e0", stroke="#777", width=1)
    s.text(mx0 + 60, my0 + 140, "MOTOR (the tile's)", size=13, anchor="middle", weight="bold", fill=md.BLU)
    s.text(mx0 + 60, my0 + 156, "NEMA17 17HS3401", size=12, anchor="middle", fill="#333")
    wc = dict(md.MOTOR_WIRES)
    lanes_top = [("black", "7a", BY - 50), ("green", "11a", BY - 30)]
    for i, (cname, hole, lane) in enumerate(lanes_top):
        hx, hy = loc(hole)
        sx = mx0 + 40 + i * 20
        md.bb_wire(s, [(sx, my0), (sx, lane), (hx, lane), (hx, hy)], wc[cname])
    lanes_bot = [("red", "11j", by1 + 95, 215), ("blue", "7j", by1 + 75, 195)]
    for i, (cname, hole, lane, lx) in enumerate(lanes_bot):
        hx, hy = loc(hole)
        sy = my0 + 70 + i * 20
        md.bb_wire(s, [(mx0 + 120, sy), (lx, sy), (lx, lane), (hx, lane), (hx, hy)], wc[cname])
    s.text(mx0 + 60, BY - 58, "coil 1: green + black", size=12, anchor="middle", weight="bold")
    s.text(mx0 + 60, by1 + 115, "coil 2: blue + red", size=12, anchor="middle", weight="bold")
    s.para(28, my0 + 185, "Red & black are COIL wires, NOT power / ground!", 150, size=11.5, lh=15,
           fill=md.RED, weight="bold")

    # leads to the ESP board, off to the right
    ex = bx1 + 150
    ax, ay = loc("19a")
    md.bb_wire(s, [(ax, ay), (ax, BY - 70), (ex, BY - 70)], md.YEL)
    s.text(ex + 12, BY - 74, "→ ESP GPIO1 (replacing tile A)", size=13, weight="bold", fill="#9a7000")
    s.text(ex + 12, BY - 56, "   or GPIO2 (replacing tile B)", size=13, weight="bold", fill="#9a7000")
    gx, gyy = loc(("T-", 16))
    md.bb_wire(s, [(gx, gyy), (gx, BY - 30), (ex, BY - 30)], md.GNDW)
    s.text(ex + 12, BY - 26, "→ ESP GND (shared ground)", size=13, weight="bold", fill=md.GNDW)

    # legend
    ty = by1 + 150
    lines = [
        "Diodes (band = cathode, every band points to the higher row): D1 7c→15c · D2 11b→15b · D3 3d→7d · D4 3e→11e",
        "D5 7h→15h · D6 11i→15i · D7 3g→7g · D8 3f→11f · D9 15g→19g",
        "R1 10k 15d–19d · R2 2k 19c–23c · orange 15e↔15f (VGEN) · orange 19j → bottom + rail (VLED)",
        "grey: 3a → top − · 3j → bottom − · 23a → top − · top − ↔ bottom − at row 30",
        "LED 1: 220 Ω bottom + → 22j, long leg 22i, short leg → bottom − 25 · "
        "LED 2: 220 Ω bottom + → 25j, long leg 25i, short leg → bottom − 28",
        "Cap 100 µF: + leg bottom + rail, stripe leg bottom − rail, row 29 · "
        "Motor: green 11a, black 7a, blue 7j, red 11j",
        "Leave empty (under part bodies, red circles): " + " ".join(leave_empty),
    ]
    for i, ln in enumerate(lines):
        s.text(30, ty + i * 21, ln, size=13, family=md.MONO if False else md.FONT)
    s.save(path)
    return W, H


def main():
    use_tables()
    md.BX, md.BY = 470, 250
    errors, leave_empty = md.check_netlist()
    if errors:
        print("Backup board does NOT match the one-tile circuit:")
        for e in errors:
            print("  -", e)
        sys.exit(1)
    print("netlist check: OK (one tile module)")
    svg = os.path.join(HERE, "backup_board_layout.svg")
    w, h = draw(svg, leave_empty)
    print("wrote", svg)
    png = svg[:-4] + ".png"
    if md.svg_to_png(svg, png, w, h):
        print("wrote", png)
    else:
        print("PNG skipped (no headless Chrome)")


if __name__ == "__main__":
    main()
