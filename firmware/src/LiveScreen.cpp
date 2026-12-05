#include "LiveScreen.h"
#include <Fonts/FreeSans12pt7b.h>
#include <Fonts/FreeSans18pt7b.h>
#include <Fonts/FreeSansBold18pt7b.h>
#include <Fonts/FreeSansBold24pt7b.h>

namespace livescreen {
namespace {

constexpr uint16_t BLACK = 1, WHITE = 0;
constexpr int16_t M = 40;

// Top: number on the left, steps and last peak on the right.
constexpr int16_t TITLE_Y = 58;
constexpr int16_t BIG_Y = 330;  // baseline of the big number
constexpr int16_t RIGHT_X = 900;

// Graph: plot area (axes excluded), lower ~60% of the screen.
constexpr int16_t GX0 = 110, GX1 = 1400;
constexpr int16_t GY0 = 450, GY1 = 1000;

void text(GFXcanvas1& g, const GFXfont* f, uint8_t size, int16_t x, int16_t y, const char* s) {
  g.setFont(f);
  g.setTextSize(size);
  g.setTextColor(BLACK);
  g.setCursor(x, y);
  g.print(s);
}

int16_t textWidth(GFXcanvas1& g, const GFXfont* f, uint8_t size, const char* s) {
  int16_t bx, by;
  uint16_t bw, bh;
  g.setFont(f);
  g.setTextSize(size);
  g.getTextBounds(s, 0, 0, &bx, &by, &bw, &bh);
  return bx + bw;
}

int16_t yFor(float v, float yMax) {
  if (v < 0) v = 0;
  if (v > yMax) v = yMax;
  return GY1 - int16_t(v / yMax * (GY1 - GY0) + 0.5f);
}

}  // namespace

void draw(GFXcanvas1& g, const tiles::Live& L, float bigV) {
  g.fillScreen(WHITE);
  char buf[48];

  // ---- top ----
  text(g, &FreeSansBold18pt7b, 1, M, TITLE_Y, "NIHON NO TAIRU");

  snprintf(buf, sizeof buf, "%.2f", bigV);
  text(g, &FreeSansBold24pt7b, 5, M - 6, BIG_Y, buf);
  int16_t vx = textWidth(g, &FreeSansBold24pt7b, 5, buf) + M + 14;
  text(g, &FreeSansBold24pt7b, 3, vx, BIG_Y, "V");

  text(g, &FreeSans18pt7b, 1, RIGHT_X, 150, "Steps");
  snprintf(buf, sizeof buf, "%lu", (unsigned long)L.steps);
  text(g, &FreeSansBold24pt7b, 3, RIGHT_X - 4, 270, buf);
  snprintf(buf, sizeof buf, "Last peak %.1f V", L.lastPeakV);
  text(g, &FreeSansBold18pt7b, 1, RIGHT_X, 345, buf);

  // ---- graph ----
  float vMax = 0;
  for (int i = 0; i < tiles::GRAPH_N; i++) vMax = max(vMax, L.graph[i]);
  float yMax = 12.0f;  // 0-12 V, extended in 3 V steps if a step goes higher
  while (yMax < vMax) yMax += 3.0f;

  // Gridlines every 3 V (dotted) with labels; the 0 V line is the solid axis.
  for (float gv = 0; gv <= yMax + 0.01f; gv += 3.0f) {
    int16_t y = yFor(gv, yMax);
    if (gv == 0) g.drawFastHLine(GX0, y, GX1 - GX0, BLACK);
    else
      for (int16_t x = GX0; x < GX1; x += 6) g.drawPixel(x, y, BLACK);
    snprintf(buf, sizeof buf, "%d", int(gv));
    int16_t w = textWidth(g, &FreeSans12pt7b, 1, buf);
    text(g, &FreeSans12pt7b, 1, GX0 - 16 - w, y + 8, buf);
  }
  g.drawFastVLine(GX0, GY0, GY1 - GY0 + 1, BLACK);
  text(g, &FreeSans12pt7b, 1, 34, GY0 - 18, "volts");

  // Step threshold: dashed, 2 px.
  int16_t y7 = yFor(tiles::COMBINED_THRESHOLD_V, yMax);
  for (int16_t x = GX0; x < GX1; x += 30) {
    g.drawFastHLine(x, y7, min<int16_t>(18, GX1 - x), BLACK);
    g.drawFastHLine(x, y7 - 1, min<int16_t>(18, GX1 - x), BLACK);
  }
  const char* thrLabel = "step above 7 V";
  text(g, &FreeSans12pt7b, 1, GX1 - textWidth(g, &FreeSans12pt7b, 1, thrLabel), y7 - 12, thrLabel);

  // Time axis: 10 s ending now.
  const float spanMs = float(tiles::GRAPH_N) * tiles::GRAPH_DT_MS;
  text(g, &FreeSans12pt7b, 1, GX0, GY1 + 40, "10 s ago");
  text(g, &FreeSans12pt7b, 1, GX1 - textWidth(g, &FreeSans12pt7b, 1, "now"), GY1 + 40, "now");

  // A tick at the top of the graph for each counted step.
  for (int i = 0; i < tiles::STEP_MARKS; i++) {
    uint32_t t = L.stepMs[i];
    if (!t || int32_t(L.newestMs - t) < 0 || L.newestMs - t > spanMs) continue;
    int16_t x = GX1 - int16_t((L.newestMs - t) / spanMs * (GX1 - GX0));
    g.fillRect(x - 1, GY0 - 4, 3, 36, BLACK);
  }

  // The trace, 3 px thick.
  int16_t px = GX0, py = yFor(L.graph[0], yMax);
  for (int i = 1; i < tiles::GRAPH_N; i++) {
    int16_t x = GX0 + int32_t(i) * (GX1 - GX0) / (tiles::GRAPH_N - 1);
    int16_t y = yFor(L.graph[i], yMax);
    for (int d = -1; d <= 1; d++) {
      g.drawLine(px, py + d, x, y + d, BLACK);
      g.drawLine(px + d, py, x + d, y, BLACK);
    }
    px = x;
    py = y;
  }
}

}  // namespace livescreen
