// E-paper bring-up and benchmark console.
//
// Open the serial monitor at 115200 and type `h` for commands. On boot it
// talks to the IT8951, prints what it found, clears the panel and draws the
// sample pedestrian sign. Benchmark lines start with BENCH/SPI/MODE so the
// log can be pasted back and parsed.

#include <Arduino.h>
#include <SPI.h>
#include <Fonts/FreeSansBold24pt7b.h>
#include "IT8951.h"
#include "Screen.h"
#include "SignDemo.h"
#include "config.h"

using namespace it8951;

IT8951 epd(SPI, PIN_CS, PIN_RST, PIN_HRDY);
Screen screen(epd);
sign::Data signData;
bool ready = false;
bool autoDemo = false;
bool inkOneIsBlack = true;
uint32_t lastAuto = 0;

// ---- helpers ----------------------------------------------------------------

void printStats(const char* label) {
  const Screen::Stats& s = screen.lastStats();
  Serial.printf("%s: mode %u, %u rect(s), %lu px, load %.1f ms, refresh %.1f ms, total %.1f ms%s%s\n",
                label, s.mode, s.rects, (unsigned long)s.pixels, s.loadUs / 1000.0, s.refreshUs / 1000.0,
                (s.loadUs + s.refreshUs) / 1000.0, s.clean ? " [full clean]" : "", s.ok ? "" : " [ERROR]");
  if (s.cleanRects)
    Serial.printf("  + cleaned %u area(s) with GC16 in %.1f ms\n", s.cleanRects, s.cleanUs / 1000.0);
}

void printInfo() {
  const IT8951Info& i = epd.info();
  Serial.printf("Panel %u x %u, usable %u x %u\n", i.width, i.height, screen.width(), screen.height());
  Serial.printf("Image buffer 0x%08lX, FW \"%s\", LUT \"%s\"\n", (unsigned long)i.bufferAddr, i.fw, i.lut);
  Serial.printf("VCOM %u mV (want %u), A2 mode %u, x align %u\n", epd.getVCOM(), PANEL_VCOM_MV, epd.a2Mode(),
                epd.xAlign());
  Serial.printf("SPI write %.2f MHz, read %.2f MHz, keep1bpp %s, fast mode %u\n", epd.writeHz() / 1e6,
                epd.readHz() / 1e6, epd.keep1bpp() ? "on" : "off", screen.fastMode());
  Serial.printf("PSRAM %s (%lu free), heap %lu free, diffing %s\n", psramFound() ? "yes" : "no",
                (unsigned long)ESP.getFreePsram(), (unsigned long)ESP.getFreeHeap(),
                screen.hasShadow() ? "on" : "off (every update is full screen)");
  Serial.printf("Pins: SCK %d MISO %d MOSI %d CS %d RST %d HRDY %d\n", PIN_SCK, PIN_MISO, PIN_MOSI, PIN_CS,
                PIN_RST, PIN_HRDY);
}

void help() {
  Serial.println(
      "\nCommands (then Enter):\n"
      "  h        this help\n"
      "  i        controller / board info\n"
      "  w        clear to white (INIT, flashes)\n"
      "  p        polarity + orientation test pattern\n"
      "  v        swap ink polarity (if p looked inverted)\n"
      "  x        cycle pixel packing (if text looks jagged/mirrored)\n"
      "  s        SPI clock sweep (register read/write checks)\n"
      "  f<MHz>   set SPI write clock, e.g. f20\n"
      "  r<MHz>   set SPI read clock, e.g. r10\n"
      "  t        refresh timing benchmark (modes x area sizes)\n"
      "  o        waveform mode sweep 0-7 on a small area\n"
      "  g        ghosting test (moving block in fast mode)\n"
      "  c        clean: full GC16 redraw\n"
      "  m<n>     set fast-update mode number (DU=1, A2=see i)\n"
      "  n<n>     fast updates between automatic clean passes\n"
      "  k        toggle keep-1bpp (non-blocking refresh, experimental)\n"
      "  d        draw demo sign\n"
      "  +        simulate footsteps and update the sign\n"
      "  a        toggle auto demo (steps every 2 s)\n"
      "  z / u    IT8951 sleep / wake\n");
}

