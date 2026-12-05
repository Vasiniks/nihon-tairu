// Nihon no Tairu (StepTile) + e-paper: one firmware that counts footsteps on two generator
// tiles and shows the counts on the 6" IT8951 e-paper.
//
// Core 0: the 1 kHz tile sampler (src/Tiles.cpp) and the serial task below,
// which owns the dashboard's serial contract (115200, newline-terminated):
//   HELLO,nihon-no-tairu,<version>                        at boot and after reset
//   STEP,<total>,<peak_v>,<energy_mJ>,<A|B>               each step
//   S,<countA>,<countB>,<energyA_mJ>,<energyB_mJ>,<uptime_s>   every 1 s
//   V,<millis>,<voltsA>,<voltsB>                          50 Hz while streaming (max of each 20 ms)
// Line commands: v1 / v0 stream on/off, simA / simB fake a step, reset,
//   thr <volts>, lock <ms>, leds <n>, ? (settings), diag (tile wiring check).
// Core 1 (loop): the e-paper. By default the street sign (src/StreetSign.cpp,
// designed in dashboard/sign.html): steps of the combined channel (max of A and
// B, 7 V threshold), power over the last minute and energy collected. Serial `l`
// switches to the bench screen (src/LiveScreen.cpp): big voltage number, steps,
// last peak and a 10 s voltage graph. Checked every second and right after each
// counted step, with partial fast (A2) refreshes; they block, but only this core. Every other line is the
// e-paper bring-up/benchmark console (type h); none of its output starts with
// STEP, / S, / V, / HELLO,.

#include <Arduino.h>
#include <SPI.h>
#include <Fonts/FreeSansBold24pt7b.h>
#include "IT8951.h"
#include "Screen.h"
#include "SignDemo.h"
#include "Tiles.h"
#include "LiveScreen.h"
#include "StreetSign.h"
#include "config.h"

#define FW_VERSION "2.3.0"

using namespace it8951;

// Console for the e-paper task: buffers a whole line and writes it in one
// call, so a line from the serial task can never land in the middle of it.
class LinePrint : public Print {
 public:
  size_t write(uint8_t c) override {
    _buf[_n++] = c;
    if (c == '\n' || _n == sizeof(_buf)) {
      if (!mute) Serial.write(_buf, _n);
      _n = 0;
    }
    return 1;
  }
  using Print::write;
  bool mute = false;  // swallow output (quiet background e-paper retries)

 private:
  uint8_t _buf[200];
  size_t _n = 0;
};
LinePrint Con;

IT8951 epd(SPI, PIN_CS, PIN_RST, PIN_HRDY);
Screen screen(epd);
sign::Data signData;
bool ready = false;
bool autoDemo = false;
bool inkOneIsBlack = true;
uint32_t lastAuto = 0;
uint32_t shownSteps = UINT32_MAX;  // combined step count last drawn on the e-paper
uint32_t lastLiveDraw = 0;         // millis() of the last live redraw
bool benchView = false;            // false: the street sign; true: the volts bench screen (serial l)
streetsign::Text shownText;        // the sign's numbers as last drawn
bool textValid = false;            // shownText is what the panel shows
uint32_t lastEnergySample = 0;     // the sign's power: energy sampled once a second
void invalidate() {                // the next check redraws the screen
  shownSteps = UINT32_MAX;
  textValid = false;
}
uint32_t lastGraphMs = 0;          // newest graph point at the last redraw
constexpr uint32_t LIVE_REDRAW_MS = 1000;
tiles::Live liveData;              // 2 KB: keep it off the loop task's stack
uint32_t lastRetry = 0;            // e-paper not found: retry quietly every RETRY_MS
constexpr uint32_t RETRY_MS = 20000;
uint8_t drawFailures = 0;          // consecutive failed tile redraws
QueueHandle_t consoleLines;        // e-paper console lines, serial task -> loop
constexpr size_t CMD_LEN = 48;

// ---- helpers ----------------------------------------------------------------

