/*
  Nihon no Tairu firmware: Freenove ESP32-S3-WROOM (Arduino core 3.x / 4.x, "ESP32S3 Dev Module").
  TWO tiles, each with its own NEMA17 generator, read by one ESP32-S3.

  - Tile A's generator on GPIO1, tile B's on GPIO2, each through its own 10k/2k divider (x6),
    1000 times a second. Both are ADC1 pins (ADC2 doesn't work while WiFi is on).
  - A step = that tile's voltage crossing THRESHOLD. After a step, new steps on THAT tile are ignored
    for LOCKOUT_MS, so the plate springing back up isn't counted twice. The tiles are independent:
    two people can step on both at once.
  - Hosts WiFi "NihonNoTairu" (open) with a small JSON API at http://192.168.4.1/api/state (both tiles summed, plus a
    per-tile "tiles" list) and /api/cluster (the dashboard's cluster feed: ?cluster=192.168.4.1). It does not host
    the dashboard: dashboard/index.html runs on the laptop and reads this API (?tile=192.168.4.1) or USB serial.
  - USB serial at 115200: "HELLO,nihon-no-tairu,<version>" at boot, then one line per step:
        STEP,<total_count>,<peak_volts>,<energy_mJ>,<tile A|B>
    Lines starting with '#' are human info; the dashboard ignores them.

  Energy estimate per tile: power into that tile's LED branches, from its measured voltage:
      V_led = V - DIODE_DROP (isolation diode);  I = N_LEDS * (V_led - LED_VF) / LED_R;  P = V_led * I
  integrated over time. It's a model, not a measurement; say so in the pitch.

  Serial commands (type in the Serial Monitor, newline at the end):
      s / s 2    fake a step on tile A / tile B            r       reset counts and energy
      t 0.5      step threshold in volts (both tiles)     l 800   lockout after a step, ms
      n 2        LEDs per tile (energy model)              v       stream live volts (V,<A>,<B>) on/off
      ?          show settings
  Settings and the counts survive a reboot.
*/
#include <WiFi.h>
#include <WebServer.h>
#include <Preferences.h>
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR < 3
#define rgbLedWrite neopixelWrite   // core 2.x name for the same call (PlatformIO builds)
#endif

#define FW_VERSION "2.0.1"

// ---- wiring -------------------------------------------------------------------------
const int N_TILES = 2;
const int PIN_GEN[N_TILES] = {1, 2};   // divider outputs (ADC1). Never connect a motor directly!
const char *TILE_ID[N_TILES] = {"A", "B"};
const int PIN_RGB = 48;                // Freenove ESP32-S3 on-board RGB LED; set to -1 to disable
const float DIVIDER = 6.0f;            // (10k + 2k) / 2k

// ---- detection ----------------------------------------------------------------------
float thresholdV = 0.5f;          // generator volts that count as a step (a gentle step only reaches ~0.9 V)
uint32_t lockoutMs = 800;         // ignore new triggers on a tile this long after its last step
const uint32_t PEAK_WINDOW_MS = 150;   // a step's peak/energy is measured over this window

// ---- energy model -------------------------------------------------------------------
int nLeds = 2;                    // LEDs per tile (each hex plate has 2)
const float LED_VF = 2.0f;        // red/yellow LED forward voltage
const float LED_R = 220.0f;       // series resistor per LED
const float DIODE_DROP = 0.8f;    // 1N4001 isolation diode

const char *AP_SSID = "NihonNoTairu";

WebServer server(80);
Preferences prefs;

// ---- state shared between the sampler task and the web/serial loop ----------------------
portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
struct Tile {
  uint32_t count = 0;
  float lastPeakV = 0, lastEnergyMJ = 0, totalEnergyMJ = 0, liveV = 0;
};
struct Printed { uint32_t total; float peak, energy; int tile; };
const int QLEN = 8;               // finished steps waiting to be printed on serial
struct State {
  Tile t[N_TILES];
  int lastTile = -1;              // tile of the most recent step
  const char *source = "motor";
  Printed q[QLEN];
  int qHead = 0, qTail = 0;
} st;

