#pragma once
// Minimal IT8951 driver for 1-bit-per-pixel images over SPI.
//
// Protocol (preambles, commands, registers, 1bpp trick) follows Waveshare's
// IT8951-ePaper reference driver (Raspberry/lib/e-Paper/EPD_IT8951.c). The
// IT8951 keeps the whole frame in its own SDRAM, so the host only sends the
// rectangle that changed and then asks for a refresh of that rectangle with a
// chosen waveform mode.

#include <Arduino.h>
#include <SPI.h>

namespace it8951 {
// Waveform modes. INIT and GC16 are fixed; A2's number depends on the panel's
// LUT firmware and is read at runtime (IT8951::a2Mode()). DU/GL16 numbers are
// the usual ones but are unverified on this panel.
constexpr uint8_t MODE_INIT = 0;  // full flashing clear, slowest
constexpr uint8_t MODE_DU   = 1;  // direct update, black/white, no flash
constexpr uint8_t MODE_GC16 = 2;  // 16-grey clean redraw, flashes
constexpr uint8_t MODE_GL16 = 3;  // 16-grey, less flash for text on white
}  // namespace it8951

struct IT8951Info {
  uint16_t width = 0;
  uint16_t height = 0;
  uint32_t bufferAddr = 0;
  char fw[17] = {};
  char lut[17] = {};
};

class IT8951 {
 public:
  IT8951(SPIClass& spi, int8_t cs, int8_t rst, int8_t hrdy);

  // Resets the controller, reads the device info, enables packed writes and
  // sets VCOM. Returns false if the controller didn't answer with a sane size.
  bool begin(uint32_t writeHz, uint32_t readHz, uint16_t vcomMv);
  void setSpeed(uint32_t writeHz, uint32_t readHz);
  uint32_t writeHz() const { return _wrHz; }
  uint32_t readHz() const { return _rdHz; }

  const IT8951Info& info() const { return _info; }
  uint16_t width() const { return _info.width; }
  uint16_t height() const { return _info.height; }
  uint8_t a2Mode() const { return _a2Mode; }
  // 1bpp areas must start and span on this many pixels (32 on 6" HD panels).
  uint16_t xAlign() const { return _xAlign; }

  // Sends a w x h area of a 1bpp buffer (MSB = leftmost pixel, row stride
  // `stride` bytes, as Adafruit GFXcanvas1 stores it) to panel position x, y.
  // x and w must be multiples of xAlign().
  bool load1bpp(const uint8_t* buf, uint16_t stride, uint16_t x, uint16_t y, uint16_t w, uint16_t h);

  // Refreshes an area of the panel from the controller's buffer in 1bpp mode.
  // Blocks until the waveform finishes (Waveshare's flow), unless keep1bpp is
  // on, in which case it returns as soon as the refresh has started.
  bool refresh1bpp(uint16_t x, uint16_t y, uint16_t w, uint16_t h, uint8_t mode);

  // Experimental: leave the controller in 1bpp mode instead of toggling it
  // around each refresh, so refreshes don't block. Unverified on this panel.
  void setKeep1bpp(bool on);
  bool keep1bpp() const { return _keep1bpp; }

  // Which grey a 1 bit and a 0 bit show. Default: 1 = black ink, 0 = white.
  void setInk(bool oneIsBlack);

  // How canvas bytes are packed on the wire. Bit 0: swap each byte pair
  // (little-endian load). Bit 1: reverse the bits in each byte (panel wants
  // the leftmost pixel in the LSB). On this panel, mirrored letters in an
  // MSB-first test showed the bit reversal is needed.
  void setPacking(uint8_t mode) { _packing = mode & 3; }
  uint8_t packing() const { return _packing; }

  bool waitDisplayReady(uint32_t timeoutMs = 10000);
  bool displayBusy();

  bool wake();     // SYS_RUN
  bool standby();  // STANDBY
  bool sleep();    // SLEEP

  uint16_t readReg(uint16_t addr);
  void writeReg(uint16_t addr, uint16_t value);
  uint16_t getVCOM();
  void setVCOM(uint16_t mv);

  // True if any HRDY wait has timed out since the last begin()/clearError().
  bool timedOut() const { return _timedOut; }
  void clearError() { _timedOut = false; }

  // Fallback when the HRDY wire isn't working: wait a fixed time instead of
  // watching the pin. Display-ready is still checked over SPI (LUTAFSR).
  void setUseHrdy(bool on) { _useHrdy = on; }
  bool useHrdy() const { return _useHrdy; }

 private:
  bool waitHrdy();
  void writeWord(uint16_t preamble, uint16_t word);
  void writeCommand(uint16_t cmd) { writeWord(0x6000, cmd); }
  void writeData(uint16_t data) { writeWord(0x0000, data); }
  uint16_t readData();
  void readMulti(uint16_t* out, size_t n);
  void writeArgs(uint16_t cmd, const uint16_t* args, size_t n);
  void set1bppMode(bool on);
  void hardReset();

  SPIClass& _spi;
  int8_t _cs, _rst, _hrdy;
  uint32_t _wrHz = 4000000, _rdHz = 4000000;
  SPISettings _wr, _rd;
  IT8951Info _info;
  uint8_t _a2Mode = 6;
  uint16_t _xAlign = 32;
  uint16_t _bgvr = 0xF000;
  uint8_t _packing = 3;
  bool _keep1bpp = false;
  bool _1bppOn = false;
  bool _timedOut = false;
  uint32_t _hrdyTimeoutMs = 3000;
  bool _useHrdy = true;
  uint32_t _noHrdyDelayUs = 2000;
};