void printStats(const char* label) {
  const Screen::Stats& s = screen.lastStats();
  Con.printf("%s: mode %u, %u rect(s), %lu px, load %.1f ms, refresh %.1f ms, total %.1f ms%s%s\n",
                label, s.mode, s.rects, (unsigned long)s.pixels, s.loadUs / 1000.0, s.refreshUs / 1000.0,
                (s.loadUs + s.refreshUs) / 1000.0, s.clean ? " [full clean]" : "", s.ok ? "" : " [ERROR]");
  if (s.cleanRects)
    Con.printf("  + cleaned %u area(s) with GC16 in %.1f ms\n", s.cleanRects, s.cleanUs / 1000.0);
}

void printInfo() {
  const IT8951Info& i = epd.info();
  Con.printf("Panel %u x %u, usable %u x %u\n", i.width, i.height, screen.width(), screen.height());
  Con.printf("Image buffer 0x%08lX, FW \"%s\", LUT \"%s\"\n", (unsigned long)i.bufferAddr, i.fw, i.lut);
  Con.printf("VCOM %u mV (want %u), A2 mode %u, x align %u\n", epd.getVCOM(), PANEL_VCOM_MV, epd.a2Mode(),
                epd.xAlign());
  Con.printf("SPI write %.2f MHz, read %.2f MHz, keep1bpp %s, fast mode %u\n", epd.writeHz() / 1e6,
                epd.readHz() / 1e6, epd.keep1bpp() ? "on" : "off", screen.fastMode());
  Con.printf("PSRAM %s (%lu free), heap %lu free, diffing %s\n", psramFound() ? "yes" : "no",
                (unsigned long)ESP.getFreePsram(), (unsigned long)ESP.getFreeHeap(),
                screen.hasShadow() ? "on" : "off (every update is full screen)");
  Con.printf("Pins: SCK %d MISO %d MOSI %d CS %d RST %d HRDY %d\n", PIN_SCK, PIN_MISO, PIN_MOSI, PIN_CS,
                PIN_RST, PIN_HRDY);
}

void help() {
  Con.println(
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
      "  d        redraw the screen (street sign, or the bench screen after l)\n"
      "  l        switch between the street sign and the bench screen (volts graph)\n"
      "  e        old demo sign (simulated data)\n"
      "  +        fake a step (alternating tiles)\n"
      "  a        toggle auto demo (fake step every 2 s)\n"
      "  z / u    IT8951 sleep / wake\n"
      "Tiles: v1 / v0 stream volts, simA / simB fake a step, reset,\n"
      "  thr <volts>, lock <ms>, leds <n>, ? settings, diag wiring check\n");
}

// Before any SPI traffic: does HRDY go high after a reset? If not, the problem
// is power, RST, the HRDY wire or the interface switch, not MOSI/MISO.
// Returns true if HRDY is actually being driven by the controller.
bool hrdyCheck() {
  pinMode(PIN_RST, OUTPUT);
  pinMode(PIN_HRDY, INPUT);
  digitalWrite(PIN_RST, LOW);
  delay(10);
  Con.printf("HRDY during reset: %d\n", digitalRead(PIN_HRDY));
  digitalWrite(PIN_RST, HIGH);
  uint32_t t0 = millis();
  while (digitalRead(PIN_HRDY) == LOW && millis() - t0 < 5000) {}
  bool wentHigh = digitalRead(PIN_HRDY);
  if (wentHigh) Con.printf("HRDY went high %lu ms after reset (controller alive)\n", millis() - t0);
  else Con.println("HRDY stayed low for 5 s after reset (controller not running or HRDY not wired to this pin)");

  if (wentHigh) return true;

  // A floating pin follows the internal pull; a driven one doesn't.
  pinMode(PIN_HRDY, INPUT_PULLUP);
  delay(5);
  int up = digitalRead(PIN_HRDY);
  pinMode(PIN_HRDY, INPUT_PULLDOWN);
  delay(5);
  int down = digitalRead(PIN_HRDY);
  pinMode(PIN_HRDY, INPUT);
  Con.printf("HRDY pin with pull-up: %d, pull-down: %d -> %s\n", up, down,
                up && !down ? "nothing driving it (wire not connected?)"
                            : (!up && !down ? "held LOW by something (controller busy/unpowered?)" : "held HIGH"));
  return false;
}

