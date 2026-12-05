#pragma once
// The street sign: what pedestrians see on the e-paper beside the tiles.
//
// Designed in dashboard/sign.html, with the dashboard's font, mark and layout,
// and exported from there as src/sign_assets.h (a static background and the
// number fonts). This file copies the background into the canvas and writes
// three numbers into their fixed boxes: steps, power over the last minute and
// energy collected. The boxes don't move, so the panel only refreshes the
// digits that changed.

#include <Adafruit_GFX.h>

namespace streetsign {

struct Data {
  uint32_t steps = 0;
  float powerMW = 0;   // average over the last minute
  float energyMJ = 0;  // since the last reset
};

// The numbers as they are shown, formatted like the dashboard's figures.
struct Text {
  char steps[16], power[12], powerUnit[4], energy[12], energyUnit[4];
  bool operator==(const Text& o) const;
  bool operator!=(const Text& o) const { return !(*this == o); }
};
Text format(const Data& d);

// Draws the whole sign. Needs the canvas to be 1440 x 1072 (the panel's usable area).
void draw(GFXcanvas1& g, const Text& t);

// Power over the last minute, by the dashboard's rule: the rise in energy over
// the last 60 s divided by the time span; until a minute has been watched,
// divided by the time watched (at least 2 s). Energy going down (reset) starts over.
void sampleEnergy(uint32_t ms, float energyMJ);  // call about once a second
float powerMW(uint32_t ms);

}  // namespace streetsign
