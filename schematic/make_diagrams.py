#!/usr/bin/env python3
"""
make_diagrams.py - Nihon no Tairu (Hack the Ridge 2026) circuit diagrams, two tiles.

Two footstep tiles (A and B), each with its own NEMA17 used as a generator,
both read by ONE ESP32-S3: tile A -> GPIO1, tile B -> GPIO2 (each via a /6
divider). The ESP sits on its own small breadboard; a Waveshare 6" HD
e-Paper HAT (IT8951, SPI, powered from the ESP's 5V) plugs into the strips
next to its pins. Writes, next to this file:
    steptile_schematic.svg / .png   circuit schematic (Devpost-friendly, light background)
    breadboard_layout.svg / .png    top-down breadboard wiring layout (830-point board)

Python 3, standard library only:
    python3 schematic/make_diagrams.py

The PNGs are 2x screenshots of the SVGs taken with headless Google Chrome /
Chromium (same renderer as the browser). If no Chrome is found, or it can't
start (e.g. inside a sandbox), the SVGs are still written and the script says
the PNGs were skipped.

The breadboard placement lives in the BB_* tables below. When you run the
script it also builds a netlist from those tables (strips, rails, jumpers) and
checks it against the intended circuit (EXPECTED_NETS), and checks that no
part body lies over a hole that is in use. If you move a part and break a
connection, the script tells you which one.
"""

import math
import os
import shutil
import subprocess
import sys
import tempfile
import textwrap
from pathlib import Path
from xml.sax.saxutils import escape

HERE = os.path.dirname(os.path.abspath(__file__))

FONT = "Helvetica Neue, Helvetica, Arial, sans-serif"
MONO = "Menlo, Consolas, 'DejaVu Sans Mono', monospace"

# Colours ------------------------------------------------------------------
INK = "#1b1b1b"
RED = "#d32f2f"          # VGEN / VLED
BLK = "#212121"          # GND
YEL = "#fbc02d"          # ADC_A signal -> GPIO1 (breadboard wire)
ADC_SCH = "#a87900"      # ADC_A net on the schematic (darker, readable on white)
ADCB = "#00838f"         # ADC_B net / labels (dark cyan)
CYN = "#00acc1"          # ADC_B breadboard wire -> GPIO2
VG = "#ef6c00"           # breadboard VGEN / VLED jumpers (orange: never a motor-wire colour)
GNDW = "#546e7a"         # breadboard GND jumpers (dark grey)
# the motor's own 4 wires, in the order they leave the motor: coil 1 = green+black, coil 2 = blue+red
MOTOR_WIRES = [("green", "#2e7d32"), ("black", "#212121"), ("blue", "#1565c0"), ("red", "#d32f2f")]
BLU = "#1565c0"          # tile A / motor A wires
PUR = "#7b1fa2"          # tile B / motor B wires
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



# The two tiles are identical channels; only names, colours and nets differ.
TILES = [
    dict(t="A", col=BLU, tint="#eef4fc", coils=("A1", "A2"),
         bridges=(("1", ("D1", "D2", "D3", "D4")), ("2", ("D5", "D6", "D7", "D8"))),
         iso="D9", r=("R1", "R2"), adc_col=ADC_SCH, gpio="GPIO1",
         leds=("LED_A1", "LED_A2"), cap="CA"),
    dict(t="B", col=PUR, tint="#f6effa", coils=("B1", "B2"),
         bridges=(("3", ("D11", "D12", "D13", "D14")), ("4", ("D15", "D16", "D17", "D18"))),
         iso="D19", r=("R3", "R4"), adc_col=ADCB, gpio="GPIO2",
         leds=("LED_B1", "LED_B2"), cap="CB"),
]
SCH_PIN_X = 1300          # where both ADC wires meet the ESP pin stubs


def s_channel(s, YT, c):
    """One tile: motor (2 coils) -> 2 bridges -> VGEN -> divider -> ADC; VGEN -> D -> VLED -> LEDs."""
    t, col = c["t"], c["col"]
    YAC, YB = YT + 140, YT + 280
    s.rect(30, YT - 92, 1210, 436, rx=10, fill=c["tint"], stroke=col, width=1.4, opacity=None)
    s.rich(52, YT - 58, [(f"TILE {t}", {"weight": "bold", "fill": col, "size": 20}),
                         (f"    motor {t} → 2 bridges → VGEN_{t} → ÷6 divider → ADC_{t} → ESP {c['gpio']}"
                          f"     ·     VGEN_{t} → {c['iso']} → VLED_{t} → {c['leds'][0]} + {c['leds'][1]}",
                          {"fill": "#333"})], size=14.5)

    # ---------------- two bridge rectifiers (one per coil) ----------------
    for (n, ds), coil, (xl, xr) in zip(c["bridges"], c["coils"], ((140, 320), (420, 600))):
        for x in (xl, xr):
            s_wire(s, [(x, YT), (x, YT + 30)], RED)
            s_wire(s, [(x, YT + 110), (x, YT + 170)])
            s_wire(s, [(x, YT + 250), (x, YB)])
        # top diodes: AC -> VGEN (cathode/bar at the top); bottom diodes: GND -> AC
        s_diode(s, xl, YT + 110, xl, YT + 30)
        s_diode(s, xr, YT + 110, xr, YT + 30)
        s_diode(s, xl, YT + 250, xl, YT + 170)
        s_diode(s, xr, YT + 250, xr, YT + 170)
        d1, d2, d3, d4 = ds
        s.text(xl - 18, YT + 75, d1, size=15, anchor="end", weight="bold")
        s.text(xr + 18, YT + 75, d2, size=15, weight="bold")
        s.text(xl - 18, YT + 215, d3, size=15, anchor="end", weight="bold")
        s.text(xr + 18, YT + 215, d4, size=15, weight="bold")
        # the motor coil sits between the two AC nodes
        s_wire(s, [(xl, YAC), (xl + 40, YAC)], col, 2.8)
        s_coil(s, xl + 40, YAC, xr - 40, col)
        s_wire(s, [(xr - 40, YAC), (xr, YAC)], col, 2.8)
        s_dot(s, xl, YAC)
        s_dot(s, xr, YAC)
        wires = "green / black" if coil.endswith("1") else "blue / red"
        s.text((xl + xr) / 2, YAC - 24, f"coil {coil}: {wires}", size=14, anchor="middle", weight="bold", fill=col)
        s.text((xl + xr) / 2, YAC + 24, f"motor {t}", size=12.5, anchor="middle", style="italic", fill=col)
        s.text((xl + xr) / 2, YT - 22, f"Bridge {n}: {d1}–{d4}", size=14, anchor="middle", weight="bold")

    # VGEN bus (both DC+ outputs) and GND bus (both DC- outputs)
    s_wire(s, [(140, YT), (760, YT)], RED, 3)
    for x in (320, 420, 600, 700):
        s_dot(s, x, YT, RED)
    s_wire(s, [(140, YB), (600, YB)], INK, 2.6)
    for x in (320, 370, 420):
        s_dot(s, x, YB)
    s_gnd(s, 370, YB)
    s.text(375, YB + 56, "GND", size=13, anchor="middle", weight="bold")
    s_tag(s, 652, YT - 22, f"VGEN_{t}", RED)

    # ---------------- divider ----------------
    X = 700
    rt, rb = c["r"]
    s_wire(s, [(X, YT), (X, YT + 30)], RED)
    s_res(s, X, YT + 30, X, YT + 110)
    s_wire(s, [(X, YT + 110), (X, YT + 170)], c["adc_col"])
    s_dot(s, X, YAC, c["adc_col"])
    s_res(s, X, YT + 170, X, YT + 250)
    s_wire(s, [(X, YT + 250), (X, YB)])
    s_gnd(s, X, YB)
    s.text(X + 20, YT + 66, rt, size=15, weight="bold")
    s.text(X + 20, YT + 85, "10 kΩ", size=14)
    s.text(X + 20, YT + 206, rb, size=15, weight="bold")
    s.text(X + 20, YT + 225, "2 kΩ", size=14)
    # ADC tap -> ESP GPIO
    s_wire(s, [(X, YAC), (790, YAC), (790, YB + 40), (SCH_PIN_X, YB + 40)], c["adc_col"], 2.6)
    s_tag(s, 748, YAC - 19, f"ADC_{t}", c["adc_col"], 13)
    s_tag(s, 960, YB + 40, f"ADC_{t} → {c['gpio']}", c["adc_col"], 13)

    # ---------------- isolation diode ----------------
    s_diode(s, 760, YT, 860, YT)
    s.text(810, YT - 28, f"{c['iso']}  1N4001", size=15, anchor="middle", weight="bold")
    s.text(810, YT + 34, "isolation diode", size=12.5, anchor="middle", fill="#444")
    s_wire(s, [(860, YT), (1190, YT)], RED, 3)
    s_tag(s, 922, YT - 22, f"VLED_{t}", RED)

    # ---------------- capacitor (fitted, 100 µF) ----------------
    x = 940
    s_dot(s, x, YT, RED)
    s_wire(s, [(x, YT), (x, YT + 44)], RED)
    s_cap(s, x, YT + 44, x, YT + 100)
    s_wire(s, [(x, YT + 100), (x, YT + 116)])
    s_gnd(s, x, YT + 116)
    s.text(x - 15, YT + 63, "+", size=16, anchor="middle", weight="bold")
    s.text(x + 18, YT + 72, c["cap"], size=14, weight="bold")
    s.text(x + 18, YT + 89, "100 µF", size=13)
    s.text(x, YT + 182, "≥ 25 V,", size=12, anchor="middle")
    s.text(x, YT + 198, "stripe (−) to GND", size=12, anchor="middle")

    # ---------------- 2 LED branches ----------------
    for i, x in enumerate((1080, 1190)):
        s_dot(s, x, YT, RED)
        s_wire(s, [(x, YT), (x, YT + 24)], RED)
        s_res(s, x, YT + 24, x, YT + 104)
        s_wire(s, [(x, YT + 104), (x, YT + 122)])
        s_diode(s, x, YT + 122, x, YT + 192, fill=("#e53935", "#fdd835")[i], led=True)
        s_wire(s, [(x, YT + 192), (x, YT + 206)])
        s_gnd(s, x, YT + 206)
        s.text(x - 16, YT + 69, "220 Ω", size=13, anchor="end")
        s.text(x - 18, YT + 162, c["leds"][i], size=13, anchor="end", weight="bold")
    return YB + 40          # y of this tile's ADC wire at the ESP


