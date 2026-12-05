#include "IT8951.h"

namespace {
// Commands
constexpr uint16_t CMD_SYS_RUN      = 0x0001;
constexpr uint16_t CMD_STANDBY      = 0x0002;
constexpr uint16_t CMD_SLEEP        = 0x0003;
constexpr uint16_t CMD_REG_RD       = 0x0010;
constexpr uint16_t CMD_REG_WR       = 0x0011;
constexpr uint16_t CMD_LD_IMG_AREA  = 0x0021;
constexpr uint16_t CMD_LD_IMG_END   = 0x0022;
constexpr uint16_t CMD_DPY_AREA     = 0x0034;
constexpr uint16_t CMD_VCOM         = 0x0039;
constexpr uint16_t CMD_GET_DEV_INFO = 0x0302;

// Registers
constexpr uint16_t REG_I80CPCR = 0x0004;           // packed write enable
constexpr uint16_t REG_LISAR   = 0x0200 + 0x0008;  // image load target address
constexpr uint16_t REG_UP1SR   = 0x1000 + 0x138;   // +2, bit 2 = 1bpp mode
constexpr uint16_t REG_LUTAFSR = 0x1000 + 0x224;   // non-zero while a refresh runs
constexpr uint16_t REG_BGVR    = 0x1000 + 0x250;   // 1bpp grey values

// LD_IMG_AREA argument fields
constexpr uint16_t LDIMG_L_ENDIAN = 0;
constexpr uint16_t LDIMG_8BPP     = 3;
constexpr uint16_t ROTATE_0       = 0;

constexpr size_t CHUNK_BYTES = 4096;
uint8_t chunk[CHUNK_BYTES];

uint8_t reverseBits(uint8_t b) {
  b = (b & 0xF0) >> 4 | (b & 0x0F) << 4;
  b = (b & 0xCC) >> 2 | (b & 0x33) << 2;
  return (b & 0xAA) >> 1 | (b & 0x55) << 1;
}

struct ReverseTable {
  uint8_t v[256];
  ReverseTable() {
    for (int i = 0; i < 256; i++) v[i] = reverseBits(i);
  }
} REV;
}  // namespace

IT8951::IT8951(SPIClass& spi, int8_t cs, int8_t rst, int8_t hrdy)
    : _spi(spi), _cs(cs), _rst(rst), _hrdy(hrdy) {}

bool IT8951::begin(uint32_t writeHz, uint32_t readHz, uint16_t vcomMv) {
  pinMode(_cs, OUTPUT);
  digitalWrite(_cs, HIGH);
  pinMode(_rst, OUTPUT);
  pinMode(_hrdy, INPUT);
  setSpeed(writeHz, readHz);
  _info = IT8951Info();
  _1bppOn = false;

  hardReset();
  clearError();
  wake();

  uint16_t raw[20] = {};
  writeCommand(CMD_GET_DEV_INFO);
  readMulti(raw, 20);
  _info.width = raw[0];
  _info.height = raw[1];
  _info.bufferAddr = raw[2] | (uint32_t(raw[3]) << 16);
  // Waveshare reads these strings straight out of the little-endian word array.
  memcpy(_info.fw, &raw[4], 16);
  memcpy(_info.lut, &raw[12], 16);
  _info.fw[16] = _info.lut[16] = '\0';

  if (_timedOut || _info.width == 0 || _info.height == 0 || _info.width > 4096 ||
      _info.height > 4096) {
    return false;
  }

  // A2's mode number comes from the LUT firmware (Waveshare main.c).
  _a2Mode = strcmp(_info.lut, "M641") == 0 ? 4 : 6;
  _xAlign = 32;

  writeReg(REG_I80CPCR, 0x0001);
  if (getVCOM() != vcomMv) setVCOM(vcomMv);
  if (_keep1bpp) set1bppMode(true);
  return !_timedOut;
}

void IT8951::setSpeed(uint32_t writeHz, uint32_t readHz) {
  _wrHz = writeHz;
  _rdHz = readHz;
  _wr = SPISettings(writeHz, MSBFIRST, SPI_MODE0);
  _rd = SPISettings(readHz, MSBFIRST, SPI_MODE0);
}

void IT8951::hardReset() {
  digitalWrite(_rst, HIGH);
  delay(200);
  digitalWrite(_rst, LOW);
  delay(10);
  digitalWrite(_rst, HIGH);
  delay(200);
}

bool IT8951::waitHrdy() {
  if (!_useHrdy) {
    delayMicroseconds(_noHrdyDelayUs);
    return true;
  }
  uint32_t t0 = millis();
  while (digitalRead(_hrdy) == LOW) {
    if (millis() - t0 > _hrdyTimeoutMs) {
      _timedOut = true;
      return false;
    }
  }
  return true;
}

void IT8951::writeWord(uint16_t preamble, uint16_t word) {
  waitHrdy();
  _spi.beginTransaction(_wr);
  digitalWrite(_cs, LOW);
  _spi.transfer16(preamble);
  waitHrdy();
  _spi.transfer16(word);
  digitalWrite(_cs, HIGH);
  _spi.endTransaction();
}

uint16_t IT8951::readData() {
  uint16_t v;
  readMulti(&v, 1);
  return v;
}

