#!/usr/bin/env python3
"""
make_diagrams.py - StepTile (Hack the Ridge 2026) circuit diagrams.

Writes, next to this file:
    steptile_schematic.svg   circuit schematic (Devpost-friendly, light background)
    breadboard_layout.svg    top-down breadboard wiring layout (830-point board)

Python 3, standard library only:
    python3 schematic/make_diagrams.py

The breadboard placement lives in the BB_* tables below. When you run the
script it also builds a netlist from those tables (strips, rails, jumpers) and
checks it against the intended circuit (EXPECTED_NETS). If you move a part and
break a connection, the script tells you which one.
"""

import math
import os
import sys
import textwrap
from xml.sax.saxutils import escape

HERE = os.path.dirname(os.path.abspath(__file__))

FONT = "Helvetica Neue, Helvetica, Arial, sans-serif"
MONO = "Menlo, Consolas, 'DejaVu Sans Mono', monospace"

# Colours ------------------------------------------------------------------
INK = "#1b1b1b"
RED = "#d32f2f"          # VGEN / VLED
BLK = "#212121"          # GND
YEL = "#fbc02d"          # ADC signal (breadboard wire)
ADC_SCH = "#a87900"      # ADC net on the schematic (darker, readable on white)
GRN = "#2e7d32"          # motor coil A
BLU = "#1565c0"          # motor coil B
ORG = "#ef6c00"          # 3V3
PUR = "#7b1fa2"          # IR OUT -> GPIO2
RAIL_BLUE = "#1e63c6"
GRAY = "#6b6b6b"


def fmt(v):
    if isinstance(v, float):
        s = f"{v:.2f}".rstrip("0").rstrip(".")
        return "0" if s in ("", "-0") else s
    return str(v)


def shade(hex_color, k=0.62):
    h = hex_color.lstrip("#")
    r, g, b = (int(h[i:i + 2], 16) for i in (0, 2, 4))
    return "#%02x%02x%02x" % (int(r * k), int(g * k), int(b * k))


class Svg:
    """Tiny SVG writer."""

    def __init__(self, w, h, bg, title):
        self.w, self.h, self.title = w, h, title
        self.parts = []
        self.rect(0, 0, w, h, fill=bg)

    @staticmethod
    def _a(kw):
        out = []
        for k, v in kw.items():
            if v is None or v is False:
                continue
            k = k.rstrip("_").replace("_", "-")
            out.append(f'{k}="{escape(fmt(v), {chr(34): "&quot;"})}"')
        return " ".join(out)

    def raw(self, s):
        self.parts.append(s)

    def el(self, tag, body=None, **kw):
        a = self._a(kw)
        self.raw(f"<{tag} {a}/>" if body is None else f"<{tag} {a}>{body}</{tag}>")

    def line(self, x1, y1, x2, y2, stroke=INK, width=2.0, dash=None, cap="round", opacity=None):
        self.el("line", x1=x1, y1=y1, x2=x2, y2=y2, stroke=stroke, stroke_width=width,
                stroke_linecap=cap, stroke_dasharray=dash, opacity=opacity)

    def polyline(self, pts, stroke=INK, width=2.0, dash=None, fill="none", opacity=None):
        self.el("polyline", points=" ".join(f"{fmt(x)},{fmt(y)}" for x, y in pts), fill=fill,
                stroke=stroke, stroke_width=width, stroke_dasharray=dash,
                stroke_linejoin="round", stroke_linecap="round", opacity=opacity)

    def polygon(self, pts, fill=INK, stroke=None, width=1.0):
        self.el("polygon", points=" ".join(f"{fmt(x)},{fmt(y)}" for x, y in pts), fill=fill,
                stroke=stroke, stroke_width=width if stroke else None, stroke_linejoin="round")

    def rect(self, x, y, w, h, fill="none", stroke=None, width=1.0, rx=0, dash=None, opacity=None):
        self.el("rect", x=x, y=y, width=w, height=h, rx=rx or None, fill=fill, stroke=stroke,
                stroke_width=width if stroke else None, stroke_dasharray=dash, opacity=opacity)

    def circle(self, cx, cy, r, fill=INK, stroke=None, width=1.0, opacity=None):
        self.el("circle", cx=cx, cy=cy, r=r, fill=fill, stroke=stroke,
                stroke_width=width if stroke else None, opacity=opacity)

    def path(self, d, fill="none", stroke=INK, width=2.0, dash=None, opacity=None):
        self.el("path", d=d, fill=fill, stroke=stroke, stroke_width=width if stroke else None,
                stroke_dasharray=dash, stroke_linejoin="round", stroke_linecap="round",
                opacity=opacity)

    def text(self, x, y, s, size=14, anchor="start", weight="normal", fill=INK, style=None,
             family=FONT, opacity=None, halo=None):
        extra = {}
        if halo:  # white outline behind the glyphs so text stays readable over wires
            extra = dict(stroke=halo, stroke_width=3.2, paint_order="stroke", stroke_linejoin="round")
        self.el("text", escape(s), x=x, y=y, font_size=size, text_anchor=anchor,
                font_weight=weight, fill=fill, font_style=style, font_family=family,
                opacity=opacity, **extra)

    def rich(self, x, y, segs, size=14, anchor="start", fill=INK, family=FONT):
        """segs: list of str or (str, {weight, fill, family, style, size})."""
        body = []
        for seg in segs:
            if isinstance(seg, str):
                body.append(escape(seg))
                continue
            t, st = seg
            kw = {"font_weight": st.get("weight"), "fill": st.get("fill"),
                  "font_family": st.get("family"), "font_style": st.get("style"),
                  "font_size": st.get("size")}
            body.append(f"<tspan {self._a(kw)}>{escape(t)}</tspan>")
        self.raw(f'<text {self._a(dict(x=x, y=y, font_size=size, text_anchor=anchor, fill=fill, font_family=family))}>'
                 + "".join(body) + "</text>")

    def para(self, x, y, text, width, size=13, lh=None, **kw):
        lh = lh or size * 1.38
        cpl = max(10, int(width / (size * 0.53)))
        for ln in textwrap.wrap(text, cpl):
            self.text(x, y, ln, size=size, **kw)
            y += lh
        return y

    def open(self, transform):
        self.raw(f'<g transform="{transform}">')

    def close(self):
        self.raw("</g>")

    def save(self, path):
        head = ('<?xml version="1.0" encoding="UTF-8"?>\n'
                f'<svg xmlns="http://www.w3.org/2000/svg" width="{self.w}" height="{self.h}" '
                f'viewBox="0 0 {self.w} {self.h}">\n<title>{escape(self.title)}</title>\n')
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(head + "\n".join(self.parts) + "\n</svg>\n")


# ===========================================================================
# SCHEMATIC
# ===========================================================================

def _local(s, x1, y1, x2, y2):
    """Open a group whose +x axis runs from (x1,y1) to (x2,y2); return half-length."""
    cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
    ang = math.degrees(math.atan2(y2 - y1, x2 - x1))
    s.open(f"translate({fmt(float(cx))},{fmt(float(cy))}) rotate({fmt(float(ang))})")
    return math.hypot(x2 - x1, y2 - y1) / 2


def s_wire(s, pts, color=INK, width=2.4, dash=None):
    s.polyline(pts, stroke=color, width=width, dash=dash)


def s_dot(s, x, y, color=INK):
    s.circle(x, y, 4.8, fill=color)