def draw_schematic(path):
    W, H = 2000, 1400
    s = Svg(W, H, "#fcfcf9", "Nihon no Tairu - circuit schematic (2 tiles + e-paper) - Hack the Ridge 2026")
    s.rect(14, 14, W - 28, H - 28, stroke="#cfcfc6", width=1.5, rx=8)

    s.text(40, 60, "Nihon no Tairu: circuit schematic (2 tiles)", size=30, weight="bold")
    s.text(40, 88, "Each footstep turns that tile's NEMA17 stepper (used as a generator) → its LEDs flash, "
                   "and ONE ESP32-S3 counts every step on each tile from the voltage spike.", size=15, fill="#555")
    s.rich(40, 120, [("Each motor: NEMA17 17HS3401", {"weight": "bold"}),
                     " (bipolar, 4 wires = 2 separate coils). Each coil gets its own bridge rectifier. "
                     "Tile A and tile B are identical channels; they share only GND. "
                     "A 6\" e-paper HAT hangs off the ESP."], size=14)

    y_adc = [s_channel(s, 236, TILES[0]), s_channel(s, 676, TILES[1])]

    # ---------------- ESP32-S3 ----------------
    ex0, ey0, ex1, ey1 = 1330, y_adc[0] - 36, 1650, y_adc[1] + 34
    s.rect(ex0, ey0, ex1 - ex0, ey1 - ey0, rx=8, fill="#eef3fb", stroke="#33475b", width=2.2)
    ym = (y_adc[0] + y_adc[1]) / 2
    s.text(1460, ym - 90, "ESP32-S3", size=22, anchor="middle", weight="bold")
    s.text(1460, ym - 69, "Freenove ESP32-S3-WROOM", size=13, anchor="middle", fill="#444")
    for y, name, sub, col in ((y_adc[0], "GPIO1 (ADC1)", "← tile A (ADC_A)", ADC_SCH), (ym, "GND", None, INK),
                              (y_adc[1], "GPIO2 (ADC1)", "← tile B (ADC_B)", ADCB)):
        s.line(SCH_PIN_X, y, ex0, y, width=2.4)
        s.text(ex0 + 10, y + 5, name, size=14, weight="bold")
        if sub:
            s.text(ex0 + 10, y + 23, sub, size=12.5, weight="bold", fill=col)
    s.text(ex0 + 14, ym + 52, "GPIO1 + GPIO2 are both ADC1:", size=12.5)
    s.text(ex0 + 14, ym + 69, "they keep working with WiFi on.", size=12.5)

    # ---------------- Waveshare 6" HD e-Paper HAT (IT8951), from the ESP's 5V ----------------
    px0, px1 = 1790, 1964
    pys = [ey0 + 110 + 34 * i for i in range(len(HAT_WIRES))]
    s.rect(px0, ey0 + 30, px1 - px0, pys[-1] - ey0 + 44, rx=8, fill="#e8f0fa", stroke="#33475b", width=2.2)
    s.text((px0 + px1) / 2, ey0 + 54, "Waveshare 6\" HD", size=14, anchor="middle", weight="bold")
    s.text((px0 + px1) / 2, ey0 + 71, "e-Paper HAT", size=14, anchor="middle", weight="bold")
    s.text((px0 + px1) / 2, ey0 + 88, "IT8951 · 1448×1072", size=12, anchor="middle", fill="#444")
    for y, (hat, cname, col, esp) in zip(pys, HAT_WIRES):
        s.line(ex1, y, ex1 + 24, y, width=2.4)
        s.text(ex1 - 10, y + 5, esp, size=13, weight="bold", anchor="end")
        s_wire(s, [(ex1 + 24, y), (px0 - 24, y)], INK, 2.4)
        s.text((ex1 + px0) / 2, y - 6, cname, size=11, anchor="middle", style="italic", fill="#555")
        s.line(px0 - 24, y, px0, y, width=2.4)
        s.text(px0 + 10, y + 5, hat + (" (BUSY)" if hat == "HRDY" else ""), size=13, weight="bold")
    yb = pys[-1] + 34
    for i, ln in enumerate(("5 V supply · SPI: set the", "HAT's interface switch", "to SPI · no DC pin")):
        s.text(px0 + 10, yb - 4 + i * 15, ln, size=11.5)
    s.text(ex1 + 4, pys[0] - 26, "HAT's 8-pin cable", size=11.5, weight="bold", fill="#444")
    # USB
    yu = ey1 - 40
    s.rect(ex1 - 8, yu - 15, 16, 30, rx=4, fill="#8d8d8d", stroke="#555")
    s.line(ex1 + 8, yu, ex1 + 40, yu, stroke="#555", width=3)
    for i, (txt, w) in enumerate((("USB-C port labelled COM / UART", "bold"), ("→ laptop: the ESP's ONLY power", "bold"),
                                  ("(+ serial). Nothing else powers it.", "normal"))):
        s.text(ex1 + 48, yu - 13 + i * 17, txt, size=12.5, weight=w)
    # shared GND
    s_wire(s, [(SCH_PIN_X, ym), (1272, ym)])
    s_gnd(s, 1272, ym)
    s.text(1272, ym + 60, "shared", size=12.5, anchor="middle", weight="bold")
    s.text(1272, ym + 76, "GND", size=12.5, anchor="middle", weight="bold")

    # ---------------- callouts (right, beside tile A) ----------------
    s.rect(1270, 148, 494, 112, rx=6, fill="#fdecea", stroke=RED, width=1.6)
    s.rich(1286, 174, [("÷6 divider per tile ", {"weight": "bold"}),
                       "(R1/R2 and R3/R4, 10 kΩ over 2 kΩ):"], size=14)
    s.text(1286, 194, "a 12 V spike → 2 V at the pin (safe up to ~18 V).", size=14)
    s.text(1286, 222, "Never connect a motor directly", size=14, weight="bold", fill=RED)
    s.text(1286, 241, "to the ESP!", size=14, weight="bold", fill=RED)
    s.rect(1270, 278, 494, 196, rx=6, fill="#ffffff", stroke="#8a8a8a", width=1.4)
    s.text(1286, 304, "Two tiles, one ESP", size=15, weight="bold")
    for i, ln in enumerate((
            ("Tile A and tile B are two separate copies of the", "normal", INK),
            ("same circuit. They share ONLY GND.", "bold", INK),
            ("Never join VGEN_A ↔ VGEN_B or VLED_A ↔ VLED_B:", "bold", RED),
            ("a step on one tile would light / count the other.", "normal", INK),
            ("Tile A → GPIO1, tile B → GPIO2. The firmware", "normal", INK),
            ("multiplies each reading by 6 to get that tile's", "normal", INK),
            ("VGEN and counts a step on each spike.", "normal", INK))):
        s.text(1286, 330 + i * 20, ln[0], size=13.5, weight=ln[1], fill=ln[2])

    # ---------------- notes ----------------
    ny = 1050
    s.rect(36, ny, 1560, 322, rx=8, fill="#ffffff", stroke="#d6d6cf")
    s.text(56, ny + 30, "Notes", size=17, weight="bold")
    notes = [
        "Each motor's 4 wires arrive green, black, blue, red: green + black = coil 1 (A1 / B1), "
        "blue + red = coil 2 (A2 / B2). The motor's red and black are COIL wires, NOT power / ground. "
        "Twist green + black together: the shaft gets hard to turn. Either wire of a pair can go to either side of its bridge.",
        "÷6 divider per tile: R1/R3 10 kΩ over R2/R4 2 kΩ, so a 12 V spike → 2 V at GPIO1 / GPIO2. "
        "Never connect a motor directly to the ESP (its pins take max 3.3 V).",
        "D9 / D19 (isolation diodes): each tile's 100 µF cap (CA / CB, ≥ 25 V) and LEDs sit after its own "
        "isolation diode, so they can't smooth that tile's ADC node. The ESP sees one sharp spike per step, "
        "and the divider drains it.",
        "Shared ground: ESP32-S3 GND = circuit GND of both tiles. Every ground symbol is the same node. "
        "Nothing else is shared between the tiles.",
        "The ESP32-S3 is powered ONLY by USB-C (the port labelled COM / UART) from the laptop. "
        "Its 5V pin feeds ONLY the e-paper HAT, and its 3V3 pin is NOT connected (the tile + rails are VLED_A / VLED_B).",
        "D1–D9 and D11–D19: 1N4001 or 1N4007 (band = cathode). GPIO1 and GPIO2 are on ADC1, which "
        "keeps working with WiFi on (avoid GPIO11–20 = ADC2).",
        "Red/yellow LEDs light at ~2 V, white/blue need ~3 V, so red/yellow light more easily from "
        "a weak step.",
        "Test before connecting the ESP: flick each motor by hand. Only that tile's LEDs should blink, "
        "and its ADC node must stay below 3 V on a multimeter. Discharge a cap through a 220 Ω before pulling it.",
        "E-paper: Waveshare 6\" HD HAT (IT8951), its 8-pin SPI cable into the ESP board strips, never the tile board. "
        "5V→5V, GND→GND, MISO→13, MOSI→11, SCK→12, CS→10, RST→9, HRDY→8. HAT switch on SPI. Read the HAT's labels.",
    ]
    for col, ks in enumerate((range(0, 5), range(5, 9))):
        y = ny + 58
        for k in ks:
            x = 58 + col * 772
            s.text(x, y, f"{k + 1}.", size=13.5, weight="bold")
            y = s.para(x + 22, y, notes[k], 730, size=13.5, lh=19) + 8

    # ---------------- title block ----------------
    tx, ty = 1628, 1240
    s.rect(tx, ty, 336, 132, rx=6, fill="#ffffff", stroke="#33475b", width=1.8)
    s.text(tx + 14, ty + 28, "Nihon no Tairu — Hack the Ridge 2026", size=17, weight="bold")
    s.line(tx, ty + 40, tx + 336, ty + 40, stroke="#33475b", width=1)
    s.text(tx + 14, ty + 60, "2 footstep tiles, 1 ESP32-S3, e-paper HAT", size=13)
    s.text(tx + 14, ty + 79, "Rev D · 2026-12-05 · sheet 1 of 1", size=13)
    s.text(tx + 14, ty + 98, "Build guide: WIRING.md + breadboard_layout.svg", size=12, fill="#444")
    s.text(tx + 14, ty + 117, "Generated by schematic/make_diagrams.py", size=12, fill="#777")

    s.save(path)
    return W, H