const int RING = 128;             // step times (both tiles) for steps-per-minute
uint32_t stepTimes[RING];
uint8_t stepTile[RING];
int ringHead = 0;

bool streamVolts = false;

float ledPowerW(float v) {
  float vLed = v - DIODE_DROP;
  if (vLed <= LED_VF) return 0;
  return vLed * nLeds * (vLed - LED_VF) / LED_R;
}

uint32_t totalCount(const State &s) {
  uint32_t n = 0;
  for (int i = 0; i < N_TILES; i++) n += s.t[i].count;
  return n;
}

// call inside the critical section
void beginStep(int i, uint32_t now, float peak, const char *source) {
  st.t[i].count++;
  st.t[i].lastPeakV = peak;
  st.t[i].lastEnergyMJ = 0;
  st.lastTile = i;
  st.source = source;
  stepTimes[ringHead] = now ? now : 1;
  stepTile[ringHead] = i;
  ringHead = (ringHead + 1) % RING;
}

// call inside the critical section
void queuePrint(int i) {
  int next = (st.qHead + 1) % QLEN;
  if (next == st.qTail) return;   // serial is far behind; drop the line, the count is still right
  st.q[st.qHead] = {totalCount(st), st.t[i].lastPeakV, st.t[i].lastEnergyMJ, i};
  st.qHead = next;
}

// ---- sampler: 1 kHz, its own task so the web server can never make it miss a step ----------
void sampler(void *) {
  struct Det { bool inPulse = false; uint32_t pulseStart = 0, lockUntil = 0; float hold = 0; } det[N_TILES];
  TickType_t wake = xTaskGetTickCount();
  uint32_t lastUs = micros();
  for (;;) {
    vTaskDelayUntil(&wake, pdMS_TO_TICKS(1));
    uint32_t now = millis(), us = micros();
    float dt = (us - lastUs) * 1e-6f;
    lastUs = us;
    if (dt > 0.02f) dt = 0.02f;

    float v[N_TILES], eMJ[N_TILES];
    for (int i = 0; i < N_TILES; i++) {
      v[i] = (int32_t)analogReadMilliVolts(PIN_GEN[i]) * DIVIDER / 1000.0f;
      eMJ[i] = ledPowerW(v[i]) * dt * 1000.0f;
      det[i].hold = max(v[i], det[i].hold - 0.02f);   // live reading: peak hold, decays 20 V/s
    }

    portENTER_CRITICAL(&mux);
    for (int i = 0; i < N_TILES; i++) {
      Det &d = det[i];
      Tile &t = st.t[i];
      t.liveV = d.hold;
      t.totalEnergyMJ += eMJ[i];                       // every bit harvested counts, press and release
      bool armed = !d.inPulse && (int32_t)(now - d.lockUntil) >= 0;
      if (armed && v[i] >= thresholdV) {
        beginStep(i, now, v[i], "motor");
        d.inPulse = true;
        d.pulseStart = now;
        d.lockUntil = now + lockoutMs;
      }
      if (d.inPulse) {
        if (v[i] > t.lastPeakV) t.lastPeakV = v[i];
        t.lastEnergyMJ += eMJ[i];
        if (now - d.pulseStart >= PEAK_WINDOW_MS) {
          d.inPulse = false;
          queuePrint(i);
        }
      }
    }
    portEXIT_CRITICAL(&mux);
  }
}

State snapshot() {
  portENTER_CRITICAL(&mux);
  State s = st;
  portEXIT_CRITICAL(&mux);
  return s;
}