def s_diode(s, ax, ay, kx, ky, color=INK, fill="#ffffff", led=False):
    """Diode from anode (ax,ay) to cathode (kx,ky): triangle points at the bar (cathode)."""
    h = _local(s, ax, ay, kx, ky)
    t = 13
    s.line(-h, 0, -t, 0, stroke=color, width=2.4)
    s.line(t, 0, h, 0, stroke=color, width=2.4)
    s.polygon([(-t, -t), (-t, t), (t, 0)], fill=fill, stroke=color, width=2.2)
    s.line(t, -t - 1, t, t + 1, stroke=color, width=3.2)
    if led:  # two arrows pointing away (light out)
        for off in (-6, 5):
            x0, y0 = off, -t - 5
            dx, dy = 0.55, -0.83
            x1, y1 = x0 + dx * 15, y0 + dy * 15
            s.line(x0, y0, x1, y1, stroke=color, width=1.8)
            px, py = -dy, dx
            bx, by = x1 - dx * 6, y1 - dy * 6
            s.polygon([(x1 + dx * 1.5, y1 + dy * 1.5), (bx + px * 3.4, by + py * 3.4),
                       (bx - px * 3.4, by - py * 3.4)], fill=color)
    s.close()


def s_res(s, x1, y1, x2, y2, color=INK):
    h = _local(s, x1, y1, x2, y2)
    zl = 26
    s.line(-h, 0, -zl, 0, stroke=color, width=2.4)
    s.line(zl, 0, h, 0, stroke=color, width=2.4)
    n = 6
    step = 2 * zl / n
    pts = [(-zl, 0)] + [(-zl + step * (i + 0.5), -9 if i % 2 == 0 else 9) for i in range(n)] + [(zl, 0)]
    s.polyline(pts, stroke=color, width=2.4)
    s.close()


def s_cap(s, px, py, mx, my, color=INK):
    """Polarised capacitor: (+) end at (px,py), (-) end at (mx,my)."""
    h = _local(s, px, py, mx, my)
    s.line(-h, 0, -5, 0, stroke=color, width=2.4)
    s.line(-5, -16, -5, 16, stroke=color, width=3.2)           # straight (+) plate
    s.path("M 12,-16 Q 0,0 12,16", stroke=color, width=3.2)     # curved (-) plate
    s.line(6, 0, h, 0, stroke=color, width=2.4)
    s.close()


def s_coil(s, x1, y, x2, color, humps=4):
    w = (x2 - x1) / humps
    d = f"M {fmt(float(x1))},{fmt(float(y))} " + " ".join(
        f"a {fmt(w / 2)},{fmt(w / 2)} 0 0 1 {fmt(float(w))},0" for _ in range(humps))
    s.path(d, stroke=color, width=2.8)


def s_gnd(s, x, y, color=INK):
    s.line(x, y, x, y + 14, stroke=color, width=2.4)
    for i, w in enumerate((28, 18, 8)):
        yy = y + 14 + i * 6
        s.line(x - w / 2, yy, x + w / 2, yy, stroke=color, width=2.4)


def s_tag(s, x, y, text, color, size=14):
    w = len(text) * size * 0.66 + 16
    s.rect(x - w / 2, y - size * 0.95, w, size * 1.55, rx=5, fill=color)
    s.text(x, y + size * 0.33, text, size=size, anchor="middle", weight="bold", fill="#ffffff")


