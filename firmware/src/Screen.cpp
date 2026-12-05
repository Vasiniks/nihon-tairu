#include "Screen.h"
#include "config.h"

bool Screen::begin() {
  if (!_canvas) {
    _w = _epd.width() & ~(_epd.xAlign() - 1);
    _h = _epd.height();
    _stride = (_w + 7) / 8;
    _canvas = new GFXcanvas1(_w, _h);
    if (!_canvas->getBuffer()) return false;
    if (psramFound()) _shadow = static_cast<uint8_t*>(ps_malloc(size_t(_stride) * _h));
  }
  _cleanEvery = FAST_UPDATES_BEFORE_CLEAN;
  _canvas->fillScreen(0);
  return updateFull(it8951::MODE_INIT);
}

bool Screen::pushRect(uint16_t x, uint16_t y, uint16_t w, uint16_t h, uint8_t mode) {
  uint32_t t0 = micros();
  bool ok = _epd.load1bpp(_canvas->getBuffer(), _stride, x, y, w, h);
  uint32_t t1 = micros();
  ok = ok && _epd.refresh1bpp(x, y, w, h, mode);
  uint32_t t2 = micros();

  _stats.rects++;
  _stats.pixels += uint32_t(w) * h;
  _stats.loadUs += t1 - t0;
  _stats.refreshUs += t2 - t1;
  _stats.ok = _stats.ok && ok;
  return ok;
}

void Screen::syncShadow(uint16_t y, uint16_t h) {
  if (_shadow) memcpy(_shadow + size_t(y) * _stride, _canvas->getBuffer() + size_t(y) * _stride, size_t(_stride) * h);
}

bool Screen::updateFull(uint8_t mode) {
  _stats = Stats();
  _stats.mode = mode;
  bool ok = pushRect(0, 0, _w, _h, mode);
  syncShadow(0, _h);
  if (mode == it8951::MODE_GC16 || mode == it8951::MODE_INIT) {
    _fastCount = 0;
    _stats.clean = true;
  } else {
    _fastCount++;
  }
  return ok;
}

bool Screen::pushArea(uint16_t x, uint16_t y, uint16_t w, uint16_t h, uint8_t mode) {
  _stats = Stats();
  _stats.mode = mode;
  bool ok = pushRect(x, y, w, h, mode);
  syncShadow(y, h);
  return ok;
}

bool Screen::update() {
  if (_fastCount >= _cleanEvery || !_shadow) {
    return updateFull(_fastCount >= _cleanEvery ? it8951::MODE_GC16 : _fastMode);
  }

  _stats = Stats();
  _stats.mode = _fastMode;
  const uint8_t* cur = _canvas->getBuffer();
  const uint16_t align = _epd.xAlign();

  int runStart = -1, lastDirty = -1;
  uint16_t minB = 0, maxB = 0;

  auto flush = [&]() {
    uint16_t x0 = (minB * 8) & ~(align - 1);
    uint16_t x1 = min<uint16_t>(_w, ((maxB + 1) * 8 + align - 1) & ~(align - 1));
    uint16_t h = lastDirty - runStart + 1;
    pushRect(x0, runStart, x1 - x0, h, _fastMode);
    syncShadow(runStart, h);
  };

  for (int y = 0; y < _h; y++) {
    const uint8_t* a = cur + size_t(y) * _stride;
    const uint8_t* b = _shadow + size_t(y) * _stride;
    if (memcmp(a, b, _stride) == 0) continue;

    uint16_t first = 0, last = _stride - 1;
    while (a[first] == b[first]) first++;
    while (a[last] == b[last]) last--;

    if (runStart >= 0 && y - lastDirty > DIRTY_MERGE_GAP_ROWS) {
      flush();
      runStart = -1;
    }
    if (runStart < 0) {
      runStart = y;
      minB = first;
      maxB = last;
    } else {
      minB = min(minB, first);
      maxB = max(maxB, last);
    }
    lastDirty = y;
  }
  if (runStart >= 0) flush();

  if (_stats.rects > 0) _fastCount++;
  return _stats.ok;
}