// Looks for a pin being driven HIGH against the internal pull-down. HRDY is
// driven high while the IT8951 is idle, so this finds where its wire landed.
void scanDrivenPins() {
  const int8_t pins[] = {3, 4, 5, 6, 7, 8, 14, 15, 16, 17, 18, 21, 38, 39, 40, 41, 42, 45, 46, 47, 48};
  Con.print("Pins driven HIGH (pull-down on):");
  bool any = false;
  for (int8_t p : pins) {
    pinMode(p, INPUT_PULLDOWN);
    delay(2);
    if (digitalRead(p)) {
      Con.printf(" %d", p);
      any = true;
    }
    pinMode(p, INPUT);
  }
  Con.println(any ? "" : " none");
}

bool connect() {
  if (hrdyCheck()) {
    epd.setUseHrdy(true);
  } else {
    scanDrivenPins();
    Con.println("HRDY not usable: falling back to fixed delays (slower, but works without the wire).");
    epd.setUseHrdy(false);
  }
  SPI.begin(PIN_SCK, PIN_MISO, PIN_MOSI, -1);
  Con.println("Resetting IT8951...");
  if (!epd.begin(SPI_WRITE_HZ_DEFAULT, SPI_READ_HZ_DEFAULT, PANEL_VCOM_MV)) {
    const IT8951Info& i = epd.info();
    Con.printf("No sane answer from the IT8951 (size %u x %u, timeout %s, HRDY reads %d).\n", i.width,
                  i.height, epd.timedOut() ? "yes" : "no", digitalRead(PIN_HRDY));
    Con.println(
        "Check: HAT on 5V and GND shared; pin map (env main vs alt_wiring);\n"
        "MISO/MOSI swapped (the old project hit exactly this); HAT interface switch set to SPI.\n"
        "Type i to retry after fixing.");
    return false;
  }
  if (!screen.begin()) {
    Con.println("Canvas allocation failed (no PSRAM?).");
    return false;
  }
  printStats("Initial clear");
  screen.setFastMode(epd.a2Mode());  // fastest clean black/white mode for the scrolling graph; m1 = DU
  return true;
}

void drawSign() {
  sign::draw(screen.gfx(), signData);
  screen.update();
  printStats("Sign");
}

// Draws the live screen; only the changed rows/columns refresh (fast mode).
void drawLive() {
  tiles::live(liveData);
  // Big number: the highest v since the previous redraw.
  uint32_t fresh = (liveData.newestMs - lastGraphMs) / tiles::GRAPH_DT_MS;
  if (lastGraphMs == 0 || fresh > uint32_t(tiles::GRAPH_N)) fresh = tiles::GRAPH_N;
  if (fresh == 0) fresh = 1;
  float bigV = 0;
  for (uint32_t k = tiles::GRAPH_N - fresh; k < uint32_t(tiles::GRAPH_N); k++) bigV = max(bigV, liveData.graph[k]);
  lastGraphMs = liveData.newestMs;
  shownSteps = liveData.steps;
  lastLiveDraw = millis();
  livescreen::draw(screen.gfx(), liveData, bigV);
  screen.update();
}

// Draws the street sign; with force false only when a shown number changed.
// Returns whether it pushed anything to the panel.
bool drawStreet(bool force) {
  streetsign::Data d;
  d.steps = tiles::combinedSteps();
  d.powerMW = streetsign::powerMW(millis());
  d.energyMJ = tiles::snapshot().totalEnergyMJ();
  streetsign::Text t = streetsign::format(d);
  shownSteps = d.steps;
  lastLiveDraw = millis();
  if (!force && textValid && t == shownText) return false;
  streetsign::draw(screen.gfx(), t);
  screen.update();
  shownText = t;
  textValid = true;
  return true;
}