def draw_schematic(path):
    W, H = 1800, 1120
    s = Svg(W, H, "#fcfcf9", "StepTile - circuit schematic - Hack the Ridge 2026")
    s.rect(14, 14, W - 28, H - 28, stroke="#cfcfc6", width=1.5, rx=8)

    s.text(40, 60, "StepTile — circuit schematic", size=30, weight="bold")
    s.text(40, 88, "A footstep turns a NEMA17 stepper used as a generator → the LEDs flash, "
                   "and an ESP32-S3 counts every step from the voltage spike.", size=15, fill="#555")
    s.rich(40, 134, [("Motor: NEMA17 17HS3401", {"weight": "bold"}),
                     " (bipolar, 4 wires = 2 separate coils A and B). Each coil gets its own bridge rectifier."],
           size=14)

    YT, YB, YAC = 200, 600, 400

    # ---------------- two bridge rectifiers ----------------
    bridges = [
        dict(n="A", xl=140, xr=320, col=GRN, d=("D1", "D2", "D3", "D4")),
        dict(n="B", xl=420, xr=600, col=BLU, d=("D5", "D6", "D7", "D8")),
    ]
    for b in bridges:
        xl, xr, col = b["xl"], b["xr"], b["col"]
        for x in (xl, xr):
            s_wire(s, [(x, YT), (x, 240)], RED)
            s_wire(s, [(x, 360), (x, 440)])
            s_wire(s, [(x, 560), (x, YB)])
        # top diodes: AC -> VGEN (cathode/bar at the top); bottom diodes: GND -> AC
        s_diode(s, xl, 360, xl, 240)
        s_diode(s, xr, 360, xr, 240)
        s_diode(s, xl, 560, xl, 440)
        s_diode(s, xr, 560, xr, 440)
        d1, d2, d3, d4 = b["d"]
        s.text(xl - 18, 305, d1, size=15, anchor="end", weight="bold")
        s.text(xr + 18, 305, d2, size=15, weight="bold")
        s.text(xl - 18, 505, d3, size=15, anchor="end", weight="bold")
        s.text(xr + 18, 505, d4, size=15, weight="bold")
        # the motor coil sits between the two AC nodes
        s_wire(s, [(xl, YAC), (xl + 40, YAC)], col, 2.8)
        s_coil(s, xl + 40, YAC, xr - 40, col)
        s_wire(s, [(xr - 40, YAC), (xr, YAC)], col, 2.8)
        s_dot(s, xl, YAC)
        s_dot(s, xr, YAC)
        s.text(xl + 9, YAC + 22, b["n"] + "1", size=14, weight="bold", fill=col)
        s.text(xr - 9, YAC + 22, b["n"] + "2", size=14, weight="bold", fill=col, anchor="end")
        s.text((xl + xr) / 2, YAC - 24, "coil " + b["n"], size=14, anchor="middle", style="italic", fill=col)
        s.text((xl + xr) / 2, 178, f"Bridge {b['n']}: {d1}–{d4}", size=14, anchor="middle", weight="bold")

    # VGEN bus (both DC+ outputs) and GND bus (both DC- outputs)
    s_wire(s, [(140, YT), (760, YT)], RED, 3)
    for x in (320, 420, 600, 700):
        s_dot(s, x, YT, RED)
    s_wire(s, [(140, YB), (600, YB)], INK, 2.6)
    for x in (320, 370, 420):
        s_dot(s, x, YB)
    s_gnd(s, 370, YB)
    s.text(375, YB + 56, "GND", size=13, anchor="middle", weight="bold")
    s_tag(s, 652, 178, "VGEN", RED)

    # ---------------- divider ----------------
    X = 700
    s_wire(s, [(X, YT), (X, 250)], RED)
    s_res(s, X, 250, X, 350)
    s_wire(s, [(X, 350), (X, 450)], ADC_SCH)
    s_dot(s, X, 400, ADC_SCH)
    s_res(s, X, 450, X, 550)
    s_wire(s, [(X, 550), (X, YB)])
    s_gnd(s, X, YB)
    s.text(X + 20, 296, "R1", size=15, weight="bold")
    s.text(X + 20, 315, "10 kΩ", size=14)
    s.text(X + 20, 496, "R2", size=15, weight="bold")
    s.text(X + 20, 515, "2 kΩ", size=14)
    # ADC tap -> ESP GPIO1
    s_wire(s, [(X, 400), (790, 400), (790, 740), (1010, 740)], ADC_SCH, 2.6)
    s_tag(s, 748, 381, "ADC", ADC_SCH, 13)
    s_tag(s, 900, 740, "ADC", ADC_SCH, 13)

    # divider callout
    s.rect(808, 472, 230, 100, rx=6, fill="#fdecea", stroke=RED, width=1.6)
    s.rich(822, 497, [("÷6 divider: ", {"weight": "bold"}), "12 V spike → 2 V"], size=14)
    s.text(822, 516, "at the pin (safe up to ~18 V).", size=14)
    s.text(822, 541, "Never connect the motor", size=14, weight="bold", fill=RED)
    s.text(822, 560, "directly to the ESP!", size=14, weight="bold", fill=RED)

    # ---------------- D9 isolation diode ----------------
    s_diode(s, 760, YT, 860, YT)
    s.text(810, 172, "D9  1N4001", size=15, anchor="middle", weight="bold")
    s.text(810, 234, "isolation diode", size=12.5, anchor="middle", fill="#444")
    s_wire(s, [(860, YT), (1600, YT)], RED, 3)
    s_wire(s, [(1600, YT), (1665, YT)], RED, 3, dash="6 7")
    s_tag(s, 905, 178, "VLED", RED)

    # ---------------- capacitor bank (optional) ----------------
    s.rect(905, 244, 250, 152, rx=8, stroke="#8a8a8a", width=1.5, dash="7 6")
    for i, x in enumerate((950, 1030, 1110)):
        s_dot(s, x, YT, RED)
        s_wire(s, [(x, YT), (x, 262)], RED)
        s_cap(s, x, 262, x, 322)
        s_wire(s, [(x, 322), (x, 345)])
        s_gnd(s, x, 345)
        s.text(x - 15, 281, "+", size=16, anchor="middle", weight="bold")
        s.text(x + 18, 297, ("C1", "C2", "Cn")[i], size=14, weight="bold")
    s.text(1070, 334, "…", size=18, anchor="middle", weight="bold")
    s.text(905, 416, "C1…Cn electrolytic: OPTIONAL", size=13, weight="bold")
    s.text(905, 434, "0 – a few hundred µF, ≥ 25 V,", size=13)
    s.text(905, 452, "stripe (−) to GND. Works with none.", size=13)

    # ---------------- LED branches ----------------
    led_cols = ("#e53935", "#fdd835", "#e53935", "#fdd835")
    for i, x in enumerate((1220, 1320, 1420, 1520)):
        s_dot(s, x, YT, RED)
        s_wire(s, [(x, YT), (x, 228)], RED)
        s_res(s, x, 228, x, 322)
        s_wire(s, [(x, 322), (x, 342)])
        s_diode(s, x, 342, x, 420, fill=led_cols[i], led=True)
        s_wire(s, [(x, 420), (x, 440)])
        s_gnd(s, x, 440)
        s.text(x - 16, 281, "220 Ω", size=13, anchor="end")
        s.text(x - 16, 386, f"LED{i + 1}", size=13, anchor="end", weight="bold")
    s.text(1572, 300, "×N", size=22, weight="bold", fill=RED)
    s.text(1572, 322, "add as many", size=13)
    s.text(1572, 339, "as you like", size=13)
    s.text(1178, 512, "LED branch = 220 Ω + LED from VLED to GND (4 drawn, ×N).", size=13)
    s.text(1178, 531, "Red/yellow LEDs light at ~2 V, white/blue need ~3 V,", size=13)
    s.text(1178, 550, "so red/yellow light more easily from a weak step.", size=13, weight="bold")

    # ---------------- ESP32-S3 ----------------
    ex0, ey0, ex1, ey1 = 1040, 650, 1340, 940
    s.rect(ex0, ey0, ex1 - ex0, ey1 - ey0, rx=8, fill="#eef3fb", stroke="#33475b", width=2.2)
    s.text(1190, 688, "ESP32-S3", size=22, anchor="middle", weight="bold")
    s.text(1190, 709, "Freenove ESP32-S3-WROOM", size=13, anchor="middle", fill="#444")
    for (y, name, side) in ((740, "GPIO1 (ADC1)", "L"), (860, "GND", "L"), (740, "3V3", "R"), (820, "GPIO2", "R")):
        if side == "L":
            s.line(1010, y, ex0, y, width=2.4)
            s.text(ex0 + 10, y + 5, name, size=14, weight="bold")
        else:
            s.line(ex1, y, ex1 + 30, y, width=2.4)
            s.text(ex1 - 10, y + 5, name, size=14, weight="bold", anchor="end")
    s.text(1190, 792, "3V3 must NOT connect", size=12.5, anchor="middle", weight="bold", fill=RED)
    s.text(1190, 808, "to the motor side", size=12.5, anchor="middle", weight="bold", fill=RED)
    s.rect(1166, ey1 - 9, 48, 16, rx=5, fill="#8d8d8d", stroke="#555")
    s.text(1190, ey1 - 15, "USB-C", size=11, anchor="middle", fill="#444")
    s.line(1190, ey1 + 7, 1190, 978, stroke="#555", width=3)
    s.text(1190, 996, "USB-C port labelled COM / UART → laptop", size=13, anchor="middle", weight="bold")
    s.text(1190, 1014, "the ESP's ONLY power (+ serial). Nothing else powers it.", size=12.5, anchor="middle")
    # ESP GND
    s_wire(s, [(1010, 860), (970, 860)])
    s_gnd(s, 970, 860)
    s.text(958, 852, "shared GND", size=12.5, anchor="end", weight="bold")

    # ---------------- optional IR fallback ----------------
    s.rect(1428, 646, 330, 292, rx=8, stroke="#7a7a7a", width=1.6, dash="8 6", fill="#fafafa")
    s.text(1593, 672, "OPTIONAL fallback step sensor", size=14, anchor="middle", weight="bold")
    s.text(1593, 690, "(only if the generator fails)", size=12.5, anchor="middle", fill="#555")
    s.rect(1572, 712, 160, 172, rx=6, fill="#e3ecf8", stroke="#33475b", width=1.8)
    s.text(1652, 786, "HW-201", size=16, anchor="middle", weight="bold")
    s.text(1652, 805, "IR obstacle", size=12.5, anchor="middle")
    s.text(1652, 821, "sensor", size=12.5, anchor="middle")
    for (y, name) in ((740, "VCC"), (820, "OUT"), (860, "GND")):
        s.line(1542, y, 1572, y, width=2.4)
        s.text(1580, y + 5, name, size=12.5, weight="bold")
    s_wire(s, [(1370, 740), (1542, 740)], ORG, 2.6, dash="8 5")
    s_wire(s, [(1370, 820), (1542, 820)], PUR, 2.6, dash="8 5")
    s.text(1456, 732, "3V3", size=12.5, anchor="middle", fill=ORG, weight="bold")
    s.text(1456, 812, "GPIO2", size=12.5, anchor="middle", fill=PUR, weight="bold")
    s_wire(s, [(1542, 860), (1500, 860)])
    s_gnd(s, 1500, 860)
    s.text(1652, 910, "OUT is active LOW", size=12.5, anchor="middle", weight="bold")
    s.text(1652, 926, "(LOW = foot detected)", size=12, anchor="middle", fill="#555")

    # ---------------- notes ----------------
    s.rect(36, 662, 728, 396, rx=8, fill="#ffffff", stroke="#d6d6cf")
    s.text(56, 692, "Notes", size=17, weight="bold")
    notes = [
        "Motor wires A1/A2 (coil A) and B1/B2 (coil B): colours vary by vendor. Find the pairs by "
        "shorting two wires and turning the shaft (pair = it gets hard to turn). Either wire of a pair "
        "can go to either side of its bridge.",
        "÷6 divider, R1 10 kΩ over R2 2 kΩ: a 12 V spike → 2 V at GPIO1. Never connect the motor "
        "directly to the ESP (its pins take max 3.3 V).",
        "D9 (isolation diode): the caps and LEDs sit after D9, so they can't smooth the ADC node. "
        "The ESP sees one sharp spike per step whatever caps are fitted, and the divider drains it. "
        "VLED is reached only through D9.",
        "Shared ground: ESP32-S3 GND = circuit GND. Every ground symbol is the same node.",
        "The ESP32-S3 is powered ONLY by USB-C (the port labelled COM / UART) from the laptop. "
        "Its 3V3 pin must NOT connect to the motor side; it only feeds the optional IR sensor.",
        "D1–D9: 1N4001 or 1N4007 (band = cathode). GPIO1 is on ADC1, which keeps working with "
        "WiFi on (avoid GPIO11–20 = ADC2).",
        "Test before connecting the ESP: spin the shaft by hand, the LEDs should blink, and the ADC "
        "node must stay below 3 V on a multimeter. Discharge caps through a 220 Ω before swapping.",
    ]
    y = 720
    for i, n in enumerate(notes):
        s.text(58, y, f"{i + 1}.", size=13.5, weight="bold")
        y = s.para(80, y, n, 668, size=13.5, lh=19) + 8

    # ---------------- title block ----------------
    tx, ty = 1428, 958
    s.rect(tx, ty, 330, 132, rx=6, fill="#ffffff", stroke="#33475b", width=1.8)
    s.text(tx + 14, ty + 28, "StepTile — Hack the Ridge 2026", size=17, weight="bold")
    s.line(tx, ty + 40, tx + 330, ty + 40, stroke="#33475b", width=1)
    s.text(tx + 14, ty + 60, "Footstep energy tile: circuit schematic", size=13)
    s.text(tx + 14, ty + 79, "Rev A · 2026-12-05 · sheet 1 of 1", size=13)
    s.text(tx + 14, ty + 98, "Build guide: WIRING.md + breadboard_layout.svg", size=12, fill="#444")
    s.text(tx + 14, ty + 117, "Generated by schematic/make_diagrams.py", size=12, fill="#777")

    s.save(path)