void IT8951::readMulti(uint16_t* out, size_t n) {
  waitHrdy();
  _spi.beginTransaction(_rd);
  digitalWrite(_cs, LOW);
  _spi.transfer16(0x1000);
  waitHrdy();
  _spi.transfer16(0);  // dummy word
  waitHrdy();
  for (size_t i = 0; i < n; i++) out[i] = _spi.transfer16(0);
  digitalWrite(_cs, HIGH);
  _spi.endTransaction();
}

void IT8951::writeArgs(uint16_t cmd, const uint16_t* args, size_t n) {
  writeCommand(cmd);
  for (size_t i = 0; i < n; i++) writeData(args[i]);
}

uint16_t IT8951::readReg(uint16_t addr) {
  writeCommand(CMD_REG_RD);
  writeData(addr);
  return readData();
}

void IT8951::writeReg(uint16_t addr, uint16_t value) {
  writeCommand(CMD_REG_WR);
  writeData(addr);
  writeData(value);
}

uint16_t IT8951::getVCOM() {
  writeCommand(CMD_VCOM);
  writeData(0x0000);
  return readData();
}

void IT8951::setVCOM(uint16_t mv) {
  writeCommand(CMD_VCOM);
  writeData(0x0001);
  writeData(mv);
}

bool IT8951::wake() {
  writeCommand(CMD_SYS_RUN);
  return !_timedOut;
}

bool IT8951::standby() {
  writeCommand(CMD_STANDBY);
  return !_timedOut;
}

bool IT8951::sleep() {
  writeCommand(CMD_SLEEP);
  return !_timedOut;
}

bool IT8951::displayBusy() { return readReg(REG_LUTAFSR) != 0; }

bool IT8951::waitDisplayReady(uint32_t timeoutMs) {
  uint32_t t0 = millis();
  while (readReg(REG_LUTAFSR) != 0) {
    if (_timedOut || millis() - t0 > timeoutMs) {
      _timedOut = true;
      return false;
    }
  }
  return !_timedOut;
}

void IT8951::setInk(bool oneIsBlack) {
  // A 1 bit takes BGVR's low byte, a 0 bit the high byte (derived from
  // Waveshare's BGVR = 0x00F0 with WHITE drawn as 1 bits).
  _bgvr = oneIsBlack ? 0xF000 : 0x00F0;
  if (_1bppOn) writeReg(REG_BGVR, _bgvr);
}

void IT8951::set1bppMode(bool on) {
  uint16_t r = readReg(REG_UP1SR + 2);
  writeReg(REG_UP1SR + 2, on ? (r | (1 << 2)) : (r & ~(1 << 2)));
  if (on) writeReg(REG_BGVR, _bgvr);
  _1bppOn = on;
}

void IT8951::setKeep1bpp(bool on) {
  _keep1bpp = on;
  waitDisplayReady();
  set1bppMode(on);
}

bool IT8951::load1bpp(const uint8_t* buf, uint16_t stride, uint16_t x, uint16_t y,
                      uint16_t w, uint16_t h) {
  if (x % _xAlign || w % _xAlign) return false;
  if (!waitDisplayReady()) return false;

  writeReg(REG_LISAR + 2, uint16_t(_info.bufferAddr >> 16));
  writeReg(REG_LISAR, uint16_t(_info.bufferAddr & 0xFFFF));

  // 1bpp is loaded as 8bpp with 8 pixels per "pixel": x and w are in bytes.
  const uint16_t args[5] = {
      uint16_t((LDIMG_L_ENDIAN << 8) | (LDIMG_8BPP << 4) | ROTATE_0),
      uint16_t(x / 8), y, uint16_t(w / 8), h};
  writeArgs(CMD_LD_IMG_AREA, args, 5);

  const size_t rowBytes = w / 8;
  const size_t rowsPerChunk = CHUNK_BYTES / rowBytes;
  const uint8_t* src = buf + size_t(y) * stride + x / 8;

  waitHrdy();
  _spi.beginTransaction(_wr);
  digitalWrite(_cs, LOW);
  _spi.transfer16(0x0000);  // write-data preamble, then one burst
  waitHrdy();
  for (uint16_t row = 0; row < h;) {
    size_t n = 0;
    for (size_t r = 0; r < rowsPerChunk && row < h; r++, row++, src += stride) {
      // Each word goes out high byte first; with a little-endian load the
      // buffer's second byte is the high byte (packing bit 0).
      const bool swap = _packing & 1, rev = _packing & 2;
      for (size_t i = 0; i < rowBytes; i += 2) {
        uint8_t a = src[i], b = src[i + 1];
        if (rev) {
          a = REV.v[a];
          b = REV.v[b];
        }
        chunk[n++] = swap ? b : a;
        chunk[n++] = swap ? a : b;
      }
    }
    _spi.writeBytes(chunk, n);
  }
  digitalWrite(_cs, HIGH);
  _spi.endTransaction();

  writeCommand(CMD_LD_IMG_END);
  return !_timedOut;
}

bool IT8951::refresh1bpp(uint16_t x, uint16_t y, uint16_t w, uint16_t h, uint8_t mode) {
  if (!waitDisplayReady()) return false;
  if (!_1bppOn) set1bppMode(true);
  const uint16_t args[5] = {x, y, w, h, mode};
  writeArgs(CMD_DPY_AREA, args, 5);
  if (_keep1bpp) return !_timedOut;

  bool ok = waitDisplayReady();
  set1bppMode(false);
  return ok && !_timedOut;
}
