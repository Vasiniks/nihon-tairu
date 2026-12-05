#pragma once
// Two step-generator tiles, ported from firmware/steptile/steptile.ino (2.0.0).
//
// Tile A's generator on GPIO1, tile B's on GPIO2, each through a 10k/2k
// divider (x6), sampled at 1 kHz by a FreeRTOS task pinned to core 0, so the
// blocking e-paper refreshes on the loop core (1) never make it miss a step.
// Per tile: threshold, lockout, 150 ms peak window, LED energy model, count.
// Counts, energy and settings persist in NVS ("steptile" namespace).

#include <Arduino.h>

namespace tiles {

constexpr int N = 2;
extern const char* const ID[N];  // "A", "B"
extern const int PIN[N];         // 1, 2

struct Tile {
  uint32_t count = 0;
  float lastPeakV = 0, lastEnergyMJ = 0, totalEnergyMJ = 0, liveV = 0;
};

struct Snapshot {
  Tile t[N];
  int lastTile = -1;
  uint32_t total() const { return t[0].count + t[1].count; }
  float totalEnergyMJ() const { return t[0].totalEnergyMJ + t[1].totalEnergyMJ; }
};

// A finished step (printed as STEP,<total>,<peak_v>,<energy_mJ>,<A|B>).
struct Step {
  uint32_t total;
  float peak, energy;
  int tile;
};

// One 20 ms window of the live stream: max of the 1 kHz samples in it.
struct Volts {
  uint32_t ms;
  float v[N];
};

void begin();  // load NVS, start the sampler task
Snapshot snapshot();
bool popStep(Step& out);
bool popVolts(Volts& out);
void setStreaming(bool on);  // V windows are only queued while streaming
bool streaming();
void fakeStep(int tile);  // tile < 0: alternate
void reset();             // zero counts and energy (also in NVS)
void saveIfChanged();     // call every few seconds
// Wiring check (serial `diag`): pauses sampling, tests each input for a
// missing ground (floats high with the pull-up) and A/B shorted together.
void diag(Print& out);

float threshold();
void setThreshold(float v);
uint32_t lockout();
void setLockout(uint32_t ms);
int leds();
void setLeds(int n);

}  // namespace tiles