# ===========================================================================
# BREADBOARD
# ===========================================================================
#
# Drawn horizontally: rows 1..63 run left -> right, columns a..e (top half)
# and f..j (bottom half). a-e of one row are connected; f-j of one row are
# connected; nothing connects across the centre gap.
#
# Rails (both pairs: blue - rail on the inside, red + rail on the outside):
#   T+  top outer    = ESP 3V3   (only for the optional IR sensor)
#   T-  top inner    = GND
#   B-  bottom inner = GND       (cap bank -, LED cathodes)
#   B+  bottom outer = VLED      (cap bank +, LED resistors)

P = 20                      # 0.1 inch pitch in px
BX, BY = 300, 290           # x of row 1, y of board top
YC = {"a": 4.9, "b": 5.9, "c": 6.9, "d": 7.9, "e": 8.9,
      "f": 11.9, "g": 12.9, "h": 13.9, "i": 14.9, "j": 15.9}
RAILY = {"T+": 1.2, "T-": 2.2, "B-": 18.4, "B+": 19.4}
RAIL_NAME = {"T+": "top + rail (3V3)", "T-": "top − rail (GND)",
             "B-": "bottom − rail (GND)", "B+": "bottom + rail (VLED)"}


def rx(r):
    return BX + (r - 1) * P


def has_rail_hole(r):
    """Rail holes come in groups of 5 (3-7, 9-13, ... 57-61) like a real 830 board."""
    return 3 <= r <= 61 and (r - 2) % 6 != 0


def loc(e):
    """'15c' -> terminal hole xy; ('T-', 3) -> rail hole xy beside row 3."""
    if isinstance(e, tuple):
        name, r = e
        if not has_rail_hole(r):
            raise ValueError(f"no rail hole at row {r}")
        return float(rx(r)), BY + RAILY[name] * P
    r, c = int(e[:-1]), e[-1]
    return float(rx(r)), BY + YC[c] * P


# ---------------- placement tables (edit here) ----------------
BB_DIODES = [            # name, anode hole, cathode (band) hole
    ("D1", "7c", "15c"), ("D2", "11b", "15b"), ("D3", "3d", "7d"), ("D4", "3e", "11e"),
    ("D5", "7h", "15h"), ("D6", "11i", "15i"), ("D7", "3g", "7g"), ("D8", "3f", "11f"),
    ("D9", "15g", "19g"),
]
BB_RES = [               # name, value, hole 1, hole 2, colour bands
    ("R1", "10 kΩ", "15d", "19d", ("brown", "black", "orange", "gold")),
    ("R2", "2 kΩ", "19c", "23c", ("red", "black", "red", "gold")),
]
BB_JUMPERS = [           # from, to, colour, dashed
    ("3a", ("T-", 3), BLK, False),     # bridge A DC- -> GND
    ("3j", ("B-", 3), BLK, False),     # bridge B DC- -> GND
    ("15e", "15f", RED, False),        # VGEN: joins both DC+ rows across the gap
    ("23a", ("T-", 23), BLK, False),   # R2 -> GND
    ("19j", ("B+", 21), RED, False),   # VLED strip -> VLED rail
    (("T-", 61), ("B-", 61), BLK, False),  # GND rails bridge
]
BB_CAP_ROWS = [24, 27, 30]             # C1..C3 across B+/B- (optional)
BB_LED_ROWS = [33, 39, 45, 51]         # LED branch k: 220R B+ -> Nj, LED Ni -> B- at N+3
LED_FILL = ["#e53935", "#fdd835", "#e53935", "#fdd835"]
OFFBOARD = [             # off-board wire, endpoint on the board
    ("MOT.A1", "7a"), ("MOT.A2", "11a"), ("MOT.B1", "7j"), ("MOT.B2", "11j"),
    ("ESP.GPIO1", "19a"), ("ESP.GND", ("T-", 33)), ("ESP.3V3", ("T+", 36)),
    ("IR.GND", ("T-", 51)), ("IR.VCC", ("T+", 53)), ("IR.OUT", "ESP.GPIO2"),
]

EXPECTED_NETS = {
    "VGEN": ["D1.K", "D2.K", "D5.K", "D6.K", "D9.A", "R1.1"],
    "ADC": ["R1.2", "R2.1", "ESP.GPIO1"],
    "VLED": ["D9.K"] + [f"C{i + 1}.+" for i in range(len(BB_CAP_ROWS))]
            + [f"RL{i + 1}.1" for i in range(len(BB_LED_ROWS))],
    "GND": ["D3.A", "D4.A", "D7.A", "D8.A", "R2.2", "ESP.GND", "IR.GND"]
           + [f"C{i + 1}.-" for i in range(len(BB_CAP_ROWS))]
           + [f"LED{i + 1}.K" for i in range(len(BB_LED_ROWS))],
    "A_AC1": ["MOT.A1", "D1.A", "D3.K"],
    "A_AC2": ["MOT.A2", "D2.A", "D4.K"],
    "B_AC1": ["MOT.B1", "D5.A", "D7.K"],
    "B_AC2": ["MOT.B2", "D6.A", "D8.K"],
    "3V3": ["ESP.3V3", "IR.VCC"],
    "IR_OUT": ["IR.OUT", "ESP.GPIO2"],
}
for _k in range(len(BB_LED_ROWS)):
    EXPECTED_NETS[f"LED{_k + 1}_MID"] = [f"RL{_k + 1}.2", f"LED{_k + 1}.A"]