uint32_t stepsLastMinute(int tile) {   // tile < 0: both tiles (no default argument: Arduino's prototype generator trips on them)
  uint32_t now = millis(), n = 0;
  portENTER_CRITICAL(&mux);
  for (int i = 0; i < RING; i++)
    if (stepTimes[i] && now - stepTimes[i] < 60000 && (tile < 0 || stepTile[i] == tile)) n++;
  portEXIT_CRITICAL(&mux);
  return n;
}

void saveCounts(const State &s) {
  for (int i = 0; i < N_TILES; i++) {
    prefs.putUInt((String("c") + TILE_ID[i]).c_str(), s.t[i].count);
    prefs.putFloat((String("e") + TILE_ID[i]).c_str(), s.t[i].totalEnergyMJ);
  }
}

void resetAll() {
  portENTER_CRITICAL(&mux);
  for (int i = 0; i < N_TILES; i++) st.t[i] = Tile();
  st.lastTile = -1;
  st.qHead = st.qTail = 0;
  for (int i = 0; i < RING; i++) stepTimes[i] = 0;
  portEXIT_CRITICAL(&mux);
  saveCounts(snapshot());
  Serial.println("HELLO,nihon-no-tairu," FW_VERSION);   // tells a USB dashboard to reset too
  Serial.println("# reset");
}

int simNext = 0;
void fakeStep(int i) {                           // i < 0: alternate between the tiles
  if (i < 0 || i >= N_TILES) { i = simNext; simNext = (simNext + 1) % N_TILES; }
  portENTER_CRITICAL(&mux);
  beginStep(i, millis(), 0, "test");
  queuePrint(i);
  portEXIT_CRITICAL(&mux);
}

// ---- web ----------------------------------------------------------------------------
// The dashboard is served from somewhere else (the laptop), so every answer allows cross-origin reads.
// Access-Control-Allow-Private-Network lets Chrome's private-network preflight through.
void cors() {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.sendHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  server.sendHeader("Access-Control-Allow-Headers", "Content-Type");
  server.sendHeader("Access-Control-Allow-Private-Network", "true");
}
void preflight() { cors(); server.send(204); }

void handleRoot() {
  cors();
  server.send(200, "application/json",
              "{\"device\":\"nihon-no-tairu\",\"version\":\"" FW_VERSION "\",\"tiles\":2,\"state\":\"/api/state\",\"cluster\":\"/api/cluster\","
              "\"note\":\"Open dashboard/index.html on a laptop with ?tile=192.168.4.1\"}");
}

void handleState() {
  State s = snapshot();
  int last = s.lastTile >= 0 ? s.lastTile : 0;
  float liveV = 0, totalMJ = 0;
  for (int i = 0; i < N_TILES; i++) { liveV = max(liveV, s.t[i].liveV); totalMJ += s.t[i].totalEnergyMJ; }
  String j;
  j.reserve(640);
  char buf[320];
  snprintf(buf, sizeof buf,
           "{\"count\":%lu,\"spm\":%lu,\"last_peak_v\":%.2f,\"last_energy_mj\":%.3f,\"total_energy_mj\":%.3f,"
           "\"live_v\":%.2f,\"uptime_s\":%lu,\"source\":\"%s\",\"tile\":",
           (unsigned long)totalCount(s), (unsigned long)stepsLastMinute(-1), s.t[last].lastPeakV,
           s.t[last].lastEnergyMJ, totalMJ, liveV, (unsigned long)(millis() / 1000), s.source);
  j += buf;
  j += s.lastTile >= 0 ? String("\"") + TILE_ID[s.lastTile] + "\"" : String("null");
  snprintf(buf, sizeof buf, ",\"threshold_v\":%.2f,\"tiles\":[", thresholdV);
  j += buf;
  for (int i = 0; i < N_TILES; i++) {
    snprintf(buf, sizeof buf, "%s{\"id\":\"%s\",\"count\":%lu,\"last_peak_v\":%.2f,\"live_v\":%.2f,\"total_energy_mj\":%.3f}",
             i ? "," : "", TILE_ID[i], (unsigned long)s.t[i].count, s.t[i].lastPeakV, s.t[i].liveV,
             s.t[i].totalEnergyMJ);
    j += buf;
  }
  j += "]}";
  cors();
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json", j);
}

