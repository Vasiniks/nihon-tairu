#pragma once
// The e-paper's live screen (1440 x 1072 usable, landscape, 1 = black):
// small title, a big voltage number, steps and last peak beside it, and a
// 10 s voltage graph across the lower 60%.

#include <Adafruit_GFX.h>
#include "Tiles.h"

namespace livescreen {

// bigV: the largest v since the previous redraw (the big number).
void draw(GFXcanvas1& g, const tiles::Live& live, float bigV);

}  // namespace livescreen