def part_pins():
    """Every part pin -> its board location (hole string or rail tuple)."""
    pins = {}
    for name, a, k in BB_DIODES:
        pins[name + ".A"], pins[name + ".K"] = a, k
    for name, _v, h1, h2, _b in BB_RES:
        pins[name + ".1"], pins[name + ".2"] = h1, h2
    for i, r in enumerate(BB_CAP_ROWS):
        pins[f"C{i + 1}.+"], pins[f"C{i + 1}.-"] = ("B+", r), ("B-", r)
    for i, n in enumerate(BB_LED_ROWS):
        pins[f"RL{i + 1}.1"], pins[f"RL{i + 1}.2"] = ("B+", n), f"{n}j"
        pins[f"LED{i + 1}.A"], pins[f"LED{i + 1}.K"] = f"{n}i", ("B-", n + 3)
    return pins


def node_of(e):
    if isinstance(e, tuple):
        return "rail:" + e[0]
    if e.split(".")[0] in ("MOT", "ESP", "IR"):
        return e
    r, c = int(e[:-1]), e[-1]
    return f"strip:{r}:{'top' if c in 'abcde' else 'bottom'}"


def check_netlist():
    """Build the breadboard netlist and compare with EXPECTED_NETS. Returns list of errors."""
    errors = []
    parent = {}

    def find(x):
        parent.setdefault(x, x)
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a, b):
        parent[find(a)] = find(b)

    # each hole/rail hole may hold only one lead or wire end
    used = {}

    def occupy(e, who):
        if isinstance(e, str) and e.split(".")[0] in ("MOT", "ESP", "IR"):
            return
        if isinstance(e, tuple) and not has_rail_hole(e[1]):
            errors.append(f"{who}: no rail hole at row {e[1]}")
        key = e if isinstance(e, tuple) else e
        if key in used:
            errors.append(f"hole {key} used twice: {used[key]} and {who}")
        used[key] = who

    pins = part_pins()
    for pin, e in pins.items():
        occupy(e, pin)
    for a, b, _c, _d in BB_JUMPERS:
        occupy(a, f"jumper {a}-{b}")
        occupy(b, f"jumper {a}-{b}")
        union(node_of(a), node_of(b))
    for a, b in OFFBOARD:
        occupy(b, f"wire {a}")
        union(node_of(a), node_of(b))

    def net_of(pin):
        if pin in pins:
            return find(node_of(pins[pin]))
        return find(node_of(pin))

    roots = {}
    for net, members in EXPECTED_NETS.items():
        rs = {m: net_of(m) for m in members}
        if len(set(rs.values())) != 1:
            errors.append(f"net {net} is split on the breadboard: {rs}")
        roots[net] = next(iter(rs.values()))
    seen = {}
    for net, r in roots.items():
        if r in seen:
            errors.append(f"nets {seen[r]} and {net} are SHORTED on the breadboard")
        seen[r] = net
    listed = {m for ms in EXPECTED_NETS.values() for m in ms}
    for pin in pins:
        if pin not in listed:
            errors.append(f"pin {pin} is not in EXPECTED_NETS")
    # two-lead parts must span at least 3 rows (body length) when lying in a strip
    for name, a, k in BB_DIODES:
        if abs(int(a[:-1]) - int(k[:-1])) < 3:
            errors.append(f"{name} spans fewer than 3 rows")
    return errors


# ---------------- breadboard drawing helpers ----------------

def bb_wire(s, pts, color, dashed=False, arc=0.0, ends=True):
    dash = "10 6" if dashed else None
    if len(pts) == 2 and arc:
        (x1, y1), (x2, y2) = pts
        L = math.hypot(x2 - x1, y2 - y1)
        nx, ny = -(y2 - y1) / L, (x2 - x1) / L
        cx, cy = (x1 + x2) / 2 + nx * arc * L, (y1 + y2) / 2 + ny * arc * L
        d = f"M {fmt(x1)} {fmt(y1)} Q {fmt(cx)} {fmt(cy)} {fmt(x2)} {fmt(y2)}"
    else:
        d = "M " + " L ".join(f"{fmt(float(x))} {fmt(float(y))}" for x, y in pts)
    s.path(d, stroke="#ffffff", width=10, opacity=0.85)
    s.path(d, stroke=shade(color, 0.55) if color != BLK else "#000000", width=6.6, dash=dash)
    s.path(d, stroke=color, width=4.4, dash=dash)
    if ends:
        for (x, y) in (pts[0], pts[-1]):
            s.circle(x, y, 4.8, fill=color, stroke="#111111", width=1.6)


def lead_end(s, x, y):
    s.circle(x, y, 3.3, fill="#5f5f5f", stroke="#ffffff", width=1.1)


def bb_diode(s, name, a, k):
    (x1, y1), (x2, y2) = loc(a), loc(k)
    s.line(x1, y1, x2, y2, stroke="#9a9a9a", width=2.4)
    mx, my = (x1 + x2) / 2, (y1 + y2) / 2
    ang = math.degrees(math.atan2(y2 - y1, x2 - x1))
    s.open(f"translate({fmt(mx)},{fmt(my)}) rotate({fmt(ang)})")
    s.rect(-24, -8, 48, 16, rx=4, fill="#262626", stroke="#000000", width=1)
    s.rect(12, -8, 7, 16, fill="#e4e4e4")
    s.close()
    s.text(mx - 5, my + 3.8, name, size=10.5, anchor="middle", weight="bold", fill="#ffffff")
    lead_end(s, x1, y1)
    lead_end(s, x2, y2)


BAND = {"black": "#111111", "brown": "#6d4c2f", "red": "#d32f2f", "orange": "#fb8c00",
        "yellow": "#fdd835", "gold": "#c9a227"}


def bb_res(s, p1, p2, bands):
    (x1, y1), (x2, y2) = p1, p2
    s.line(x1, y1, x2, y2, stroke="#9a9a9a", width=2.4)
    mx, my = (x1 + x2) / 2, (y1 + y2) / 2
    ang = math.degrees(math.atan2(y2 - y1, x2 - x1))
    s.open(f"translate({fmt(mx)},{fmt(my)}) rotate({fmt(ang)})")
    s.rect(-22, -7.5, 44, 15, rx=6, fill="#dcc495", stroke="#9c8250", width=1)
    for i, c in enumerate(bands[:3]):
        s.rect(-15 + i * 7, -7.5, 3.8, 15, fill=BAND[c])
    s.rect(11, -7.5, 3.8, 15, fill=BAND[bands[3]])
    s.close()
    lead_end(s, x1, y1)
    lead_end(s, x2, y2)


def bb_led(s, a, k, color):
    (ax, ay), (kx, ky) = loc(a), loc(k)
    mx, my = (ax + kx) / 2, (ay + ky) / 2
    s.line(ax, ay, mx, my, stroke="#9a9a9a", width=2.4)
    s.line(mx, my, kx, ky, stroke="#9a9a9a", width=2.4)
    s.circle(mx, my, 15, fill=color, stroke=shade(color, 0.6), width=2)
    s.circle(mx - 5, my - 5, 4.5, fill="#ffffff", opacity=0.55)
    s.text(ax - 9, ay + 4, "+", size=13, anchor="middle", weight="bold", fill=RED)
    lead_end(s, ax, ay)
    lead_end(s, kx, ky)