# ===========================================================================
# BREADBOARD
# ===========================================================================
#
# Drawn horizontally: rows 1..63 run left -> right, columns a..e (top half)
# and f..j (bottom half). a-e of one row are connected; f-j of one row are
# connected; nothing connects across the centre gap.
#
# Tile A uses rows 3-23, tile B the same pattern shifted 24 rows (27-47), with
# its divider and isolation diode swapped between the halves so that VLED_B
# reaches the TOP + rail. LEDs sit at rows 51-60.
#
# Rails (both pairs: blue - rail on the inside, red + rail on the outside):
#   T+  top outer    = VLED_B    (tile B: cap CB +, LED_B1/B2 resistors)
#   T-  top inner    = GND
#   B-  bottom inner = GND
#   B+  bottom outer = VLED_A    (tile A: cap CA +, LED_A1/A2 resistors)

P = 20                      # 0.1 inch pitch in px
BX, BY = 300, 490           # x of row 1, y of board top (room above for the ESP board + HAT)
YC = {"a": 4.9, "b": 5.9, "c": 6.9, "d": 7.9, "e": 8.9,
      "f": 11.9, "g": 12.9, "h": 13.9, "i": 14.9, "j": 15.9}
RAILY = {"T+": 1.2, "T-": 2.2, "B-": 18.4, "B+": 19.4}
RAIL_NAME = {"T+": "top + rail (VLED_B)", "T-": "top − rail (GND)",
             "B-": "bottom − rail (GND)", "B+": "bottom + rail (VLED_A)"}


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
    # tile A: bridge 1 (coil A1, top), bridge 2 (coil A2, bottom), isolation D9
    ("D1", "7c", "15c"), ("D2", "11b", "15b"), ("D3", "3d", "7d"), ("D4", "3e", "11e"),
    ("D5", "7h", "15h"), ("D6", "11i", "15i"), ("D7", "3g", "7g"), ("D8", "3f", "11f"),
    ("D9", "15g", "19g"),
    # tile B: bridge 3 (coil B1, top), bridge 4 (coil B2, bottom), isolation D19 (top half)
    ("D11", "31c", "39c"), ("D12", "35b", "39b"), ("D13", "27d", "31d"), ("D14", "27e", "35e"),
    ("D15", "31h", "39h"), ("D16", "35i", "39i"), ("D17", "27g", "31g"), ("D18", "27f", "35f"),
    ("D19", "39d", "43d"),
]
BB_RES = [               # name, value, hole 1, hole 2, colour bands
    ("R1", "10 kΩ", "15d", "19d", ("brown", "black", "orange", "gold")),
    ("R2", "2 kΩ", "19c", "23c", ("red", "black", "red", "gold")),
    ("R3", "10 kΩ", "39g", "43g", ("brown", "black", "orange", "gold")),
    ("R4", "2 kΩ", "43h", "47h", ("red", "black", "red", "gold")),
]
BB_JUMPERS = [           # from, to, colour, dashed
    ("3a", ("T-", 3), GNDW, False),     # bridge 1 DC- -> GND
    ("3j", ("B-", 3), GNDW, False),     # bridge 2 DC- -> GND
    ("15e", "15f", VG, False),        # VGEN_A: joins both DC+ rows across the gap
    ("23a", ("T-", 23), GNDW, False),   # R2 -> GND
    ("19j", ("B+", 21), VG, False),   # VLED_A strip -> bottom + rail
    ("27a", ("T-", 27), GNDW, False),   # bridge 3 DC- -> GND
    ("27j", ("B-", 27), GNDW, False),   # bridge 4 DC- -> GND
    ("39e", "39f", VG, False),        # VGEN_B: joins both DC+ rows across the gap
    ("43a", ("T+", 41), VG, False),   # VLED_B strip -> top + rail
    ("47j", ("B-", 47), GNDW, False),   # R4 -> GND
    (("T-", 61), ("B-", 61), GNDW, False),  # GND rails bridge
]
BB_CAPS = [("CA", "B", 25), ("CB", "T", 25)]   # optional: name, rail pair (B/T), row
BB_LEDS = [              # name, rail pair, row N, colour: 220R +rail -> N(j|a), LED N(i|b) -> -rail at N+3
    ("LED_A1", "B", 51, "#e53935"), ("LED_A2", "B", 57, "#fdd835"),
    ("LED_B1", "T", 51, "#e53935"), ("LED_B2", "T", 57, "#fdd835"),
]
OFFBOARD = [             # off-board wire, endpoint on the board
    ("MOTA.A1a", "7a"), ("MOTA.A1b", "11a"), ("MOTA.A2a", "7j"), ("MOTA.A2b", "11j"),
    ("MOTB.B1a", "31a"), ("MOTB.B1b", "35a"), ("MOTB.B2a", "31j"), ("MOTB.B2b", "35j"),
    ("ESP.GPIO1", "19a"), ("ESP.GPIO2", "43f"), ("ESP.GND", ("T-", 16)),
]
OFFBOARD_PREFIX = ("MOTA", "MOTB", "ESP", "HAT")