// Before any SPI traffic: does HRDY go high after a reset? If not, the problem
// is power, RST, the HRDY wire or the interface switch, not MOSI/MISO.
// Returns true if HRDY is actually being driven by the controller.
bool hrdyCheck() {
  pinMode(PIN_RST, OUTPUT);
  pinMode(PIN_HRDY, INPUT);
  digitalWrite(PIN_RST, LOW);
  delay(10);
  Serial.printf("HRDY during reset: %d\n", digitalRead(PIN_HRDY));
  digitalWrite(PIN_RST, HIGH);
  uint32_t t0 = millis();
  while (digitalRead(PIN_HRDY) == LOW && millis() - t0 < 5000) {}
  bool wentHigh = digitalRead(PIN_HRDY);
  if (wentHigh) Serial.printf("HRDY went high %lu ms after reset (controller alive)\n", millis() - t0);
  else Serial.println("HRDY stayed low for 5 s after reset (controller not running or HRDY not wired to this pin)");

  if (wentHigh) return true;

  // A floating pin follows the internal pull; a driven one doesn't.
  pinMode(PIN_HRDY, INPUT_PULLUP);
  delay(5);
  int up = digitalRead(PIN_HRDY);
  pinMode(PIN_HRDY, INPUT_PULLDOWN);
  delay(5);
  int down = digitalRead(PIN_HRDY);
  pinMode(PIN_HRDY, INPUT);
  Serial.printf("HRDY pin with pull-up: %d, pull-down: %d -> %s\n", up, down,
                up && !down ? "nothing driving it (wire not connected?)"
                            : (!up && !down ? "held LOW by something (controller busy/unpowered?)" : "held HIGH"));
  return false;
}

// Looks for a pin being driven HIGH against the internal pull-down. HRDY is
// driven high while the IT8951 is idle, so this finds where its wire landed.
void scanDrivenPins() {
  const int8_t pins[] = {1, 2, 3, 4, 5, 6, 7, 8, 14, 15, 16, 17, 18, 21, 38, 39, 40, 41, 42, 45, 46, 47, 48};
  Serial.print("Pins driven HIGH (pull-down on):");
  bool any = false;
  for (int8_t p : pins) {
    pinMode(p, INPUT_PULLDOWN);
    delay(2);
    if (digitalRead(p)) {
      Serial.printf(" %d", p);
      any = true;
    }
    pinMode(p, INPUT);
  }
  Serial.println(any ? "" : " none");
}

bool connect() {
  if (!hrdyCheck()) {
    scanDrivenPins();
    Serial.println("HRDY not usable: falling back to fixed delays (slower, but works without the wire).");
    epd.setUseHrdy(false);
  }
  SPI.begin(PIN_SCK, PIN_MISO, PIN_MOSI, -1);
  Serial.println("Resetting IT8951...");
  if (!epd.begin(SPI_WRITE_HZ_DEFAULT, SPI_READ_HZ_DEFAULT, PANEL_VCOM_MV)) {
    const IT8951Info& i = epd.info();
    Serial.printf("No sane answer from the IT8951 (size %u x %u, timeout %s, HRDY reads %d).\n", i.width,
                  i.height, epd.timedOut() ? "yes" : "no", digitalRead(PIN_HRDY));
    Serial.println(
        "Check: HAT on 5V and GND shared; pin map (env main vs alt_wiring);\n"
        "MISO/MOSI swapped (the old project hit exactly this); HAT interface switch set to SPI.\n"
        "Type i to retry after fixing.");
    return false;
  }
  if (!screen.begin()) {
    Serial.println("Canvas allocation failed (no PSRAM?).");
    return false;
  }
  printStats("Initial clear");
  return true;
}

void drawSign() {
  sign::draw(screen.gfx(), signData);
  screen.update();
  printStats("Sign");
}

void testPattern() {
  GFXcanvas1& g = screen.gfx();
  g.fillScreen(0);
  g.fillRect(0, 0, 160, 160, 1);
  g.drawRect(0, 0, g.width(), g.height(), 1);
  g.setFont(&FreeSansBold24pt7b);
  g.setTextSize(1);
  g.setTextColor(1);
  g.setCursor(200, 100);
  g.print("TOP LEFT: black square, black text on white");
  g.setCursor(200, 180);
  g.print("If this looks inverted, type v then p");
  for (int i = 0; i < 5; i++) sign::fillDither(g, 200 + i * 140, 260, 120, 120, i);
  for (int x = 0; x < 600; x += 8) g.drawFastVLine(200 + x, 420, 120, 1);  // 1px lines, 8px pitch
  g.setCursor(200, 620);
  g.print("Lines above should be crisp and evenly spaced");
  screen.updateFull(MODE_GC16);
  printStats("Pattern");
}