def bb_cap(s, row, label):
    xp, yp = loc(("B+", row))
    xm, ym = loc(("B-", row))
    cx, cy = xp, (yp + ym) / 2
    r = 16.5
    s.circle(cx, cy, r, fill="#22307a", stroke="#0d1440", width=1.5)
    h = 4.0
    dx = math.sqrt(r * r - h * h)
    s.path(f"M {fmt(cx - dx)} {fmt(cy - h)} A {fmt(r)} {fmt(r)} 0 0 1 {fmt(cx + dx)} {fmt(cy - h)} Z",
           fill="#cfd5ee", stroke=None)
    s.circle(xm, ym, 3.3, fill="#5f5f5f", stroke="#ffffff", width=1.1)
    s.circle(xp, yp, 3.3, fill="#5f5f5f", stroke="#ffffff", width=1.1)
    s.text(cx + 21, ym + 4, "−", size=14, weight="bold", anchor="middle")
    s.text(cx + 21, yp + 5, "+", size=14, weight="bold", anchor="middle", fill=RED)
    s.text(cx, BY + 20.7 * P + 18, label, size=11.5, anchor="middle", weight="bold")


def draw_breadboard(path):
    W, H = 1900, 1200
    s = Svg(W, H, "#f3f4f6", "StepTile - breadboard layout - Hack the Ridge 2026")
    s.text(30, 44, "StepTile — breadboard layout", size=28, weight="bold")
    s.text(30, 70, "830-point board, top view. Every part sits on real holes. "
                   "The ESP32-S3 stays OFF the board.", size=14.5, fill="#555")

    bx0, bx1 = BX - 2.2 * P, BX + 64.2 * P
    by1 = BY + 20.7 * P
    s.rect(bx0, BY, bx1 - bx0, by1 - BY, rx=10, fill="#fbfbf7", stroke="#c3c3ba", width=2)
    s.rect(bx0 + 8, BY + 9.8 * P, bx1 - bx0 - 16, 1.2 * P, rx=3, fill="#e7e7e0")
    for yy, col in ((0.5, RED), (2.9, RAIL_BLUE), (17.7, RAIL_BLUE), (20.1, RED)):
        s.line(rx(2), BY + yy * P, rx(62), BY + yy * P, stroke=col, width=2.6)
    for name, yy in RAILY.items():
        sign = "+" if name.endswith("+") else "−"
        col = RED if sign == "+" else RAIL_BLUE
        for x in (bx0 + 16, bx1 - 16):
            s.text(x, BY + yy * P + 5, sign, size=15, weight="bold", anchor="middle", fill=col)
    # holes
    for r in range(1, 64):
        for c in YC:
            x, y = loc(f"{r}{c}")
            s.rect(x - 3.6, y - 3.6, 7.2, 7.2, rx=1.5, fill="#4a4a4a", opacity=0.75)
        if has_rail_hole(r):
            for rn in RAILY:
                x, y = loc((rn, r))
                s.rect(x - 3.6, y - 3.6, 7.2, 7.2, rx=1.5, fill="#4a4a4a", opacity=0.75)
    for c in YC:
        for x in (BX - 1.25 * P, BX + 63.25 * P):
            s.text(x, BY + YC[c] * P + 4.5, c, size=12, anchor="middle", weight="bold", fill="#555")

    # node names in the centre gap (same role in both halves for rows 3-15)
    gy = BY + 10.4 * P + 4
    for r, txt, col, dy, dx in ((3, "DC−", BLK, 0, 0), (7, "AC1", "#444", 0, 0), (11, "AC2", "#444", 0, 0),
                                (15, "VGEN", RED, 0, 32), (19, "ADC", "#9a7000", -6, 0),
                                (19, "VLED", RED, 8, 0), (23, "GND", BLK, -6, 0)):
        s.text(rx(r) + dx, gy + dy, txt, size=10.5, anchor="middle", weight="bold", fill=col)

    # ---- parts in the terminal strips ----
    for name, a, k in BB_DIODES:
        bb_diode(s, name, a, k)
    for name, val, h1, h2, bands in BB_RES:
        bb_res(s, loc(h1), loc(h2), bands)
    # resistor labels (placed in free holes next to the body)
    x1, _ = loc("15d")
    x2, _ = loc("19d")
    s.rect((x1 + x2) / 2 - 27, BY + 8.9 * P - 8, 54, 15, rx=4, fill="#ffffff", opacity=0.92)
    s.text((x1 + x2) / 2, BY + 8.9 * P + 4, "R1 10k", size=11, anchor="middle", weight="bold")
    x1, _ = loc("19c")
    x2, _ = loc("23c")
    s.rect((x1 + x2) / 2 - 24, BY + 5.9 * P - 8, 48, 15, rx=4, fill="#ffffff", opacity=0.92)
    s.text((x1 + x2) / 2, BY + 5.9 * P + 4, "R2 2k", size=11, anchor="middle", weight="bold")

    # ---- parts on the bottom rails: caps + LED branches ----
    for i, r in enumerate(BB_CAP_ROWS):
        bb_cap(s, r, f"C{i + 1}")
    s.text(rx(BB_CAP_ROWS[0]) - 12, by1 + 36, "caps optional: + leg in VLED rail,", size=11, fill="#333")
    s.text(rx(BB_CAP_ROWS[0]) - 12, by1 + 50, "stripe (−) in GND rail", size=11, fill="#333")
    for i, n in enumerate(BB_LED_ROWS):
        bb_res(s, loc(("B+", n)), loc(f"{n}j"), ("red", "red", "brown", "gold"))
        bb_led(s, f"{n}i", ("B-", n + 3), LED_FILL[i])
        s.text(rx(n), by1 + 18, "220Ω", size=11, anchor="middle", weight="bold")
        s.text(rx(n) + 40, by1 + 18, f"LED{i + 1}", size=11, anchor="middle", weight="bold")
    s.text(rx(BB_LED_ROWS[0]) - 10, by1 + 36, "×N: add as many LED branches as you like",
           size=11, fill="#333")

    # ---- jumpers on the board ----
    for a, b, col, dashed in BB_JUMPERS:
        pa, pb = loc(a), loc(b)
        arc = 0.0
        if a == "19j":
            arc = -0.18
        if isinstance(a, tuple) and isinstance(b, tuple):   # GND rail bridge
            arc = 0.06
        bb_wire(s, [pa, pb], col, dashed, arc=arc)
    gx, _ = loc(("T-", 61))
    s.rect(gx + 10, BY + 10.4 * P - 9, 74, 16, rx=4, fill="#ffffff", opacity=0.95)
    s.text(gx + 14, BY + 10.4 * P + 3, "GND bridge", size=11, weight="bold")

    # ---- motor (off board, left) ----
    mx0, my0 = 50, 437
    s.rect(mx0, my0, 120, 120, rx=10, fill="#b4b8bc", stroke="#6b7075", width=2)
    for (cx, cy) in ((mx0 + 16, my0 + 16), (mx0 + 104, my0 + 16), (mx0 + 16, my0 + 104), (mx0 + 104, my0 + 104)):
        s.circle(cx, cy, 5, fill="#7d8287")
    s.circle(mx0 + 60, my0 + 60, 30, fill="#8e9398", stroke="#6b7075", width=1.5)
    s.circle(mx0 + 60, my0 + 60, 8, fill="#e0e0e0", stroke="#777", width=1)
    s.text(mx0 + 60, my0 + 140, "NEMA17 17HS3401", size=13, anchor="middle", weight="bold")
    s.text(mx0 + 60, my0 + 156, "(used as generator)", size=12, anchor="middle", fill="#555")
    s.para(28, my0 + 182, "Wire colours vary by vendor. Find the pairs: short two wires and turn the shaft; "
                          "pair = it gets hard to turn. Either wire of a pair can go in either of its "
                          "two holes.", 160, size=11.5, lh=15, fill="#333")
    lanes = [  # name, exit y, vertical lane x, horizontal lane y, hole, colour
        ("A2", 462, 196, BY - 46, "11a", GRN),
        ("A1", 482, 212, BY - 26, "7a", GRN),
        ("B1", 512, 212, by1 + 30, "7j", BLU),
        ("B2", 532, 196, by1 + 50, "11j", BLU),
    ]
    for name, ey, lx, ly, hole, col in lanes:
        hx, hy = loc(hole)
        bb_wire(s, [(170, ey), (lx, ey), (lx, ly), (hx, ly), (hx, hy)], col)
        s.text(173, ey - 5, name, size=10.5, weight="bold", fill=col)
    s.text(BX, BY - 62, "BRIDGE A · D1–D4 · top half, rows 3–15", size=12.5, weight="bold", fill=GRN)
    s.text(BX, by1 + 78, "BRIDGE B · D5–D8 · bottom half, rows 3–15", size=12.5, weight="bold", fill=BLU)

    # ---- ESP32-S3 (off board, top) ----
    ex0, ey0, ex1, ey1 = 620, 96, 1062, 215
    s.rect(ex0, ey0, ex1 - ex0, ey1 - ey0, rx=8, fill="#1f2d3d", stroke="#0e1620", width=2)
    s.rect(948, 106, 104, 70, rx=3, fill="#c9ccd1", stroke="#8a8f96", width=1.2)
    s.text(1000, 138, "ESP32-S3", size=11, anchor="middle", weight="bold", fill="#333")
    s.text(1000, 152, "WROOM", size=11, anchor="middle", weight="bold", fill="#333")
    s.text(634, 116, "ESP32-S3 dev board", size=14, weight="bold", fill="#fff")
    s.text(634, 132, "Freenove ESP32-S3-WROOM · sits OFF the breadboard", size=11.5, fill="#dfe7ef")
    s.text(634, 147, "powered ONLY by USB-C (COM / UART) from the laptop", size=11.5, fill="#dfe7ef")
    s.text(634, 166, "pin order NOT to scale: use the silkscreen", size=11, fill="#ffd54f")
    s.text(634, 180, "labels 3V3 / GND / 1 / 2", size=11, fill="#ffd54f")
    for x in range(640, 1060, 20):
        s.rect(x - 3, ey1 - 10, 6, 6, fill="#7c7c7c")
    pins = {"GPIO1": 660, "GND": 940, "3V3": 1000, "GPIO2": 1040}
    for name, x in pins.items():
        s.rect(x - 7, ey1 - 12, 14, 12, fill="#d4a72c", stroke="#7a5d0c", width=1)
        s.text(x, ey1 - 17, name, size=10.5, anchor="middle", weight="bold", fill="#fff")
    s.rect(ex0 - 14, 146, 16, 26, rx=4, fill="#9e9e9e", stroke="#555")
    s.line(ex0 - 14, 159, 568, 159, stroke="#555", width=4)
    s.text(560, 148, "USB-C cable → laptop", size=12, anchor="end", weight="bold")
    s.text(560, 164, "(COM / UART port)", size=12, anchor="end")
    s.text(560, 180, "= the ESP's ONLY power", size=12, anchor="end", fill=RED, weight="bold")

    # ESP wires
    hx, hy = loc("19a")
    bb_wire(s, [(pins["GPIO1"], ey1), (hx, hy)], YEL)
    s.text(668, 262, "ADC → GPIO1", size=11, weight="bold", fill="#8a6500")
    gx, gy = loc(("T-", 33))
    bb_wire(s, [(pins["GND"], ey1), (gx, gy)], BLK)
    s.text(pins["GND"] - 8, 262, "GND", size=11, weight="bold", anchor="end")
    vx, vy = loc(("T+", 36))
    bb_wire(s, [(pins["3V3"], ey1), (vx, vy)], ORG, dashed=True)
    s.text(pins["3V3"] + 8, 282, "3V3 (only for IR)", size=11, weight="bold", fill=ORG)

    # ---- optional IR sensor (off board, top right) ----
    s.rect(1100, 80, 344, 140, rx=8, fill="#fafafa", stroke="#777", width=1.6, dash="8 6")
    s.text(1112, 98, "OPTIONAL fallback (only if the generator fails)", size=12, weight="bold")
    s.rect(1240, 106, 190, 82, rx=5, fill="#1d5fa8", stroke="#0f3a6a", width=1.5)
    s.circle(1262, 126, 8, fill="#f2f2f2", stroke="#999")
    s.circle(1262, 152, 8, fill="#222", stroke="#555")
    s.text(1352, 134, "HW-201", size=13, anchor="middle", weight="bold", fill="#fff")
    s.text(1352, 150, "IR obstacle sensor", size=11, anchor="middle", fill="#fff")
    irp = {"OUT": 1260, "GND": 1300, "VCC": 1340}
    for name, x in irp.items():
        s.rect(x - 4, 188, 8, 12, fill="#d4a72c")
        s.text(x, 182, name, size=9.5, anchor="middle", weight="bold", fill="#fff")
    for i, ln in enumerate(("HW-201 OUT is", "active LOW", "(LOW = foot seen).", "Pin order may",
                            "differ: read the", "module's labels.")):
        s.text(1112, 124 + i * 14, ln, size=10.5, fill="#555", weight="bold" if i < 2 else "normal")
    bb_wire(s, [(irp["OUT"], 200), (irp["OUT"], 250), (pins["GPIO2"], 250), (pins["GPIO2"], ey1)], PUR, dashed=True)
    x, y = loc(("T-", 51))
    bb_wire(s, [(irp["GND"], 200), (x, y)], BLK, dashed=True)
    x, y = loc(("T+", 53))
    bb_wire(s, [(irp["VCC"], 200), (x, y)], ORG, dashed=True)

    # ---- row numbers on top (halo keeps them readable where a wire passes) ----
    hidden = {n + d for n in BB_LED_ROWS for d in (0, 1, 2)}   # under LED branch parts
    for r in range(1, 64):
        w = "bold" if r % 5 == 0 else "normal"
        s.text(rx(r), BY + 3.95 * P, str(r), size=9, anchor="middle", fill="#555", weight=w, halo="#fbfbf7")
        if r not in hidden:
            s.text(rx(r), BY + 17.05 * P, str(r), size=9, anchor="middle", fill="#555", weight=w,
                   halo="#fbfbf7")

    # ---- rail labels (right of the board) ----
    lx = bx1 + 10
    s.text(lx, BY + RAILY["T+"] * P + 5, "+  3V3 — never connect to the motor side", size=13, weight="bold", fill=RED)
    s.text(lx, BY + RAILY["T-"] * P + 5, "−  GND", size=13, weight="bold")
    s.text(lx, BY + RAILY["B-"] * P + 5, "−  GND (cap −, LED short legs)", size=13, weight="bold")
    s.text(lx, BY + RAILY["B+"] * P + 5, "+  VLED (after D9): caps & LEDs", size=13, weight="bold", fill=RED)
    s.text(lx, BY + 8.0 * P, "Hole names = row number", size=12, fill="#444")
    s.text(lx, BY + 8.0 * P + 16, "+ letter, e.g. 15c.", size=12, fill="#444")
    s.text(lx, BY + 8.0 * P + 38, "a–e and f–j are separate;", size=12, fill="#444")
    s.text(lx, BY + 8.0 * P + 54, "only the red VGEN jumper", size=12, fill="#444")
    s.text(lx, BY + 8.0 * P + 70, "(15e ↔ 15f) crosses the gap.", size=12, fill="#444")

    # ---- legend ----
    ly = 818
    s.rect(28, ly, 586, 364, rx=8, fill="#ffffff", stroke="#d0d0d0")
    s.text(44, ly + 28, "Legend", size=16, weight="bold")
    items = [(RED, False, "red: VGEN / VLED (motor side +)"), (BLK, False, "black: GND"),
             (YEL, False, "yellow: ADC signal → ESP GPIO1"), (GRN, False, "green: motor coil A (A1, A2)"),
             (BLU, False, "blue: motor coil B (B1, B2)"),
             (ORG, True, "orange: ESP 3V3 (optional IR sensor only)"),
             (PUR, True, "purple: IR OUT → ESP GPIO2 (optional)")]
    for i, (col, dashed, txt) in enumerate(items):
        y = ly + 54 + i * 22
        bb_wire(s, [(48, y), (98, y)], col, dashed, ends=False)
        s.text(112, y + 4.5, txt, size=12.5)
    s.text(334, ly + 58, "dashed = optional", size=12, fill="#555")
    y0 = ly + 54 + 7 * 22 + 10
    # diode sample
    s.line(44, y0, 104, y0, stroke="#9a9a9a", width=2.4)
    s.rect(50, y0 - 8, 48, 16, rx=4, fill="#262626")
    s.rect(86, y0 - 8, 7, 16, fill="#e4e4e4")
    s.rich(112, y0 + 4.5, [("diode: band = cathode. ", {"weight": "bold"}),
                           ("ALL 9 diodes: band toward the HIGHER row number →", {"weight": "bold", "fill": RED})],
           size=12.5)
    # LED sample
    y1 = y0 + 30
    s.circle(74, y1, 11, fill="#fdd835", stroke=shade("#fdd835", 0.6), width=2)
    s.text(56, y1 + 4, "+", size=13, weight="bold", fill=RED, anchor="middle")
    s.text(112, y1 + 4.5, "LED: long leg (+) into the row, short leg / flat side into the − rail", size=12.5)
    # cap sample
    y2 = y1 + 30
    s.circle(74, y2, 12, fill="#22307a")
    s.path(f"M {fmt(74 - 11.3)} {fmt(y2 - 4.0)} A 12 12 0 0 1 {fmt(74 + 11.3)} {fmt(y2 - 4.0)} Z", fill="#cfd5ee", stroke=None)
    s.text(112, y2 + 4.5, "electrolytic cap: stripe = − leg → GND rail, other leg → VLED rail", size=12.5)
    # resistor sample
    y3 = y2 + 30
    s.line(44, y3, 104, y3, stroke="#9a9a9a", width=2.4)
    s.rect(52, y3 - 7.5, 44, 15, rx=6, fill="#dcc495")
    s.text(112, y3 + 4.5, "resistor (either way round): 10k brn-blk-org, 2k red-blk-red, 220 red-red-brn",
           size=12.5)
    s.text(44, y3 + 32, "Rail order varies between boards: follow the red (+) / blue (−) lines.", size=12, fill="#444")
    s.text(44, y3 + 48, "A break in a rail line mid-board = split rail: jumper across the break.", size=12, fill="#444")

    # ---- placement table ----
    tx, ty = 636, ly
    s.rect(tx, ty, 1236, 364, rx=8, fill="#ffffff", stroke="#d0d0d0")
    s.text(tx + 16, ty + 28, "Where everything goes (hole = row + letter)", size=16, weight="bold")
    B = {"weight": "bold"}
    M = {"family": MONO}
    col1 = [
        ("BRIDGE A · top half", GRN),
        [("D1 ", B), ("anode 7c → band 15c", M)],
        [("D2 ", B), ("anode 11b → band 15b", M)],
        [("D3 ", B), ("anode 3d → band 7d", M)],
        [("D4 ", B), ("anode 3e → band 11e", M)],
        [("black ", B), ("3a → top − rail", M)],
        [("coil A pair ", {"weight": "bold", "fill": GRN}), ("7a + 11a", M), " (either way)"],
        ("BRIDGE B · bottom half", BLU),
        [("D5 ", B), ("anode 7h → band 15h", M)],
        [("D6 ", B), ("anode 11i → band 15i", M)],
        [("D7 ", B), ("anode 3g → band 7g", M)],
        [("D8 ", B), ("anode 3f → band 11f", M)],
        [("black ", B), ("3j → bottom − rail", M)],
        [("coil B pair ", {"weight": "bold", "fill": BLU}), ("7j + 11j", M), " (either way)"],
    ]
    col2 = [
        ("VGEN · DIVIDER · D9", RED),
        [("red ", {"weight": "bold", "fill": RED}), ("15e ↔ 15f", M), " (VGEN, joins both DC+)"],
        [("R1 10k ", B), ("15d – 19d", M)],
        [("R2 2k ", B), ("19c – 23c", M)],
        [("black ", B), ("23a → top − rail", M)],
        [("yellow ", {"weight": "bold", "fill": "#9a7000"}), ("19a → ESP GPIO1", M)],
        [("D9 ", B), ("anode 15g → band 19g", M)],
        [("red ", {"weight": "bold", "fill": RED}), ("19j → bottom + rail (VLED)", M)],
        [("black ", B), ("top − ↔ bottom − at row 61", M)],
        ("ESP + OPTIONAL IR", "#444"),
        [("ESP GND ", B), ("→ top − rail (row 33)", M)],
        [("ESP 3V3 ", {"weight": "bold", "fill": ORG}), ("→ top + rail (row 36)", M), " opt."],
        [("IR ", B), ("GND→top − (51), VCC→top + (53)", M)],
        [("IR OUT ", {"weight": "bold", "fill": PUR}), ("→ ESP GPIO2", M)],
    ]
    caps = ", ".join(str(r) for r in BB_CAP_ROWS)
    col3 = [
        ("CAPS + LEDs · bottom rails", RED),
        [("C1–C3 ", B), "optional, at rows " + caps + ":"],
        ["  + leg → VLED rail, stripe → GND rail"],
        ["  0 – a few hundred µF, ≥ 25 V. Works with none."],
        ["  Discharge through a 220 Ω before swapping."],
        [("LED branch ", B), "at row N = " + ", ".join(str(n) for n in BB_LED_ROWS) + ":"],
        [("  220 Ω ", B), ("bottom + rail → Nj", M)],
        [("  LED ", B), "long leg ", ("Ni", M), ", short leg →"],
        ["  bottom − rail at row N+3"],
        [("  e.g. ", B), ("220Ω +rail→33j, LED 33i→−rail 36", M)],
        ("EMPTY ON PURPOSE", "#444"),
        ["Top + rail (3V3): ONLY ESP 3V3 + IR VCC."],
        ["Nothing from the motor side ever goes there."],
    ]
    for ci, col in enumerate((col1, col2, col3)):
        x = tx + 18 + ci * 408
        y = ty + 58
        for item in col:
            if isinstance(item, tuple):
                s.text(x, y, item[0], size=12.5, weight="bold", fill=item[1])
            else:
                s.rich(x, y, item, size=12.5)
            y += 21

    s.save(path)


# ===========================================================================

def main():
    errors = check_netlist()
    if errors:
        print("BREADBOARD NETLIST CHECK FAILED:")
        for e in errors:
            print("  -", e)
    else:
        print("breadboard netlist check: OK (every schematic connection exists on the board, no shorts)")
    sch = os.path.join(HERE, "steptile_schematic.svg")
    bb = os.path.join(HERE, "breadboard_layout.svg")
    draw_schematic(sch)
    draw_breadboard(bb)
    print("wrote", sch)
    print("wrote", bb)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