# Freenove ESP32-S3 WROOM headers, pin 1 at the USB end (silkscreen; * = used by the PSRAM, don't use)
ESP_LEFT = ["GND", "19", "20", "21", "47", "48", "45", "0", "35*", "36*", "37*", "38", "39", "40", "41", "42",
            "2", "1", "RX", "TX"]
ESP_RIGHT = ["5V", "14", "13", "12", "11", "10", "9", "46", "3", "8", "18", "17", "16", "15", "7", "6", "5", "4",
             "EN", "3V3"]

# Waveshare 6" HD e-Paper HAT (IT8951), its own 8-pin SPI cable, into the ESP board strips.
HAT_WIRES = [            # HAT pin (silkscreen), cable colour name, colour, ESP pin
    ("5V", "grey", "#9e9e9e", "5V"),
    ("GND", "brown", "#795548", "GND"),
    ("MISO", "blue", "#1e88e5", "GPIO13"),
    ("MOSI", "yellow", "#fdd835", "GPIO11"),
    ("SCK", "orange", "#fb8c00", "GPIO12"),
    ("CS", "green", "#43a047", "GPIO10"),
    ("RST", "white", "#f5f5f5", "GPIO9"),
    ("HRDY", "purple", "#8e24aa", "GPIO8"),
]
# the pins the firmware uses (config.h PIN_MAP_DASHBOARD); the check fails if the wiring above differs
HAT_SIGNALS = {"MISO": "GPIO13", "MOSI": "GPIO11", "SCK": "GPIO12", "CS": "GPIO10", "RST": "GPIO9", "HRDY": "GPIO8"}


def esp_silk(pin):
    """'ESP.GPIO13' / 'GPIO13' -> '13' (the header silkscreen)."""
    pin = pin.split(".")[-1]
    return pin[4:] if pin.startswith("GPIO") else pin


def led_res(name):
    return "RL" + name.split("_")[1]          # LED_A1 -> RLA1 (its 220 Ω)


def led_holes(pair, n):
    """(220 Ω hole, LED long-leg hole) for an LED branch at row n."""
    return (f"{n}j", f"{n}i") if pair == "B" else (f"{n}a", f"{n}b")


EXPECTED_NETS = {
    "VGEN_A": ["D1.K", "D2.K", "D5.K", "D6.K", "D9.A", "R1.1"],
    "ADC_A": ["R1.2", "R2.1", "ESP.GPIO1"],
    "VLED_A": ["D9.K", "CA.+", "RLA1.1", "RLA2.1"],
    "VGEN_B": ["D11.K", "D12.K", "D15.K", "D16.K", "D19.A", "R3.1"],
    "ADC_B": ["R3.2", "R4.1", "ESP.GPIO2"],
    "VLED_B": ["D19.K", "CB.+", "RLB1.1", "RLB2.1"],
    "GND": ["D3.A", "D4.A", "D7.A", "D8.A", "D13.A", "D14.A", "D17.A", "D18.A",
            "R2.2", "R4.2", "ESP.GND", "CA.-", "CB.-",
            "LED_A1.K", "LED_A2.K", "LED_B1.K", "LED_B2.K"],
    "A1_AC1": ["MOTA.A1a", "D1.A", "D3.K"],
    "A1_AC2": ["MOTA.A1b", "D2.A", "D4.K"],
    "A2_AC1": ["MOTA.A2a", "D5.A", "D7.K"],
    "A2_AC2": ["MOTA.A2b", "D6.A", "D8.K"],
    "B1_AC1": ["MOTB.B1a", "D11.A", "D13.K"],
    "B1_AC2": ["MOTB.B1b", "D12.A", "D14.K"],
    "B2_AC1": ["MOTB.B2a", "D15.A", "D17.K"],
    "B2_AC2": ["MOTB.B2b", "D16.A", "D18.K"],
    "5V": ["ESP.5V", "HAT.5V"],
}
EXPECTED_NETS["GND"] += ["HAT.GND"]
for _sig, _gpio in HAT_SIGNALS.items():
    EXPECTED_NETS["HAT_" + _sig] = ["HAT." + _sig, "ESP." + _gpio]
for _name, _pair, _n, _c in BB_LEDS:
    EXPECTED_NETS[_name + "_MID"] = [led_res(_name) + ".2", _name + ".A"]

# parts every channel must have (the check fails if one is missing from the tables)
REQUIRED_PARTS = ([f"D{i}" for i in range(1, 10)] + [f"D{i}" for i in range(11, 20)]
                  + ["R1", "R2", "R3", "R4", "LED_A1", "LED_A2", "LED_B1", "LED_B2"])


def part_pins():
    """Every part pin -> its board location (hole string or rail tuple)."""
    pins = {}
    for name, a, k in BB_DIODES:
        pins[name + ".A"], pins[name + ".K"] = a, k
    for name, _v, h1, h2, _b in BB_RES:
        pins[name + ".1"], pins[name + ".2"] = h1, h2
    for name, pair, r in BB_CAPS:
        pins[name + ".+"], pins[name + ".-"] = (pair + "+", r), (pair + "-", r)
    for name, pair, n, _c in BB_LEDS:
        rh, lh = led_holes(pair, n)
        pins[led_res(name) + ".1"], pins[led_res(name) + ".2"] = (pair + "+", n), rh
        pins[name + ".A"], pins[name + ".K"] = lh, (pair + "-", n + 3)
    return pins


def node_of(e):
    if isinstance(e, tuple):
        return "rail:" + e[0]
    if e.split(".")[0] in OFFBOARD_PREFIX:
        return e
    r, c = int(e[:-1]), e[-1]
    return f"strip:{r}:{'top' if c in 'abcde' else 'bottom'}"


def body_holes():
    """Holes under the bodies of diodes/resistors that lie along one column: [(hole, part)]."""
    out = []
    parts = [(n, a, k, 1.2) for n, a, k in BB_DIODES] + [(n, h1, h2, 1.1) for n, _v, h1, h2, _b in BB_RES]
    for name, a, b, half in parts:
        if a[-1] != b[-1]:
            continue
        r1, r2 = sorted((int(a[:-1]), int(b[:-1])))
        mid = (r1 + r2) / 2
        for r in range(r1 + 1, r2):
            if abs(r - mid) <= half:
                out.append((f"{r}{a[-1]}", name))
    return out