// Redraws whichever screen is selected.
void drawScreen() {
  if (benchView) drawLive();
  else drawStreet(true);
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
    Con.printf("SPI,%.2f,read=%s,write=%s%s\n", m, readOk ? "ok" : "FAIL", writeOk ? "ok" : "FAIL",
                  epd.timedOut() ? ",timeout" : "");
  }
  epd.setSpeed(oldW, oldR);
  epd.clearError();
  Con.println("Restored previous clocks. Use f/r to pick new ones, then p to check the image.");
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
  Con.printf("BENCH,%.2f,%u,%u,%u,%.1f,%.1f,%.2f%s\n", epd.writeHz() / 1e6, mode, w, h, l, f,
                1000.0 / (l + f), ok ? "" : ",ERROR");
}

void timingBench() {
  struct Size { uint16_t w, h; };
  const Size sizes[] = {{screen.width(), screen.height()}, {704, 536}, {320, 160}, {64, 64}};
  const uint8_t modes[] = {MODE_DU, MODE_GC16, MODE_GL16, epd.a2Mode()};
  screen.gfx().fillScreen(0);
  screen.updateFull(MODE_GC16);
  Con.println("BENCH,spi_mhz,mode,w,h,load_ms,refresh_ms,max_fps");
  for (uint8_t m : modes)
    for (const Size& s : sizes) benchArea(s.w, s.h, m, s.w == screen.width() ? 2 : 4);
  screen.gfx().fillScreen(0);
  screen.updateFull(MODE_GC16);
  Con.println("Done. refresh_ms is the waveform time with keep1bpp off (blocking).");
}

