#pragma once
// Full-screen 1bpp canvas on top of the IT8951 driver.
//
// Draw anything into gfx() (Adafruit GFX API; colour 1 = black), then call
// update(). The screen diffs the canvas against a copy of what is on the panel
// and only sends and refreshes the rows/columns that changed, using the fast
// waveform. Every FAST_UPDATES_BEFORE_CLEAN fast updates it does one clean
// GC16 pass over the whole screen instead, to clear ghosting.
//
// In 1bpp mode areas must be 32-pixel aligned, so the usable width is the
// panel width rounded down to 32 (1448 -> 1440). The last columns stay white.

#include <Adafruit_GFX.h>
#include "IT8951.h"

class Screen {
 public:
  struct Stats {
    uint16_t rects = 0;
    uint32_t pixels = 0;
    uint32_t loadUs = 0;
    uint32_t refreshUs = 0;
    uint8_t mode = 0;
    bool clean = false;
    bool ok = true;
  };

  explicit Screen(IT8951& epd) : _epd(epd) {}

  // Call after epd.begin(). Allocates the canvas and, if PSRAM allows, the
  // shadow copy used for diffing. Clears the panel to white.
  bool begin();

  GFXcanvas1& gfx() { return *_canvas; }
  uint16_t width() const { return _w; }
  uint16_t height() const { return _h; }
  bool hasShadow() const { return _shadow != nullptr; }

  // Push what changed since the last update.
  bool update();
  // Push the whole canvas with a given mode (e.g. MODE_GC16 for a clean pass,
  // MODE_INIT to fully reset the panel).
  bool updateFull(uint8_t mode);
  // Push one aligned area with a given mode, bypassing the diff (benchmarks).
  // Everything drawn since the last update must lie inside this area.
  bool pushArea(uint16_t x, uint16_t y, uint16_t w, uint16_t h, uint8_t mode);
  // Force the next update() to be a clean GC16 pass.
  void requestClean() { _fastCount = FAST_LIMIT_FORCE; }

  void setFastMode(uint8_t mode) { _fastMode = mode; }
  uint8_t fastMode() const { return _fastMode; }
  void setCleanEvery(uint16_t n) { _cleanEvery = n; }

  const Stats& lastStats() const { return _stats; }

 private:
  static constexpr uint16_t FAST_LIMIT_FORCE = 0xFFFF;
  bool pushRect(uint16_t x, uint16_t y, uint16_t w, uint16_t h, uint8_t mode);
  void syncShadow(uint16_t y, uint16_t h);

  IT8951& _epd;
  GFXcanvas1* _canvas = nullptr;
  uint8_t* _shadow = nullptr;
  uint16_t _w = 0, _h = 0, _stride = 0;
  uint8_t _fastMode = it8951::MODE_DU;
  uint16_t _cleanEvery = 20;
  uint16_t _fastCount = 0;
  Stats _stats;
};