def check_netlist():
    """Build the breadboard netlist and compare with EXPECTED_NETS.

    Returns (errors, leave_empty): leave_empty = holes under a part body in a strip that is in use."""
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
        if isinstance(e, str) and e.split(".")[0] in OFFBOARD_PREFIX:
            return
        if isinstance(e, tuple) and not has_rail_hole(e[1]):
            errors.append(f"{who}: no rail hole at row {e[1]}")
        if e in used:
            errors.append(f"hole {e} used twice: {used[e]} and {who}")
        used[e] = who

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
    for hat, _cn, _c, esp in HAT_WIRES:
        union("HAT." + hat, "ESP." + esp)
    find("ESP.3V3")                     # register it: it must end up connected to nothing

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
    # 5V feeds ONLY the HAT; 3V3 feeds nothing; the HAT's signals go to exactly the firmware's GPIOs
    members = {}
    for n in list(parent):
        members.setdefault(find(n), []).append(n)

    def on_board(ns):
        return sorted(n for n in ns if n.startswith(("strip:", "rail:")))

    v5 = members.get(find("ESP.5V"), [])
    if on_board(v5):
        errors.append(f"ESP 5V reaches the tile breadboard ({', '.join(on_board(v5))}): it may only feed HAT 5V")
    extra = sorted(set(v5) - {"ESP.5V", "HAT.5V"} - set(on_board(v5)))
    if extra:
        errors.append(f"ESP 5V is connected to {', '.join(extra)}: it may only feed HAT 5V")
    v33 = members.get(find("ESP.3V3"), [])
    if len(v33) > 1:
        errors.append(f"ESP 3V3 must connect to nothing, but reaches {', '.join(sorted(set(v33) - {'ESP.3V3'}))}")
    wired = {hat: esp for hat, _cn, _c, esp in HAT_WIRES}
    for sig, gpio in HAT_SIGNALS.items():
        if gpio in ("GPIO1", "GPIO2"):
            errors.append(f"HAT {sig} on {gpio}: GPIO1/GPIO2 are the tile ADC inputs")
        if wired.get(sig) != gpio:
            errors.append(f"HAT {sig} is wired to {wired.get(sig)}, the firmware expects {gpio}")
        net = members.get(find("HAT." + sig), [])
        if on_board(net):
            errors.append(f"HAT {sig} touches the tile breadboard / motor side: {', '.join(on_board(net))}")
        others = sorted(set(net) - {"HAT." + sig, "ESP." + gpio} - set(on_board(net)))
        if others:
            errors.append(f"HAT {sig} shares a net with {', '.join(others)}")
    # every ESP pin used must exist on the real header and not be a PSRAM pin
    used_esp = {b for a, b in OFFBOARD if a.startswith("ESP.")} | {a for a, b in OFFBOARD if a.startswith("ESP.")}
    used_esp |= {"ESP." + esp for _h, _cn, _c, esp in HAT_WIRES}
    for e in sorted(x for x in used_esp if isinstance(x, str) and x.startswith("ESP.")):
        silk = esp_silk(e)
        if silk not in ESP_LEFT + ESP_RIGHT:
            errors.append(f"{e} is not on the Freenove header" + (" (35-37 = PSRAM)" if silk + "*" in ESP_LEFT else ""))
    names = {p.split(".")[0] for p in pins}
    for part in REQUIRED_PARTS:
        if part not in names:
            errors.append(f"part {part} is missing from the breadboard tables")
    # two-lead parts must span at least 3 rows (body length) when lying in a strip
    for name, a, k in BB_DIODES:
        if abs(int(a[:-1]) - int(k[:-1])) < 3:
            errors.append(f"{name} spans fewer than 3 rows")
    # no part body may lie over a hole that holds something
    used_strips = {node_of(e) for e in used if isinstance(e, str)}
    leave_empty = []
    for hole, part in body_holes():
        if hole in used:
            errors.append(f"{part}'s body covers hole {hole}, which holds {used[hole]}")
        elif node_of(hole) in used_strips:
            leave_empty.append(hole)
    # a strip has only 5 holes (the ones under a body count as taken)
    count = {}
    for e in [e for e in used if isinstance(e, str)] + leave_empty:
        count[node_of(e)] = count.get(node_of(e), 0) + 1
    for strip, n in count.items():
        if n > 5:
            errors.append(f"{strip} needs {n} holes (max 5)")
    return errors, leave_empty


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
    s.text(mx - 5, my + 3.8, name, size=10.5 if len(name) < 3 else 9.5, anchor="middle", weight="bold",
           fill="#ffffff")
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


def bb_cap(s, pair, row, label, label_y):
    xp, yp = loc((pair + "+", row))
    xm, ym = loc((pair + "-", row))
    cx, cy = xp, (yp + ym) / 2
    r = 16.5
    s.circle(cx, cy, r, fill="#22307a", stroke="#0d1440", width=1.5)
    h = 4.0
    dx = math.sqrt(r * r - h * h)
    if ym < yp:      # stripe (−) on the side of the − rail
        d = f"M {fmt(cx - dx)} {fmt(cy - h)} A {fmt(r)} {fmt(r)} 0 0 1 {fmt(cx + dx)} {fmt(cy - h)} Z"
    else:
        d = f"M {fmt(cx - dx)} {fmt(cy + h)} A {fmt(r)} {fmt(r)} 0 0 0 {fmt(cx + dx)} {fmt(cy + h)} Z"
    s.path(d, fill="#cfd5ee", stroke=None)
    s.circle(xm, ym, 3.3, fill="#5f5f5f", stroke="#ffffff", width=1.1)
    s.circle(xp, yp, 3.3, fill="#5f5f5f", stroke="#ffffff", width=1.1)
    s.text(cx + 21, ym + 4, "−", size=14, weight="bold", anchor="middle")
    s.text(cx + 21, yp + 5, "+", size=14, weight="bold", anchor="middle", fill=RED)
    s.text(cx, label_y, label + " 100µF", size=11.5, anchor="middle", weight="bold")


def bb_motor(s, x0, y0, tile, col):
    s.rect(x0, y0, 120, 120, rx=10, fill="#b4b8bc", stroke="#6b7075", width=2)
    for (cx, cy) in ((x0 + 16, y0 + 16), (x0 + 104, y0 + 16), (x0 + 16, y0 + 104), (x0 + 104, y0 + 104)):
        s.circle(cx, cy, 5, fill="#7d8287")
    s.circle(x0 + 60, y0 + 60, 30, fill="#8e9398", stroke="#6b7075", width=1.5)
    s.circle(x0 + 60, y0 + 60, 8, fill="#e0e0e0", stroke="#777", width=1)
    s.text(x0 + 60, y0 + 140, f"MOTOR {tile} · tile {tile}", size=13, anchor="middle", weight="bold", fill=col)
    s.text(x0 + 60, y0 + 156, "NEMA17 17HS3401", size=12, anchor="middle", fill="#333")
    s.text(x0 + 60, y0 + 171, "(used as generator)", size=12, anchor="middle", fill="#555")


