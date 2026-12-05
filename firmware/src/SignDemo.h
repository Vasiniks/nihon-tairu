#pragma once
// Placeholder pedestrian sign: what a screen fed by a region of tiles could
// show. All data is simulated until the tiles exist.

#include <Adafruit_GFX.h>

namespace sign {

constexpr uint8_t TILE_ROWS = 4;
constexpr uint8_t TILE_COLS = 8;
constexpr uint8_t HOURS = 12;

struct Data {
  const char* place = "THIS BLOCK";
  uint32_t stepsToday = 0;
  uint32_t goal = 20000;
  uint16_t stepsPerMin = 0;
  uint8_t heat[TILE_ROWS][TILE_COLS] = {};  // 0 (quiet) .. 4 (busy)
  uint16_t hourly[HOURS] = {};              // steps per hour, oldest first
};

void seed(Data& d);
// Simulates some footsteps landing on random tiles.
void simulateSteps(Data& d);
// Draws the whole sign. Only the parts whose pixels changed get refreshed.
void draw(GFXcanvas1& g, const Data& d);

// Live data from the two generator tiles.
struct TileView {
  uint32_t countA = 0, countB = 0;
  float energyMJ = 0;  // both tiles, total harvested
  int lastTile = -1;   // 0 = A, 1 = B, -1 = none yet
};
// Draws the two-tile screen: big step counts for A and B, total energy.
void drawTiles(GFXcanvas1& g, const TileView& v);

// Ordered-dither fill: level 0 = white .. 4 = solid black.
void fillDither(GFXcanvas1& g, int16_t x, int16_t y, int16_t w, int16_t h, uint8_t level);

}  // namespace sign
