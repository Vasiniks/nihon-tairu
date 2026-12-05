#pragma once

// ---- Pins -------------------------------------------------------------------
// HRDY is the IT8951's ready line (labelled BUSY on the HAT). There is no DC pin.
#if defined(PIN_MAP_CURSOR)
  #define PIN_SCK   4
  #define PIN_MISO  5
  #define PIN_MOSI  6
  #define PIN_CS    7
  #define PIN_RST   15
  #define PIN_HRDY  16
#else  // PIN_MAP_DASHBOARD: SPI.begin(12, 13, 11, 10) from the old dashboard
  #define PIN_SCK   12
  #define PIN_MISO  13
  #define PIN_MOSI  11
  #define PIN_CS    10
  #define PIN_RST   9
  #define PIN_HRDY  8
#endif

// ---- SPI --------------------------------------------------------------------
// Only 2 and 4 MHz have ever been used on this hardware. Start safe; the `s`
// bench command sweeps higher clocks and reports where reads stop working.
#define SPI_WRITE_HZ_DEFAULT  4000000
#define SPI_READ_HZ_DEFAULT   4000000

// ---- Panel ------------------------------------------------------------------
// From the FPC sticker: -2.99 V. The IT8951 takes the magnitude in mV.
#define PANEL_VCOM_MV  2990

// ---- Refresh policy (tune after running the `t` and `g` bench commands) -----
// Fast updates between full GC16 cleanups of the whole screen.
#define FAST_UPDATES_BEFORE_CLEAN  20
// Dirty row runs closer than this many rows are merged into one refresh area.
#define DIRTY_MERGE_GAP_ROWS       32