def draw_breadboard(path, leave_empty):
    W, H = 1900, 1500
    s = Svg(W, H, "#f3f4f6", "Nihon no Tairu - breadboard layout (2 tiles + e-paper) - Hack the Ridge 2026")
    s.text(30, 44, "Nihon no Tairu: breadboard layout (2 tiles)", size=24, weight="bold")
    for i, ln in enumerate(("Tile board: 830-point, top view. Tile A = rows", "3–23, tile B = rows 27–47, LEDs = rows 51–60.",
                            "The ESP32-S3 sits on its own small breadboard;", "3 wires join it to the tile board. The e-paper",
                            "HAT's cable plugs into the ESP board only.")):
        s.text(30, 68 + i * 18, ln, size=14, fill="#555")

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

    # node names in the centre gap (tile B: VLED is in the TOP half, ADC in the bottom half)
    gy = BY + 10.4 * P + 4
    gap = [(3, "DC−", BLK, 0, 0), (7, "AC1", "#444", 0, 0), (11, "AC2", "#444", 0, 0),
           (15, "VGEN", VG, 0, 32), (19, "ADC", "#9a7000", -6, 0), (19, "VLED", VG, 8, 0),
           (23, "GND", BLK, -6, 0)]
    gap += [(r + 24, t, c, dy, dx) for r, t, c, dy, dx in gap[:4]]
    gap += [(43, "VLED", VG, -6, 0), (43, "ADC", ADCB, 8, 0), (47, "GND", BLK, 8, 0)]
    for r, txt, col, dy, dx in gap:
        s.text(rx(r) + dx, gy + dy, txt, size=10.5, anchor="middle", weight="bold", fill=col)

    # ---- parts in the terminal strips ----
    for name, a, k in BB_DIODES:
        bb_diode(s, name, a, k)
    for name, val, h1, h2, bands in BB_RES:
        bb_res(s, loc(h1), loc(h2), bands)
    # resistor labels (placed in free holes next to the body)
    for name, val, h1, h2, _b in BB_RES:
        lab_row = {"R1": "e", "R2": "b", "R3": "f", "R4": "i"}[name]
        x1, _ = loc(h1)
        x2, _ = loc(h2)
        txt = f"{name} {val.replace(' kΩ', 'k')}"
        w = 9 + len(txt) * 6.2
        s.rect((x1 + x2) / 2 - w / 2, BY + YC[lab_row] * P - 8, w, 15, rx=4, fill="#ffffff", opacity=0.92)
        s.text((x1 + x2) / 2, BY + YC[lab_row] * P + 4, txt, size=11, anchor="middle", weight="bold")

    # ---- parts on the rails: caps + LED branches ----
    for name, pair, r in BB_CAPS:
        bb_cap(s, pair, r, name, by1 + 18 if pair == "B" else BY - 8)
    for name, pair, n, colr in BB_LEDS:
        rh, lh = led_holes(pair, n)
        bb_res(s, loc((pair + "+", n)), loc(rh), ("red", "red", "brown", "gold"))
        bb_led(s, lh, (pair + "-", n + 3), colr)
        ly = by1 + 18 if pair == "B" else BY - 8
        s.text(rx(n), ly, "220Ω", size=11, anchor="middle", weight="bold")
        s.text(rx(n) + 42, ly, name, size=11, anchor="middle", weight="bold", fill=BLU if pair == "B" else PUR)

    # ---- jumpers on the board ----
    for a, b, col, dashed in BB_JUMPERS:
        pa, pb = loc(a), loc(b)
        arc = 0.0
        if a in ("19j", "43a"):
            arc = -0.18
        if isinstance(a, tuple) and isinstance(b, tuple):   # GND rail bridge
            arc = 0.06
        bb_wire(s, [pa, pb], col, dashed, arc=arc)
    gx, _ = loc(("T-", 61))
    s.rect(gx + 10, BY + 10.4 * P - 9, 74, 16, rx=4, fill="#ffffff", opacity=0.95)
    s.text(gx + 14, BY + 10.4 * P + 3, "GND bridge", size=11, weight="bold")

    # ---- motor A (off board, left) ----
    mx0, my0 = 50, BY + 147
    bb_motor(s, mx0, my0, "A", BLU)
    s.para(28, my0 + 194, "Wires leave the motor green, black, blue, red. green + black = coil 1, "
                          "blue + red = coil 2.", 160, size=11.5, lh=15, fill="#333")
    s.para(28, my0 + 266, "Red & black are COIL wires, NOT power / ground!", 160, size=11.5, lh=15,
           fill=RED, weight="bold")
    lanes = [  # coil, exit y, vertical lane x, horizontal lane y, hole
        ("A1", my0 + 25, 196, BY - 46, "11a"),
        ("A1", my0 + 45, 212, BY - 26, "7a"),
        ("A2", my0 + 75, 212, by1 + 30, "7j"),
        ("A2", my0 + 95, 196, by1 + 50, "11j"),
    ]
    for (name, ey, lx, ly, hole), (wname, wcol) in zip(lanes, MOTOR_WIRES):
        hx, hy = loc(hole)
        bb_wire(s, [(170, ey), (lx, ey), (lx, ly), (hx, ly), (hx, hy)], wcol)
        s.text(hx + 6, BY - 8 if hole.endswith("a") else by1 + 18, f"{wname} {name}", size=10.5, weight="bold",
               fill=wcol)

    # ---- motor B (off board, right) ----
    mbx = 1730
    bb_motor(s, mbx, my0, "B", PUR)
    s.para(mbx - 14, my0 + 194, "Same wire colours and order as motor A. Label the motors A and B.", 160,
           size=11.5, lh=15, fill="#333")
    lanes = [
        ("B1", my0 + 25, 1616, BY - 46, "31a"),
        ("B1", my0 + 45, 1600, BY - 26, "35a"),
        ("B2", my0 + 75, 1600, by1 + 30, "35j"),
        ("B2", my0 + 95, 1616, by1 + 50, "31j"),
    ]
    for (name, ey, lx, ly, hole), (wname, wcol) in zip(lanes, MOTOR_WIRES):
        hx, hy = loc(hole)
        bb_wire(s, [(mbx, ey), (lx, ey), (lx, ly), (hx, ly), (hx, hy)], wcol)
        s.text(hx + 6, BY - 8 if hole.endswith("a") else by1 + 18, f"{wname} {name}", size=10.5, weight="bold",
               fill=wcol)

    # ---- section labels ----
    s.text(BX, BY - 60, "TILE A · bridge 1 · D1–D4 (coil A1)", size=12.5, weight="bold", fill=BLU)
    s.text(rx(45) + 14, BY - 56, "TILE B · bridge 3 · D11–D14 (coil B1)", size=12.5, weight="bold", fill=PUR)
    s.text(BX, by1 + 78, "TILE A · bridge 2 · D5–D8 (coil A2) · rows 3–15", size=12.5, weight="bold", fill=BLU)
    s.text(rx(27), by1 + 78, "TILE B · bridge 4 · D15–D18 (coil B2) · rows 27–39", size=12.5, weight="bold",
           fill=PUR)

    # ---- ESP32-S3 on its own breadboard (top), drawn to scale: strips run left-right, USB at the top ----
    Q = 16
    EX, EY = 720, 72                      # x of column a, y of mini-board row 1
    ecol = {c: EX + i * Q for i, c in enumerate("abcde")}
    ecol.update({c: EX + (i + 7) * Q for i, c in enumerate("fghij")})

    def ehole(row, c):
        return ecol[c], EY + (row - 1) * Q
    s.rect(EX - Q, EY - Q, 13 * Q, 23 * Q, rx=8, fill="#fbfbf7", stroke="#c3c3ba", width=2)
    s.rect(EX + 4.6 * Q, EY - Q + 6, 1.8 * Q, 23 * Q - 12, rx=3, fill="#e7e7e0")
    for r in range(1, 23):
        for c in ecol:
            x, y = ehole(r, c)
            s.rect(x - 3, y - 3, 6, 6, rx=1.2, fill="#4a4a4a", opacity=0.7)
        s.text(EX - 0.55 * Q, EY + (r - 1) * Q + 3.5, str(r), size=8, anchor="middle", fill="#777")
    for c in ecol:
        s.text(ecol[c], EY - 0.35 * Q, c, size=9, anchor="middle", weight="bold", fill="#777")
    # the ESP module: left header in column c, right header in column h, pin 1 in row 2 (USB end)
    xl, xr = ecol["c"], ecol["h"]
    s.rect(xl - 9, EY + 0.3 * Q, xr - xl + 18, 20.4 * Q, rx=5, fill="#1f2d3d", stroke="#0e1620", width=1.8)
    s.rect(EX + 4.2 * Q, EY - 1.55 * Q, 2.6 * Q, 1.3 * Q, rx=3, fill="#9e9e9e", stroke="#555")     # USB-C
    s.rect(EX + 3.9 * Q, EY + 6 * Q, 3.2 * Q, 4.2 * Q, rx=2, fill="#c9ccd1", stroke="#8a8f96", width=1)
    s.text(EX + 5.5 * Q, EY + 8 * Q, "ESP32", size=9, anchor="middle", weight="bold", fill="#333")
    s.text(EX + 5.5 * Q, EY + 9.1 * Q, "-S3", size=9, anchor="middle", weight="bold", fill="#333")
    epin = {}
    for i, (lp, rp) in enumerate(zip(ESP_LEFT, ESP_RIGHT)):
        r = i + 2
        for silk, x, anchor, dx in ((lp, xl, "start", 8), (rp, xr, "end", -8)):
            psram = silk.endswith("*")
            s.rect(x - 4, EY + (r - 1) * Q - 4, 8, 8, fill="#7c7c7c" if psram else "#d4a72c", stroke="#7a5d0c",
                   width=0.8)
            s.text(x + dx, EY + (r - 1) * Q + 3.5, silk, size=8.5, anchor=anchor, weight="bold",
                   fill="#8a9aab" if psram else "#fff")
            epin[silk.rstrip("*")] = (x, EY + (r - 1) * Q)
    s.text(EX + 5.5 * Q, EY + 14.5 * Q, "Freenove", size=8, anchor="middle", fill="#dfe7ef")
    s.text(EX + 5.5 * Q, EY + 15.4 * Q, "WROOM", size=8, anchor="middle", fill="#dfe7ef")
    s.text(EX + 13 * Q, EY + 21.4 * Q, "* = PSRAM, don't use", size=10, fill="#555")
    for i, ln in enumerate(("ESP board (top view, USB end up): the ESP", "sits across the centre gap. Each wire goes",
                            "in a free hole of the strip next to its ESP", "pin. 3 wires to the tile board: GND,",
                            "ADC_A → GPIO1, ADC_B → GPIO2.")):
        s.text(30, 200 + i * 16, ln, size=12, fill="#333", weight="bold" if i == 0 else "normal")
    # USB cable
    ux, uy = EX + 5.5 * Q, EY - 1.55 * Q
    s.line(ux, uy, ux, 30, stroke="#555", width=4)
    s.line(ux, 30, 724, 30, stroke="#555", width=4)
    s.text(716, 26, "USB-C (COM/UART) → laptop", size=12, anchor="end", weight="bold")
    s.text(716, 42, "= the ESP's ONLY power", size=12, anchor="end", fill=RED, weight="bold")

    # tile board -> ESP board: 3 wires (ADC_A, ADC_B, GND), into column a of the left-header strips
    gx, gy = ehole(ESP_LEFT.index("GND") + 2, "a")
    tx_, ty_ = loc(("T-", 16))
    bb_wire(s, [(gx, gy), (tx_, gy), (tx_, ty_)], GNDW)
    s.text(tx_ - 6, BY - 36, "GND", size=11, weight="bold", anchor="end")
    ax, ay = ehole(ESP_LEFT.index("1") + 2, "a")
    hx, hy = loc("19a")
    bb_wire(s, [(ax, ay), (hx, ay), (hx, hy)], YEL)
    s.text(hx + 8, BY - 36, "ADC_A → GPIO1", size=11, weight="bold", fill="#8a6500")
    bx2, by2 = ehole(ESP_LEFT.index("2") + 2, "a")
    hx, hy = loc("43f")
    gx2 = rx(44.5)
    yj = EY + 22.6 * Q
    bb_wire(s, [(bx2, by2), (640, by2), (640, yj), (gx2, yj), (gx2, BY + 11.0 * P), (hx, hy)], CYN)
    s.text(gx2 - 8, yj - 8, "ADC_B → GPIO2", size=11, weight="bold", fill=ADCB, anchor="end")

    # ---- Waveshare 6" HD e-Paper HAT (off board, right of the ESP board) ----
    qx0, qx1, qy0, qy1 = 1010, 1440, 40, 392
    s.rect(qx0, qy0, qx1 - qx0, qy1 - qy0, rx=8, fill="#1d5fa8", stroke="#0f3a6a", width=2)
    s.text(qx0 + 170, qy0 + 26, "Waveshare 6\" HD e-Paper HAT", size=14, weight="bold", fill="#fff")
    s.text(qx0 + 170, qy0 + 43, "IT8951 controller · panel 1448×1072", size=11.5, fill="#dfe7ef")
    s.text(qx0 + 170, qy0 + 60, "powered from the ESP's 5V (not 3V3)", size=11.5, fill="#ffd54f", weight="bold")
    # interface switch
    s.rect(qx0 + 170, qy0 + 76, 46, 20, rx=3, fill="#eeeeee", stroke="#555")
    s.rect(qx0 + 172, qy0 + 78, 20, 16, rx=2, fill="#333")
    s.text(qx0 + 182, qy0 + 108, "SPI", size=10, anchor="middle", weight="bold", fill="#fff")
    s.text(qx0 + 208, qy0 + 108, "I80", size=10, anchor="middle", fill="#9fb6d4")
    s.text(qx0 + 226, qy0 + 91, "interface switch → SPI", size=11.5, weight="bold", fill="#fff")
    # FPC to the panel
    s.rect(qx0 + 200, qy1 - 70, 120, 40, rx=3, fill="#c8a24a", stroke="#8a6d2a")
    s.text(qx0 + 260, qy1 - 46, "FPC → 6\" panel", size=11, anchor="middle", weight="bold", fill="#3a2b08")
    s.text(qx0 + 170, qy0 + 140, "Read the HAT's own labels.", size=11.5, fill="#fff", weight="bold")
    s.text(qx0 + 170, qy0 + 156, "HRDY is labelled BUSY on some HATs.", size=11.5, fill="#dfe7ef")
    s.text(qx0 + 170, qy0 + 172, "There is no DC pin.", size=11.5, fill="#dfe7ef")
    # its 8-pin SPI connector (left edge) and the cable, in the cable's real colours
    hys = [qy0 + 40 + 22 * i for i in range(len(HAT_WIRES))]
    for k, ((hat, cname, col, esp), y) in enumerate(zip(HAT_WIRES, hys)):
        s.rect(qx0 + 4, y - 5, 10, 10, fill="#d4a72c", stroke="#7a5d0c", width=1)
        s.rich(qx0 + 20, y + 4, [(hat + (" (BUSY)" if hat == "HRDY" else ""), {"weight": "bold"}),
                                 (" · " + cname, {"fill": "#cfe0f5"})], size=10.5, fill="#fff")
        if hat == "GND":
            sx, sy = ehole(ESP_LEFT.index("GND") + 2, "b")
            pts = [(sx, sy), (sx, EY - 1.9 * Q), (968, EY - 1.9 * Q), (968, y), (qx0 + 4, y)]
        else:
            sx, sy = ehole(ESP_RIGHT.index(esp_silk(esp)) + 2, "j")
            lane = 930 + 8 * k
            pts = [(sx, sy), (lane, sy), (lane, y), (qx0 + 4, y)]
        bb_wire(s, pts, col)

    # ---- row numbers (halo keeps them readable where a wire passes) ----
    hidden = {n + d for _nm, _p, n, _c in BB_LEDS for d in (0, 1, 2)}   # under LED branch parts
    for r in range(1, 64):
        w = "bold" if r % 5 == 0 else "normal"
        if r not in hidden:
            s.text(rx(r), BY + 3.95 * P, str(r), size=9, anchor="middle", fill="#555", weight=w, halo="#fbfbf7")
            s.text(rx(r), BY + 17.05 * P, str(r), size=9, anchor="middle", fill="#555", weight=w,
                   halo="#fbfbf7")

    # ---- rail labels (right of the board, outside motor B's wires) ----
    lx = 1634
    s.text(lx, BY + RAILY["T+"] * P + 5, "+  VLED_B (tile B)", size=13, weight="bold", fill=RED)
    s.text(lx, BY + RAILY["T-"] * P + 5, "−  GND", size=13, weight="bold")
    s.text(lx, BY + RAILY["B-"] * P + 5, "−  GND", size=13, weight="bold")
    s.text(lx, BY + RAILY["B+"] * P + 5, "+  VLED_A (tile A)", size=13, weight="bold", fill=RED)

    # ---- legend ----
    ly, lh = by1 + 114, 462
    s.rect(28, ly, 600, lh, rx=8, fill="#ffffff", stroke="#d0d0d0")
    s.text(44, ly + 28, "Legend", size=16, weight="bold")
    items = [(VG, "orange: VGEN / VLED jumpers (motor side +)"), (GNDW, "grey: GND jumpers"),
             (YEL, "yellow: ADC_A (tile A) → ESP GPIO1"), (CYN, "cyan: ADC_B (tile B) → ESP GPIO2"),
             (None, "green, black, blue, red: the motor's own wires (red & black = COIL, not power!)"),
             ("HAT", "HAT cable, real colours: ESP board ↔ HAT only, labelled at both ends")]
    for i, (col, txt) in enumerate(items):
        y = ly + 54 + i * 22
        if col == "HAT":
            for k, (_h, _n, c, _e) in enumerate(HAT_WIRES):
                bb_wire(s, [(48 + k * 6.5, y), (51 + k * 6.5, y)], c, ends=False)
        elif col:
            bb_wire(s, [(48, y), (98, y)], col, ends=False)
        else:
            for k, (_n, c) in enumerate(MOTOR_WIRES):
                bb_wire(s, [(48 + k * 13, y), (59 + k * 13, y)], c, ends=False)
        s.text(112, y + 4.5, txt, size=12.5)
    y0 = ly + 54 + len(items) * 22 + 10
    # diode sample
    s.line(44, y0, 104, y0, stroke="#9a9a9a", width=2.4)
    s.rect(50, y0 - 8, 48, 16, rx=4, fill="#262626")
    s.rect(86, y0 - 8, 7, 16, fill="#e4e4e4")
    s.rich(112, y0 + 4.5, [("diode: band = cathode. ", {"weight": "bold"}),
                           ("ALL 18: band toward the HIGHER row number →", {"weight": "bold", "fill": RED})],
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
    s.text(112, y2 + 4.5, "cap 100 µF ≥ 25 V: stripe = − leg → − rail, other leg → that tile's + rail", size=12.5)
    # resistor sample
    y3 = y2 + 30
    s.line(44, y3, 104, y3, stroke="#9a9a9a", width=2.4)
    s.rect(52, y3 - 7.5, 44, 15, rx=6, fill="#dcc495")
    s.text(112, y3 + 4.5, "resistor (either way round): 10k brn-blk-org, 2k red-blk-red, 220 red-red-brn",
           size=12.5)
    for i, ln in enumerate(("Hole names = row number + letter, e.g. 15c. a–e and f–j are separate;",
                            "only the orange VGEN jumpers (15e ↔ 15f, 39e ↔ 39f) cross the gap.",
                            "Rail order varies between boards: follow the red (+) / blue (−) lines.",
                            "A break in a rail line mid-board = split rail: jumper across it (all 4).")):
        s.text(44, y3 + 32 + i * 16, ln, size=12, fill="#444")

    # ---- placement table ----
    tx, ty = 644, ly
    s.rect(tx, ty, 1228, lh, rx=8, fill="#ffffff", stroke="#d0d0d0")
    s.text(tx + 16, ty + 28, "Where everything goes (hole = row + letter)", size=16, weight="bold")
    B = {"weight": "bold"}
    M = {"family": MONO}

    def bridge_rows(title, col, diodes, black, coil, holes):
        rows = [(title, col)]
        for name, a, k in diodes:
            rows.append([(name + " ", B), (f"anode {a} → band {k}", M)])
        rows.append([("grey ", B), (black, M)])
        wires = "green+black " if coil.endswith("1") else "blue+red "
        rows.append([(wires, {"weight": "bold", "fill": col}), (holes, M), " = " + coil])
        return rows

    dd = {n: (n, a, k) for n, a, k in BB_DIODES}
    col1 = (bridge_rows("TILE A · BRIDGE 1 · top half", BLU, [dd[f"D{i}"] for i in (1, 2, 3, 4)],
                        "3a → top − rail", "coil A1", "7a + 11a")
            + bridge_rows("TILE A · BRIDGE 2 · bottom half", BLU, [dd[f"D{i}"] for i in (5, 6, 7, 8)],
                          "3j → bottom − rail", "coil A2", "7j + 11j"))
    col2 = (bridge_rows("TILE B · BRIDGE 3 · top half", PUR, [dd[f"D{i}"] for i in (11, 12, 13, 14)],
                        "27a → top − rail", "coil B1", "31a + 35a")
            + bridge_rows("TILE B · BRIDGE 4 · bottom half", PUR, [dd[f"D{i}"] for i in (15, 16, 17, 18)],
                          "27j → bottom − rail", "coil B2", "31j + 35j"))
    R = {"weight": "bold", "fill": VG}
    col3 = [
        ("TILE A · VGEN_A · DIVIDER · D9", BLU),
        [("orange ", R), ("15e ↔ 15f", M), " (VGEN_A)"],
        [("R1 10k ", B), ("15d – 19d", M)],
        [("R2 2k ", B), ("19c – 23c", M)],
        [("grey ", B), ("23a → top − rail", M)],
        [("yellow ", {"weight": "bold", "fill": "#9a7000"}), ("19a → ESP GPIO1", M)],
        [("D9 ", B), ("anode 15g → band 19g", M)],
        [("orange ", R), ("19j → bottom + (VLED_A)", M)],
        ("TILE B · VGEN_B · D19 · DIVIDER", PUR),
        [("orange ", R), ("39e ↔ 39f", M), " (VGEN_B)"],
        [("D19 ", B), ("anode 39d → band 43d", M)],
        [("orange ", R), ("43a → top + (VLED_B)", M)],
        [("R3 10k ", B), ("39g – 43g", M)],
        [("R4 2k ", B), ("43h – 47h", M)],
        [("grey ", B), ("47j → bottom − rail", M)],
        [("cyan ", {"weight": "bold", "fill": ADCB}), ("43f → ESP GPIO2", M)],
    ]
    col4 = [
        ("LEDs · 220 Ω from + rail, LED to − rail", RED),
        [("Tile A ", {"weight": "bold", "fill": BLU}), "(bottom rails = VLED_A):"],
        [("  220 Ω ", B), ("bottom + → 51j, 57j", M)],
        [("  LED ", B), "long leg ", ("51i, 57i", M), ","],
        ["  short leg → bottom − rail 54, 60"],
        [("Tile B ", {"weight": "bold", "fill": PUR}), "(top rails = VLED_B):"],
        [("  220 Ω ", B), ("top + → 51a, 57a", M)],
        [("  LED ", B), "long leg ", ("51b, 57b", M), ","],
        ["  short leg → top − rail 54, 60"],
        ("COMMON · ESP · CAPS", "#444"),
        [("grey ", B), ("top − ↔ bottom − at 61", M)],
        [("ESP GND ", B), ("← top − rail (row 16)", M)],
        [("ESP 3V3 ", R), "→ NOTHING · ESP 5V → HAT only"],
        [("caps 100µF ", B), "row 25: CA bottom +/−, CB top +/−"],
        ("LEAVE EMPTY (under part bodies)", "#444"),
        [(" ".join(leave_empty), M)],
    ]
    for ci, col in enumerate((col1, col2, col3, col4)):
        x = tx + 18 + ci * 300
        y = ty + 56
        for item in col:
            if isinstance(item, tuple):
                s.text(x, y, item[0], size=12.5, weight="bold", fill=item[1])
            else:
                s.rich(x, y, item, size=12.5)
            y += 21
    # e-paper block under the bridge columns
    y = ty + 56 + 14 * 21 + 8
    s.text(tx + 18, y, "E-PAPER HAT (Waveshare 6\" HD, IT8951) · its 8-pin cable → ESP board strips (never the tile board)",
           size=12.5, weight="bold", fill="#1d5fa8")
    for i, (hat, cname, col, esp) in enumerate(HAT_WIRES):
        x = tx + 18 + (i % 2) * 300
        yy = y + 21 * (1 + i // 2)
        s.rich(x, yy, [(hat + " ", {"weight": "bold", "fill": shade(col, 0.75)}), f"({cname}) ",
                       ("← ESP " + esp_silk(esp), M)], size=12.5)

    s.save(path)
    return W, H


# ===========================================================================
# PNG export (headless Chrome)
# ===========================================================================

CHROME_CANDIDATES = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "chrome",
]


def find_chrome():
    for c in CHROME_CANDIDATES:
        p = c if os.path.isabs(c) else shutil.which(c)
        if p and os.path.exists(p):
            return p
    return None


def svg_to_png(svg_path, png_path, w, h, scale=2):
    """Screenshot the SVG at scale x with headless Chrome. Returns True if the PNG was written."""
    chrome = find_chrome()
    if not chrome:
        return False
    with tempfile.TemporaryDirectory() as tmp:
        out = os.path.join(tmp, "out.png")
        cmd = [chrome, "--headless=new", "--disable-gpu", "--hide-scrollbars",
               f"--user-data-dir={os.path.join(tmp, 'profile')}", f"--force-device-scale-factor={scale}",
               f"--window-size={w},{h}", f"--screenshot={out}", Path(svg_path).as_uri()]
        try:
            subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120, check=False)
        except (OSError, subprocess.TimeoutExpired):
            return False
        if not os.path.exists(out) or os.path.getsize(out) == 0:
            return False
        shutil.move(out, png_path)
    return True


# ===========================================================================

def main():
    errors, leave_empty = check_netlist()
    if errors:
        print("BREADBOARD NETLIST CHECK FAILED:")
        for e in errors:
            print("  -", e)
    else:
        print("breadboard netlist check: OK (both tiles: every schematic connection exists on the board, "
              "no shorts, no part body over a used hole)")
    print("holes under part bodies (leave empty):", " ".join(leave_empty))
    for name, draw, args in (("steptile_schematic", draw_schematic, ()),
                             ("breadboard_layout", draw_breadboard, (leave_empty,))):
        svg = os.path.join(HERE, name + ".svg")
        w, h = draw(svg, *args)
        print("wrote", svg)
        png = os.path.join(HERE, name + ".png")
        if svg_to_png(svg, png, w, h):
            print("wrote", png)
        else:
            print("skipped", png, "(needs headless Google Chrome / Chromium; the SVG is up to date)")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