void modeSweep() {
  Con.println("MODE,n,load_ms,refresh_ms  (watch the top-left block; note which modes flash or do nothing)");
  for (uint8_t m = 0; m < 8; m++) {
    epd.clearError();
    benchArea(256, 128, m, 2);
    Con.printf("MODE,%u done%s\n", m, epd.timedOut() ? " (timeout)" : "");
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
  Con.printf("Ghost test: 20 fast updates (mode %u) in %lu ms. Inspect the trail, then c to clean.\n",
                screen.fastMode(), (unsigned long)(millis() - t0));
}

void stepDemo() { tiles::fakeStep(-1); }  // the loop redraws when the count changes

// ---- serial task (core 0): the dashboard's serial contract ---------------

void printSettings() {
  tiles::Snapshot s = tiles::snapshot();
  Serial.printf("# Nihon no Tairu " FW_VERSION ": threshold %.2f V, lockout %lu ms, LEDs/tile %d, count A %lu B %lu; "
                "tile A on GPIO%d, tile B on GPIO%d; display %s\n",
                tiles::threshold(), (unsigned long)tiles::lockout(), tiles::leds(), (unsigned long)s.t[0].count,
                (unsigned long)s.t[1].count, tiles::PIN[0], tiles::PIN[1], ready ? "connected" : "not connected");
}

// Tile commands are handled here, so they work while the e-paper is busy.
// Returns false for anything else (an e-paper console command).
bool tileCommand(const String& line) {
  if (line == "v1") { tiles::setStreaming(true); return true; }
  if (line == "v0") { tiles::setStreaming(false); return true; }
  if (line == "simA") { tiles::fakeStep(0); return true; }
  if (line == "simB") { tiles::fakeStep(1); return true; }
  if (line == "reset") {
    tiles::reset();
    Serial.printf("HELLO,nihon-no-tairu," FW_VERSION "\n");  // tells a USB dashboard to reset too
    Serial.printf("# reset\n");
    return true;
  }
  if (line == "?") { printSettings(); return true; }
  if (line == "diag") { tiles::diag(Serial); return true; }
  if (line.startsWith("thr ")) {
    float v = line.substring(4).toFloat();
    if (v > 0.05f) tiles::setThreshold(v);
    printSettings();
    return true;
  }
  if (line.startsWith("lock ")) {
    long ms = line.substring(5).toInt();
    if (ms >= 150) tiles::setLockout(ms);
    printSettings();
    return true;
  }
  if (line.startsWith("leds ")) {
    long n = line.substring(5).toInt();
    if (n >= 0) tiles::setLeds(n);
    printSettings();
    return true;
  }
  return false;
}

void serialTask(void*) {
  String line;
  uint32_t lastS = millis(), lastSave = millis();
  for (;;) {
    while (Serial.available()) {
      char ch = Serial.read();
      if (ch == '\r' || ch == '\n') {
        line.trim();
        if (line.length() && !tileCommand(line)) {
          char buf[CMD_LEN] = {};
          strncpy(buf, line.c_str(), CMD_LEN - 1);
          if (xQueueSend(consoleLines, buf, 0) != pdTRUE) Serial.printf("# e-paper busy; command dropped\n");
        }
        line = "";
      } else if (line.length() < CMD_LEN - 1) {
        line += ch;
      }
    }

    tiles::Step st;
    while (tiles::popStep(st))
      Serial.printf("STEP,%lu,%.2f,%.3f,%s\n", (unsigned long)st.total, st.peak, st.energy, tiles::ID[st.tile]);

    tiles::Volts v;
    while (tiles::popVolts(v)) Serial.printf("V,%lu,%.2f,%.2f\n", (unsigned long)v.ms, v.v[0], v.v[1]);

    uint32_t now = millis();
    if (now - lastS >= 1000) {
      lastS += 1000;
      if (now - lastS >= 1000) lastS = now;  // don't burst after a stall
      tiles::Snapshot s = tiles::snapshot();
      Serial.printf("S,%lu,%lu,%.3f,%.3f,%lu\n", (unsigned long)s.t[0].count, (unsigned long)s.t[1].count,
                    s.t[0].totalEnergyMJ, s.t[1].totalEnergyMJ, (unsigned long)(now / 1000));
    }
    if (now - lastSave >= 5000) {  // keep the counts across reboots
      lastSave = now;
      tiles::saveIfChanged();
    }
    vTaskDelay(pdMS_TO_TICKS(5));
  }
}

// ---- e-paper console (loop, core 1) ---------------------------------------

void handle(const String& line) {
  if (line.isEmpty()) return;
  char c = line[0];
  float arg = line.substring(1).toFloat();

  if (c == 'h') return help();
  if (c == '+') return stepDemo();
  if (c == 'a') {
    autoDemo = !autoDemo;
    Con.printf("Auto demo %s\n", autoDemo ? "on" : "off");
    return;
  }
  if (c == 'i') {
    if (!ready) {
      ready = connect();
      invalidate();  // redraw the screen
    }
    if (ready) printInfo();
    return;
  }
  if (!ready) {
    Con.println("Display not connected; type i to retry.");
    return;
  }
  switch (c) {
    case 'w': screen.gfx().fillScreen(0); screen.updateFull(MODE_INIT); printStats("White"); break;
    case 'p': testPattern(); break;
    case 'v':
      inkOneIsBlack = !inkOneIsBlack;
      epd.setInk(inkOneIsBlack);
      Con.printf("Ink: 1 bit = %s. Type p to check.\n", inkOneIsBlack ? "black" : "white");
      break;
    case 'x':
      epd.setPacking(epd.packing() + 1);
      Con.printf("Packing %u (swap bytes %s, reverse bits %s). Redrawing.\n", epd.packing(),
                 epd.packing() & 1 ? "yes" : "no", epd.packing() & 2 ? "yes" : "no");
      drawScreen();
      screen.updateFull(MODE_GC16);
      printStats("Full");
      break;
    case 's': spiSweep(); break;
    case 'f': if (arg > 0) epd.setSpeed(arg * 1e6, epd.readHz()); printInfo(); break;
    case 'r': if (arg > 0) epd.setSpeed(epd.writeHz(), arg * 1e6); printInfo(); break;
    case 't': timingBench(); break;
    case 'o': modeSweep(); break;
    case 'g': ghostTest(); break;
    case 'c': screen.updateFull(MODE_GC16); printStats("Clean"); break;
    case 'm': screen.setFastMode(uint8_t(arg)); Con.printf("Fast mode = %u\n", screen.fastMode()); break;
    case 'n': screen.setCleanEvery(uint16_t(arg)); Con.printf("Clean every %u fast updates\n", uint16_t(arg)); break;
    case 'k': epd.setKeep1bpp(!epd.keep1bpp()); Con.printf("keep1bpp %s\n", epd.keep1bpp() ? "on" : "off"); break;
    case 'd': drawScreen(); printStats(benchView ? "Bench" : "Street sign"); break;
    case 'l':
      benchView = !benchView;
      Con.printf("Screen: %s\n", benchView ? "bench (volts graph)" : "street sign");
      screen.requestClean();  // every pixel changes: clean the touched areas right after
      drawScreen();
      printStats(benchView ? "Bench" : "Street sign");
      break;
    case 'e': drawSign(); textValid = false; break;
    case 'z': Con.println(epd.sleep() ? "IT8951 asleep" : "sleep timed out"); break;
    case 'u':
      if (epd.wake()) {
        Con.println("IT8951 awake");
      } else {
        Con.println("Wake timed out; hard reset (panel will be cleared)");
        ready = connect();
        invalidate();
      }
      break;
    default: Con.println("Unknown command; h for help.");
  }
  if (epd.timedOut()) {
    Con.println("Warning: HRDY timeout during that command.");
    epd.clearError();
  }
}

void setup() {
  Serial.begin(115200);
  delay(300);
  consoleLines = xQueueCreate(4, CMD_LEN);
  tiles::begin();  // the sampler starts counting right away, display or not
  Serial.println();
  Serial.printf("HELLO,nihon-no-tairu," FW_VERSION "\n");
  printSettings();
  xTaskCreatePinnedToCore(serialTask, "serial", 4096, nullptr, 2, nullptr, 0);

  Con.println("== Nihon no Tairu e-paper (IT8951, 6\" HD) ==");
  randomSeed(esp_random());
  sign::seed(signData);
  ready = connect();
  lastRetry = millis();
  if (ready) printInfo();
  help();
}

void loop() {
  char buf[CMD_LEN];
  if (xQueueReceive(consoleLines, buf, pdMS_TO_TICKS(20)) == pdTRUE) handle(String(buf));

  if (autoDemo && millis() - lastAuto > 2000) {
    lastAuto = millis();
    stepDemo();
  }
  // The sign's power: energy once a second, display or not.
  if (millis() - lastEnergySample >= 1000) {
    lastEnergySample = millis();
    streetsign::sampleEnergy(lastEnergySample, tiles::snapshot().totalEnergyMJ());
  }
  // Check every second and right after each counted step. The street sign only
  // pushes when a shown number changed; the bench screen always (its graph scrolls).
  if (ready && (millis() - lastLiveDraw >= LIVE_REDRAW_MS || tiles::combinedSteps() != shownSteps)) {
    bool drew = true;
    if (benchView) drawLive();
    else drew = drawStreet(false);
    bool failed = drew && (epd.timedOut() || !screen.lastStats().ok);
    if (failed) {
      Con.println("Warning: e-paper timeout while drawing the live screen.");
      epd.clearError();
      if (++drawFailures >= 3) {  // controller gone (wire knocked out?): look for it again
        Con.println("# e-paper stopped answering; will retry every 20 s");
        ready = false;
        lastRetry = millis();
      }
    } else {
      drawFailures = 0;
    }
  }

  // Display missing: retry quietly (a re-seated wire recovers without a reboot).
  if (!ready && millis() - lastRetry >= RETRY_MS) {
    lastRetry = millis();
    Con.mute = true;
    ready = connect();
    Con.mute = false;
    if (ready) {
      Con.println("# e-paper found on retry");
      printInfo();
      invalidate();
      drawFailures = 0;
    } else {
      const IT8951Info& i = epd.info();
      Con.printf("# e-paper retry: not found (HRDY %s, size %u x %u); next try in 20 s, or type i for the full report\n",
                 epd.useHrdy() ? "ok" : "not driven", i.width, i.height);
    }
  }
}