// Register write/read-back at increasing clocks. Image data integrity at high
// write clocks still needs a visual check (f<MHz> then p).
void spiSweep() {
  const float mhz[] = {4, 8, 10, 13.33, 16, 20, 24, 26.67, 32, 40};
  const uint32_t safeHz = SPI_READ_HZ_DEFAULT;
  const uint32_t oldW = epd.writeHz(), oldR = epd.readHz();
  const uint16_t reg = 0x0208;  // LISAR low word, rewritten before every image load anyway

  for (float m : mhz) {
    uint32_t hz = m * 1e6;
    epd.clearError();
    // Read check: VCOM must come back as what we set
    epd.setSpeed(safeHz, hz);
    bool readOk = true;
    for (int k = 0; k < 20 && readOk; k++) readOk = epd.getVCOM() == PANEL_VCOM_MV;
    // Write check: write at hz, read back at a safe clock
    bool writeOk = true;
    for (int k = 0; k < 20 && writeOk; k++) {
      uint16_t v = 0xA5C3 ^ (k * 0x1111);
      epd.setSpeed(hz, safeHz);
      epd.writeReg(reg, v);
      epd.setSpeed(safeHz, safeHz);
      writeOk = epd.readReg(reg) == v;
    }
    Serial.printf("SPI,%.2f,read=%s,write=%s%s\n", m, readOk ? "ok" : "FAIL", writeOk ? "ok" : "FAIL",
                  epd.timedOut() ? ",timeout" : "");
  }
  epd.setSpeed(oldW, oldR);
  epd.clearError();
  Serial.println("Restored previous clocks. Use f/r to pick new ones, then p to check the image.");
}

// Alternates an area between a pattern and white so every refresh changes pixels.
void benchArea(uint16_t w, uint16_t h, uint8_t mode, int reps) {
  GFXcanvas1& g = screen.gfx();
  uint32_t load = 0, refresh = 0;
  bool ok = true;
  for (int r = 0; r < reps; r++) {
    g.fillRect(0, 0, w, h, 0);
    if (r % 2 == 0) {
      g.fillRect(0, 0, w / 2, h, 1);
      g.drawLine(0, 0, w - 1, h - 1, 1);
    }
    screen.pushArea(0, 0, w, h, mode);
    load += screen.lastStats().loadUs;
    refresh += screen.lastStats().refreshUs;
    ok = ok && screen.lastStats().ok;
  }
  float l = load / 1000.0 / reps, f = refresh / 1000.0 / reps;
  Serial.printf("BENCH,%.2f,%u,%u,%u,%.1f,%.1f,%.2f%s\n", epd.writeHz() / 1e6, mode, w, h, l, f,
                1000.0 / (l + f), ok ? "" : ",ERROR");
}

void timingBench() {
  struct Size { uint16_t w, h; };
  const Size sizes[] = {{screen.width(), screen.height()}, {704, 536}, {320, 160}, {64, 64}};
  const uint8_t modes[] = {MODE_DU, MODE_GC16, MODE_GL16, epd.a2Mode()};
  screen.gfx().fillScreen(0);
  screen.updateFull(MODE_GC16);
  Serial.println("BENCH,spi_mhz,mode,w,h,load_ms,refresh_ms,max_fps");
  for (uint8_t m : modes)
    for (const Size& s : sizes) benchArea(s.w, s.h, m, s.w == screen.width() ? 2 : 4);
  screen.gfx().fillScreen(0);
  screen.updateFull(MODE_GC16);
  Serial.println("Done. refresh_ms is the waveform time with keep1bpp off (blocking).");
}

void modeSweep() {
  Serial.println("MODE,n,load_ms,refresh_ms  (watch the top-left block; note which modes flash or do nothing)");
  for (uint8_t m = 0; m < 8; m++) {
    epd.clearError();
    benchArea(256, 128, m, 2);
    Serial.printf("MODE,%u done%s\n", m, epd.timedOut() ? " (timeout)" : "");
    delay(500);
  }
  screen.gfx().fillScreen(0);
  screen.updateFull(MODE_GC16);
}