// /api/cluster: the dashboard's cluster view (dashboard/README.md), one hex per tile, side by side
void handleCluster() {
  State s = snapshot();
  String j;
  j.reserve(640);
  char buf[320];
  snprintf(buf, sizeof buf, "{\"name\":\"Nihon no Tairu pair\",\"uptime_s\":%lu,\"tiles\":[", (unsigned long)(millis() / 1000));
  j += buf;
  for (int i = 0; i < N_TILES; i++) {
    snprintf(buf, sizeof buf,
             "%s{\"id\":\"%s\",\"label\":\"Tile %s\",\"q\":%d,\"r\":0,\"online\":true,\"count\":%lu,\"spm\":%lu,"
             "\"last_peak_v\":%.2f,\"last_energy_mj\":%.3f,\"total_energy_mj\":%.3f}",
             i ? "," : "", TILE_ID[i], TILE_ID[i], i, (unsigned long)s.t[i].count, (unsigned long)stepsLastMinute(i),
             s.t[i].lastPeakV, s.t[i].lastEnergyMJ, s.t[i].totalEnergyMJ);
    j += buf;
  }
  j += "]}";
  cors();
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json", j);
}

int tileArg() {                                  // ?tile=B or ?id=B -> 1; ?tile=A -> 0; none -> -1 (alternate)
  String a = server.hasArg("id") ? server.arg("id") : server.hasArg("tile") ? server.arg("tile") : "";
  for (int i = 0; i < N_TILES; i++)
    if (a.equalsIgnoreCase(TILE_ID[i])) return i;
  return -1;
}

// ---- serial commands ----------------------------------------------------------------
void showSettings() {
  State s = snapshot();
  Serial.printf("# Nihon no Tairu %s  threshold %.2f V  lockout %lu ms  LEDs/tile %d  count A %lu  B %lu\n", FW_VERSION,
                thresholdV, (unsigned long)lockoutMs, nLeds, (unsigned long)s.t[0].count,
                (unsigned long)s.t[1].count);
  Serial.printf("# tile A on GPIO%d, tile B on GPIO%d. WiFi \"%s\" -> http://%s\n", PIN_GEN[0], PIN_GEN[1], AP_SSID,
                WiFi.softAPIP().toString().c_str());
}

void handleCommand(String line) {
  line.trim();
  if (!line.length()) return;
  char c = line[0];
  float arg = line.length() > 1 ? line.substring(1).toFloat() : 0;
  if (c == 's') fakeStep(arg >= 2 ? 1 : 0);
  else if (c == 'r') resetAll();
  else if (c == 'v') streamVolts = !streamVolts;
  else if (c == 't' && arg > 0.05f) { thresholdV = arg; prefs.putFloat("thr", arg); showSettings(); }
  else if (c == 'l' && arg >= 150) { lockoutMs = (uint32_t)arg; prefs.putUInt("lock", lockoutMs); showSettings(); }
  else if (c == 'n' && arg >= 0) { nLeds = (int)arg; prefs.putInt("leds", nLeds); showSettings(); }
  else if (c == '?') showSettings();
  else Serial.println("# commands: s [2] r v ? | t <volts> | l <ms> | n <leds per tile>");
}

// ---- main ---------------------------------------------------------------------------
uint32_t rgbOffAt = 0, lastSave = 0, savedCount = 0, lastStream = 0, seenCount = 0;
String serialLine;

