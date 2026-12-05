#include "SignDemo.h"
#include <Fonts/FreeSans18pt7b.h>
#include <Fonts/FreeSansBold18pt7b.h>
#include <Fonts/FreeSansBold24pt7b.h>

namespace sign {
namespace {

constexpr uint16_t BLACK = 1, WHITE = 0;

// Layout for the 1440 x 1072 landscape canvas.
constexpr int16_t M = 40;           // outer margin
constexpr int16_t HEADER_H = 110;
constexpr int16_t MAP_X = 760, MAP_Y = 190, CELL = 76, GAP = 6;
constexpr int16_t CHART_Y = 640, CHART_H = 220;
constexpr int16_t FOOTER_Y = 1000;

const uint8_t BAYER[4][4] = {{0, 8, 2, 10}, {12, 4, 14, 6}, {3, 11, 1, 9}, {15, 7, 13, 5}};

void formatThousands(uint32_t v, char* out) {
  char tmp[16];
  int n = snprintf(tmp, sizeof(tmp), "%lu", (unsigned long)v);
  int o = 0;
  for (int i = 0; i < n; i++) {
    out[o++] = tmp[i];
    if ((n - i - 1) % 3 == 0 && i != n - 1) out[o++] = ',';
  }
  out[o] = '\0';
}

void text(GFXcanvas1& g, const GFXfont* f, uint8_t size, int16_t x, int16_t y, const char* s,
          uint16_t color = BLACK) {
  g.setFont(f);
  g.setTextSize(size);
  g.setTextColor(color);
  g.setCursor(x, y);
  g.print(s);
}

int16_t textWidth(GFXcanvas1& g, const GFXfont* f, uint8_t size, const char* s) {
  int16_t bx, by;
  uint16_t bw, bh;
  g.setFont(f);
  g.setTextSize(size);
  g.getTextBounds(s, 0, 0, &bx, &by, &bw, &bh);
  return bw;
}

}  // namespace

void fillDither(GFXcanvas1& g, int16_t x, int16_t y, int16_t w, int16_t h, uint8_t level) {
  if (level == 0) return;
  if (level >= 4) {
    g.fillRect(x, y, w, h, BLACK);
    return;
  }
  const uint8_t threshold = level * 4;
  for (int16_t j = 0; j < h; j++)
    for (int16_t i = 0; i < w; i++)
      if (BAYER[(y + j) & 3][(x + i) & 3] < threshold) g.drawPixel(x + i, y + j, BLACK);
}

void seed(Data& d) {
  d.stepsToday = 12480;
  d.stepsPerMin = 34;
  const uint16_t hourly[HOURS] = {120, 340, 980, 1450, 820, 760, 1210, 1680, 1320, 1010, 1540, 1250};
  memcpy(d.hourly, hourly, sizeof(hourly));
  for (uint8_t r = 0; r < TILE_ROWS; r++)
    for (uint8_t c = 0; c < TILE_COLS; c++) d.heat[r][c] = (r == 1 || r == 2) ? random(1, 5) : random(0, 3);
}

void simulateSteps(Data& d) {
  uint8_t n = random(1, 6);
  d.stepsToday += n;
  d.hourly[HOURS - 1] += n;
  d.stepsPerMin = constrain(int(d.stepsPerMin) + int(random(-4, 5)), 0, 120);
  // Activity decays slowly and spikes where people step.
  if (random(4) == 0) {
    uint8_t r = random(TILE_ROWS), c = random(TILE_COLS);
    if (d.heat[r][c] > 0) d.heat[r][c]--;
  }
  uint8_t r = random(1, 3), c = random(TILE_COLS);
  if (d.heat[r][c] < 4) d.heat[r][c]++;
}

void draw(GFXcanvas1& g, const Data& d) {
  g.fillScreen(WHITE);
  char buf[64], num[24];

  // Header
  g.fillRect(0, 0, g.width(), HEADER_H, BLACK);
  snprintf(buf, sizeof(buf), "FOOTSTEPS ON %s", d.place);
  text(g, &FreeSansBold24pt7b, 1, M, 72, buf, WHITE);
  const char* live = "LIVE";
  text(g, &FreeSansBold18pt7b, 1, g.width() - M - textWidth(g, &FreeSansBold18pt7b, 1, live), 68, live, WHITE);

  // Big step count
  formatThousands(d.stepsToday, num);
  text(g, &FreeSansBold24pt7b, 4, M, 380, num);
  text(g, &FreeSans18pt7b, 1, M + 6, 440, "steps today");

  snprintf(buf, sizeof(buf), "%u steps / min right now", d.stepsPerMin);
  text(g, &FreeSansBold18pt7b, 1, M + 6, 520, buf);

  // Tile map
  text(g, &FreeSansBold18pt7b, 1, MAP_X, MAP_Y - 24, "Where people walk now");
  for (uint8_t r = 0; r < TILE_ROWS; r++) {
    for (uint8_t c = 0; c < TILE_COLS; c++) {
      int16_t x = MAP_X + c * (CELL + GAP), y = MAP_Y + r * (CELL + GAP);
      g.drawRect(x, y, CELL, CELL, BLACK);
      fillDither(g, x + 4, y + 4, CELL - 8, CELL - 8, d.heat[r][c]);
    }
  }
  int16_t legendY = MAP_Y + TILE_ROWS * (CELL + GAP) + 16;
  text(g, &FreeSans18pt7b, 1, MAP_X, legendY + 30, "quiet");
  for (uint8_t l = 0; l <= 4; l++) {
    int16_t x = MAP_X + 110 + l * 46;
    g.drawRect(x, legendY, 38, 38, BLACK);
    fillDither(g, x + 3, legendY + 3, 32, 32, l);
  }
  text(g, &FreeSans18pt7b, 1, MAP_X + 110 + 5 * 46 + 10, legendY + 30, "busy");

  // Hourly chart
  text(g, &FreeSansBold18pt7b, 1, M, CHART_Y - 20, "Last 12 hours");
  uint16_t peak = 1;
  for (uint8_t i = 0; i < HOURS; i++) peak = max(peak, d.hourly[i]);
  const int16_t chartW = g.width() - 2 * M, barW = chartW / HOURS - 16;
  for (uint8_t i = 0; i < HOURS; i++) {
    int16_t h = int32_t(d.hourly[i]) * CHART_H / peak;
    int16_t x = M + i * (chartW / HOURS);
    if (i == HOURS - 1) g.fillRect(x, CHART_Y + CHART_H - h, barW, h, BLACK);
    else fillDither(g, x, CHART_Y + CHART_H - h, barW, h, 2);
  }
  g.drawFastHLine(M, CHART_Y + CHART_H, chartW, BLACK);

  // Community goal
  const int16_t goalY = CHART_Y + CHART_H + 50;
  uint32_t pct = min<uint32_t>(100, d.stepsToday * 100 / d.goal);
  formatThousands(d.goal, num);
  snprintf(buf, sizeof(buf), "Today's goal: %s steps (%lu%%)", num, (unsigned long)pct);
  text(g, &FreeSansBold18pt7b, 1, M, goalY, buf);
  g.drawRect(M, goalY + 16, chartW, 34, BLACK);
  g.fillRect(M + 4, goalY + 20, (chartW - 8) * pct / 100, 26, BLACK);

  // Footer
  g.drawFastHLine(M, FOOTER_Y, g.width() - 2 * M, BLACK);
  text(g, &FreeSans18pt7b, 1, M, FOOTER_Y + 46, "Every step is counted by the tiles under your feet.");
}

void drawTiles(GFXcanvas1& g, const TileView& v) {
  g.fillScreen(WHITE);
  char buf[64], num[24];

  // Header
  g.fillRect(0, 0, g.width(), HEADER_H, BLACK);
  text(g, &FreeSansBold24pt7b, 1, M, 72, "NIHON NO TAIRU", WHITE);
  const char* live = "LIVE";
  text(g, &FreeSansBold18pt7b, 1, g.width() - M - textWidth(g, &FreeSansBold18pt7b, 1, live), 68, live, WHITE);

  // Two columns, one per tile
  const int16_t colW = (g.width() - 3 * M) / 2;
  const int16_t boxY = 170, boxH = 560;
  const uint32_t counts[2] = {v.countA, v.countB};
  const char* names[2] = {"TILE A", "TILE B"};
  for (int i = 0; i < 2; i++) {
    int16_t x = M + i * (colW + M);
    g.drawRect(x, boxY, colW, boxH, BLACK);
    g.drawRect(x + 1, boxY + 1, colW - 2, boxH - 2, BLACK);
    int16_t tw = textWidth(g, &FreeSansBold24pt7b, 2, names[i]);
    text(g, &FreeSansBold24pt7b, 2, x + (colW - tw) / 2, boxY + 120, names[i]);
    formatThousands(counts[i], num);
    uint8_t size = textWidth(g, &FreeSansBold24pt7b, 5, num) > colW - 40 ? 4 : 5;
    tw = textWidth(g, &FreeSansBold24pt7b, size, num);
    text(g, &FreeSansBold24pt7b, size, x + (colW - tw) / 2, boxY + 400, num);
    const char* unit = counts[i] == 1 ? "step" : "steps";
    tw = textWidth(g, &FreeSans18pt7b, 1, unit);
    text(g, &FreeSans18pt7b, 1, x + (colW - tw) / 2, boxY + 480, unit);
  }

  // Totals
  const int16_t totY = boxY + boxH + 90;
  formatThousands(v.countA + v.countB, num);
  snprintf(buf, sizeof(buf), "Total: %s steps", num);
  text(g, &FreeSansBold24pt7b, 1, M, totY, buf);
  if (v.energyMJ < 1000.0f) snprintf(buf, sizeof(buf), "Energy harvested: %.1f mJ", v.energyMJ);
  else snprintf(buf, sizeof(buf), "Energy harvested: %.2f J", v.energyMJ / 1000.0f);
  text(g, &FreeSansBold24pt7b, 1, M, totY + 80, buf);

  // Footer
  g.drawFastHLine(M, FOOTER_Y, g.width() - 2 * M, BLACK);
  text(g, &FreeSans18pt7b, 1, M, FOOTER_Y + 46, "Every step is counted by the tiles under your feet.");
}

}  // namespace sign
