#include "StreetSign.h"
#include <string.h>
#include "sign_assets.h"

namespace streetsign {
namespace {

using namespace signassets;

uint8_t scratch[MAX_GLYPH_BYTES];  // one unpacked glyph

// Unpacks n bytes (see sign_assets.h for the format) from src into dst.
void unpack(const uint8_t* src, uint8_t* dst, size_t n) {
  size_t o = 0;
  while (o < n) {
    uint8_t c = *src++;
    if (c < 128) {
      size_t k = c + 1;
      memcpy(dst + o, src, k <= n - o ? k : n - o);
      src += k;
      o += k;
    } else {
      size_t k = c - 126;
      memset(dst + o, *src++, k <= n - o ? k : n - o);
      o += k;
    }
  }
}

const Glyph* glyph(const Font& f, char c) {
  if (c < f.first || c > f.last) return nullptr;
  return &f.glyphs[c - f.first];
}

int16_t textWidth(const Font& f, const char* s) {
  int16_t w = 0;
  for (; *s; s++)
    if (const Glyph* gl = glyph(f, *s)) w += gl->adv;
  return w;
}

// Draws s with its pen starting at x on the baseline; only pixels inside box are set.
// Returns the pen position after the text.
int16_t drawText(GFXcanvas1& g, const Font& f, const char* s, int16_t x, const Field& box) {
  uint8_t* buf = g.getBuffer();
  const int stride = (g.width() + 7) / 8;
  const int x0 = box.x, x1 = min<int>(box.x + box.w, g.width());
  const int y0 = box.y, y1 = min<int>(box.y + box.h, g.height());
  for (; *s; s++) {
    const Glyph* gl = glyph(f, *s);
    if (!gl) continue;
    const size_t rb = (gl->w + 7) / 8, n = rb * gl->h;
    if (n && n <= sizeof scratch) {
      unpack(f.data + gl->offset, scratch, n);
      for (int y = 0; y < gl->h; y++) {
        const int py = box.base + gl->dy + y;
        if (py < y0 || py >= y1) continue;
        const uint8_t* row = scratch + y * rb;
        for (size_t b = 0; b < rb; b++) {
          if (!row[b]) continue;
          for (int bit = 0; bit < 8; bit++) {
            if (!(row[b] & (0x80 >> bit))) continue;
            const int px = x + gl->dx + int(b) * 8 + bit;
            if (px < x0 || px >= x1) continue;
            buf[py * stride + (px >> 3)] |= 0x80 >> (px & 7);
          }
        }
      }
    }
    x += gl->adv;
  }
  return x;
}

void valueWithUnit(GFXcanvas1& g, const Field& box, const char* value, const char* unit) {
  g.fillRect(box.x, box.y, box.w, box.h, 0);
  int16_t x = drawText(g, VALUE, value, box.x, box);
  drawText(g, UNIT, unit, x + UNIT_GAP, box);
}

// 1,234,567
void fmtInt(char* out, size_t len, uint32_t n) {
  char digits[12];
  int nd = snprintf(digits, sizeof digits, "%lu", (unsigned long)n);
  size_t o = 0;
  for (int i = 0; i < nd && o + 1 < len; i++) {
    if (i && (nd - i) % 3 == 0 && o + 2 < len) out[o++] = ',';
    out[o++] = digits[i];
  }
  out[o] = 0;
}

// The dashboard's fmtW: 3.21 mW, 38.4 mW, 512 mW, 1.24 W.
void fmtW(float mw, char* num, size_t len, char* unit) {
  if (!(mw > 0)) mw = 0;
  if (mw < 1000) {
    snprintf(num, len, mw < 10 ? "%.2f" : mw < 100 ? "%.1f" : "%.0f", mw);
    strcpy(unit, "mW");
  } else {
    snprintf(num, len, "%.2f", mw / 1000);
    strcpy(unit, "W");
  }
}

// The dashboard's fmtMJ: 4.20 mJ ... 999 mJ, 1.25 J ... 9,999 J, 12.5 kJ, 125 kJ, 1.25 MJ.
void fmtMJ(float mj, char* num, size_t len, char* unit) {
  if (!(mj > 0)) mj = 0;
  if (mj < 1000) {
    snprintf(num, len, mj < 10 ? "%.2f" : mj < 100 ? "%.1f" : "%.0f", mj);
    strcpy(unit, "mJ");
    return;
  }
  float j = mj / 1000;
  if (j >= 1e6f) {
    snprintf(num, len, "%.2f", j / 1e6f);
    strcpy(unit, "MJ");
  } else if (j >= 1e4f) {
    snprintf(num, len, j >= 1e5f ? "%.0f" : "%.1f", j / 1000);
    strcpy(unit, "kJ");
  } else {
    if (j < 10) snprintf(num, len, "%.2f", j);
    else if (j < 100) snprintf(num, len, "%.1f", j);
    else fmtInt(num, len, uint32_t(j + 0.5f));
    strcpy(unit, "J");
  }
}

// Energy once a second over the last minute (and a bit).
struct Sample {
  uint32_t ms;
  float e;
};
constexpr int RING = 64;
Sample ring[RING];
int head = 0, count = 0;  // head: next slot
uint32_t t0 = 0;          // first sample since boot or reset

}  // namespace

bool Text::operator==(const Text& o) const {
  return !strcmp(steps, o.steps) && !strcmp(power, o.power) && !strcmp(powerUnit, o.powerUnit) &&
         !strcmp(energy, o.energy) && !strcmp(energyUnit, o.energyUnit);
}

Text format(const Data& d) {
  Text t;
  fmtInt(t.steps, sizeof t.steps, d.steps);
  fmtW(d.powerMW, t.power, sizeof t.power, t.powerUnit);
  fmtMJ(d.energyMJ, t.energy, sizeof t.energy, t.energyUnit);
  return t;
}

void draw(GFXcanvas1& g, const Text& t) {
  if (g.width() == W && g.height() == H && g.getRotation() == 0) unpack(BACKGROUND, g.getBuffer(), size_t(W / 8) * H);
  else g.fillScreen(0);

  // Steps: the big size, or the smaller one when the count is too wide for it.
  g.fillRect(STEPS.x, STEPS.y, STEPS.w, STEPS.h, 0);
  drawText(g, textWidth(HERO, t.steps) <= STEPS.w ? HERO : HEROS, t.steps, STEPS.x, STEPS);

  valueWithUnit(g, POWER, t.power, t.powerUnit);
  valueWithUnit(g, ENERGY, t.energy, t.energyUnit);
}

void sampleEnergy(uint32_t ms, float energyMJ) {
  if (count) {
    const Sample& last = ring[(head + RING - 1) % RING];
    if (energyMJ < last.e - 0.001f) count = 0;  // reset: a new baseline
  }
  if (!count) t0 = ms;
  ring[head] = {ms, energyMJ};
  head = (head + 1) % RING;
  if (count < RING) count++;
}

float powerMW(uint32_t ms) {
  if (count < 2) return 0;
  const Sample& newest = ring[(head + RING - 1) % RING];
  // The oldest sample still inside the last minute.
  const Sample* oldest = &newest;
  for (int i = 2; i <= count; i++) {
    const Sample& s = ring[(head + RING - i) % RING];
    if (ms - s.ms > 60000) break;
    oldest = &s;
  }
  float span = (ms - t0) / 1000.0f;
  span = span < 2 ? 2 : span > 60 ? 60 : span;
  return (newest.e - oldest->e) / span;  // mJ per second = mW
}

}  // namespace streetsign