void setup() {
  Serial.begin(115200);
  analogReadResolution(12);                       // default attenuation is the widest: ~0-3.1 V at the pin = ~0-18 V from a motor

  prefs.begin("steptile", false);
  thresholdV = prefs.getFloat("thr", thresholdV);
  lockoutMs = prefs.getUInt("lock", lockoutMs);
  nLeds = prefs.getInt("leds", nLeds);
  for (int i = 0; i < N_TILES; i++) {
    st.t[i].count = prefs.getUInt((String("c") + TILE_ID[i]).c_str(), 0);
    st.t[i].totalEnergyMJ = prefs.getFloat((String("e") + TILE_ID[i]).c_str(), 0);
  }
  if (!prefs.isKey("cA") && prefs.isKey("count")) {   // one-tile firmware 1.x saved a single count: give it to tile A
    st.t[0].count = prefs.getUInt("count", 0);
    st.t[0].totalEnergyMJ = prefs.getFloat("emj", 0);
  }
  savedCount = seenCount = totalCount(st);

  WiFi.mode(WIFI_AP);
  WiFi.softAP(AP_SSID, nullptr, 6, 0, 8);           // open network, channel 6, up to 8 phones
  WiFi.setSleep(false);
  server.on("/", HTTP_GET, handleRoot);
  server.on("/api/state", HTTP_GET, handleState);
  server.on("/api/reset", HTTP_POST, [] { resetAll(); cors(); server.send(204); });
  server.on("/api/cluster", HTTP_GET, handleCluster);
  server.on("/api/sim", HTTP_POST, [] {
    fakeStep(tileArg());
    cors();
    server.send(204);
  });
  server.on("/api/state", HTTP_OPTIONS, preflight);
  server.on("/api/cluster", HTTP_OPTIONS, preflight);
  server.on("/api/reset", HTTP_OPTIONS, preflight);
  server.on("/api/sim", HTTP_OPTIONS, preflight);
  server.onNotFound([] {
    if (server.method() == HTTP_OPTIONS) { preflight(); return; }
    cors();
    server.send(404, "application/json", "{\"error\":\"not found; try /api/state\"}");
  });
  server.begin();

  xTaskCreatePinnedToCore(sampler, "sampler", 4096, nullptr, 3, nullptr, 1);

  delay(300);
  Serial.println("HELLO,nihon-no-tairu," FW_VERSION);
  showSettings();
}

void loop() {
  server.handleClient();

  for (;;) {                                        // print finished steps
    Printed p;
    portENTER_CRITICAL(&mux);
    bool have = st.qTail != st.qHead;
    if (have) { p = st.q[st.qTail]; st.qTail = (st.qTail + 1) % QLEN; }
    portEXIT_CRITICAL(&mux);
    if (!have) break;
    Serial.printf("STEP,%lu,%.2f,%.3f,%s\n", (unsigned long)p.total, p.peak, p.energy, TILE_ID[p.tile]);
  }

  State s = snapshot();
  uint32_t count = totalCount(s), now = millis();
  if (PIN_RGB >= 0) {
    if (count != seenCount) {
      seenCount = count;
      if (s.lastTile == 1) rgbLedWrite(PIN_RGB, 0, 140, 255);   // tile B: blue
      else rgbLedWrite(PIN_RGB, 255, 170, 0);                  // tile A: amber
      rgbOffAt = now + 150;
    } else if (rgbOffAt && (int32_t)(now - rgbOffAt) >= 0) {
      rgbLedWrite(PIN_RGB, 0, 0, 0);
      rgbOffAt = 0;
    }
  }

  if (streamVolts && now - lastStream >= 50) {
    lastStream = now;
    Serial.printf("V,%.2f,%.2f\n", s.t[0].liveV, s.t[1].liveV);
  }

  if (count != savedCount && now - lastSave > 5000) {   // keep the counts across reboots
    lastSave = now;
    savedCount = count;
    saveCounts(s);
  }

  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') { handleCommand(serialLine); serialLine = ""; }
    else if (serialLine.length() < 40) serialLine += c;
  }
  delay(1);
}