void ghostTest() {
  GFXcanvas1& g = screen.gfx();
  g.fillScreen(0);
  screen.updateFull(MODE_GC16);
  uint32_t t0 = millis();
  for (int i = 0; i < 20; i++) {
    g.fillScreen(0);
    g.fillRect(64 + i * 60, 400, 200, 200, 1);
    screen.update();
  }
  Serial.printf("Ghost test: 20 fast updates (mode %u) in %lu ms. Inspect the trail, then c to clean.\n",
                screen.fastMode(), (unsigned long)(millis() - t0));
}

void stepDemo() {
  sign::simulateSteps(signData);
  sign::draw(screen.gfx(), signData);
  screen.update();
  printStats("Steps");
}

// ---- main ---------------------------------------------------------------

void handle(const String& line) {
  if (line.isEmpty()) return;
  char c = line[0];
  float arg = line.substring(1).toFloat();

  if (c == 'h') return help();
  if (c == 'i') {
    if (!ready) ready = connect();
    if (ready) printInfo();
    return;
  }
  if (!ready) {
    Serial.println("Display not connected; type i to retry.");
    return;
  }
  switch (c) {
    case 'w': screen.gfx().fillScreen(0); screen.updateFull(MODE_INIT); printStats("White"); break;
    case 'p': testPattern(); break;
    case 'v':
      inkOneIsBlack = !inkOneIsBlack;
      epd.setInk(inkOneIsBlack);
      Serial.printf("Ink: 1 bit = %s. Type p to check.\n", inkOneIsBlack ? "black" : "white");
      break;
    case 'x':
      epd.setPacking(epd.packing() + 1);
      Serial.printf("Packing %u (swap bytes %s, reverse bits %s). Redrawing sign.\n", epd.packing(),
                    epd.packing() & 1 ? "yes" : "no", epd.packing() & 2 ? "yes" : "no");
      sign::draw(screen.gfx(), signData);
      screen.updateFull(MODE_GC16);
      printStats("Sign");
      break;
    case 's': spiSweep(); break;
    case 'f': if (arg > 0) epd.setSpeed(arg * 1e6, epd.readHz()); printInfo(); break;
    case 'r': if (arg > 0) epd.setSpeed(epd.writeHz(), arg * 1e6); printInfo(); break;
    case 't': timingBench(); break;
    case 'o': modeSweep(); break;
    case 'g': ghostTest(); break;
    case 'c': screen.updateFull(MODE_GC16); printStats("Clean"); break;
    case 'm': screen.setFastMode(uint8_t(arg)); Serial.printf("Fast mode = %u\n", screen.fastMode()); break;
    case 'n': screen.setCleanEvery(uint16_t(arg)); Serial.printf("Clean every %u fast updates\n", uint16_t(arg)); break;
    case 'k': epd.setKeep1bpp(!epd.keep1bpp()); Serial.printf("keep1bpp %s\n", epd.keep1bpp() ? "on" : "off"); break;
    case 'd': drawSign(); break;
    case '+': stepDemo(); break;
    case 'a': autoDemo = !autoDemo; Serial.printf("Auto demo %s\n", autoDemo ? "on" : "off"); break;
    case 'z': Serial.println(epd.sleep() ? "IT8951 asleep" : "sleep timed out"); break;
    case 'u':
      if (epd.wake()) {
        Serial.println("IT8951 awake");
      } else {
        Serial.println("Wake timed out; hard reset (panel will be cleared)");
        ready = connect();
      }
      break;
    default: Serial.println("Unknown command; h for help.");
  }
  if (epd.timedOut()) {
    Serial.println("Warning: HRDY timeout during that command.");
    epd.clearError();
  }
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("\n== E-paper bring-up (IT8951, 6\" HD) ==");
  randomSeed(esp_random());
  sign::seed(signData);
  ready = connect();
  if (ready) {
    printInfo();
    drawSign();
  }
  help();
}

void loop() {
  static String line;
  while (Serial.available()) {
    char ch = Serial.read();
    if (ch == '\r') continue;
    if (ch == '\n') {
      line.trim();
      handle(line);
      line = "";
    } else {
      line += ch;
    }
  }
  if (autoDemo && ready && millis() - lastAuto > 2000) {
    lastAuto = millis();
    stepDemo();
  }
}
