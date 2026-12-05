/*
  StepTile firmware: Freenove ESP32-S3-WROOM (Arduino core 3.x / 4.x, "ESP32S3 Dev Module").

  - Reads the generator voltage on GPIO1 through a 10k/2k divider (x6), 1000 times a second.
  - A step = the voltage crossing THRESHOLD. After a step, new steps are ignored for LOCKOUT_MS
    so the plate springing back up (a second, smaller spike) isn't counted as another step.
  - Optional backup sensor: HW-201 IR obstacle sensor on GPIO2 (active LOW) also counts steps.
  - Hosts WiFi "StepTile" (open) with a small JSON API at http://192.168.4.1/api/state. It does not host
    the dashboard: dashboard/index.html runs on the laptop and reads this API (?tile=192.168.4.1) or USB serial.
  - USB serial at 115200: "HELLO,steptile,<version>" at boot, then one line per step:
        STEP,<count>,<peak_volts>,<energy_mJ>
    Lines starting with '#' are human info; the dashboard ignores them.

  Energy estimate: power into the LED branches, from the measured voltage:
      V_led = V - DIODE_DROP (isolation diode);  I = N_LEDS * (V_led - LED_VF) / LED_R;  P = V_led * I
  integrated over time. It's a model, not a measurement; say so in the pitch.

  Serial commands (type in the Serial Monitor, newline at the end):
      s          fake a step (count only, no energy)     r       reset count and energy
      t 1.0      step threshold in volts                 l 800   lockout after a step, ms
      n 6        number of LED branches (energy model)  v       stream live volts (V,<volts>) on/off
      ?          show settings
  Settings and the count survive a reboot.
*/
#include <WiFi.h>
#include <WebServer.h>
#include <Preferences.h>

#define FW_VERSION "1.1.0"

// ---- wiring -------------------------------------------------------------------------
const int PIN_GEN = 1;            // divider output (ADC1). Never connect the motor directly!
const int PIN_IR = 2;             // optional HW-201 OUT, active LOW; unconnected = ignored (pull-up)
const int PIN_RGB = 48;           // Freenove ESP32-S3 on-board RGB LED; set to -1 to disable
const float DIVIDER = 6.0f;       // (10k + 2k) / 2k

// ---- detection ----------------------------------------------------------------------
float thresholdV = 0.5f;          // generator volts that count as a step (a gentle step only reaches ~0.9 V here)
uint32_t lockoutMs = 800;         // ignore new triggers this long after a step
const uint32_t PEAK_WINDOW_MS = 150;   // a step's peak/energy is measured over this window

// ---- energy model -------------------------------------------------------------------
int nLeds = 2;                    // LEDs actually wired (the hex tile has 2)
const float LED_VF = 2.0f;        // red/yellow LED forward voltage
const float LED_R = 220.0f;       // series resistor per LED
const float DIODE_DROP = 0.8f;    // 1N4001 isolation diode

const char *AP_SSID = "StepTile";

WebServer server(80);
Preferences prefs;

// ---- state shared between the sampler task and the web/serial loop ----------------------
portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
struct State {
  uint32_t count = 0;
  float lastPeakV = 0, lastEnergyMJ = 0, totalEnergyMJ = 0, liveV = 0;
  const char *source = "motor";
  uint32_t lastStepMs = 0;
  // a finished step waiting to be printed on serial
  bool pending = false;
  uint32_t pCount = 0;
  float pPeak = 0, pEnergy = 0;
} st;

const int RING = 128;             // step times for steps-per-minute
uint32_t stepTimes[RING];
int ringHead = 0;

bool streamVolts = false;

float ledPowerW(float v) {
  float vLed = v - DIODE_DROP;
  if (vLed <= LED_VF) return 0;
  return vLed * nLeds * (vLed - LED_VF) / LED_R;
}

// call inside the critical section
void beginStep(uint32_t now, float peak, const char *source) {
  st.count++;
  st.lastPeakV = peak;
  st.lastEnergyMJ = 0;
  st.source = source;
  st.lastStepMs = now;
  stepTimes[ringHead] = now;
  ringHead = (ringHead + 1) % RING;
}

void queuePrint() {
  st.pending = true;
  st.pCount = st.count;
  st.pPeak = st.lastPeakV;
  st.pEnergy = st.lastEnergyMJ;
}

// ---- sampler: 1 kHz, its own task so the web server can never make it miss a step ----------
void sampler(void *) {
  TickType_t wake = xTaskGetTickCount();
  bool inPulse = false, irWas = true;
  uint32_t pulseStart = 0, lockUntil = 0;
  uint32_t lastUs = micros();
  float hold = 0;
  for (;;) {
    vTaskDelayUntil(&wake, pdMS_TO_TICKS(1));
    uint32_t now = millis(), us = micros();
    float dt = (us - lastUs) * 1e-6f;
    lastUs = us;
    if (dt > 0.02f) dt = 0.02f;

    float v = (int32_t)analogReadMilliVolts(PIN_GEN) * DIVIDER / 1000.0f;
    float eMJ = ledPowerW(v) * dt * 1000.0f;
    hold = max(v, hold - 0.02f);                    // live reading: peak hold, decays 20 V/s
    bool ir = digitalRead(PIN_IR) == HIGH;          // HIGH = nothing in front of the sensor

    portENTER_CRITICAL(&mux);
    st.liveV = hold;
    st.totalEnergyMJ += eMJ;                        // every bit harvested counts, press and release
    bool armed = !inPulse && (int32_t)(now - lockUntil) >= 0;
    if (armed && v >= thresholdV) {
      beginStep(now, v, "motor");
      inPulse = true;
      pulseStart = now;
      lockUntil = now + lockoutMs;
    } else if (armed && irWas && !ir) {              // IR: falling edge
      beginStep(now, 0, "ir");
      lockUntil = now + lockoutMs;
      queuePrint();
    }
    if (inPulse) {
      if (v > st.lastPeakV) st.lastPeakV = v;
      st.lastEnergyMJ += eMJ;
      if (now - pulseStart >= PEAK_WINDOW_MS) {
        inPulse = false;
        queuePrint();
      }
    }
    portEXIT_CRITICAL(&mux);
    irWas = ir;
  }
}

State snapshot() {
  portENTER_CRITICAL(&mux);
  State s = st;
  portEXIT_CRITICAL(&mux);
  return s;
}

uint32_t stepsLastMinute() {
  uint32_t now = millis(), n = 0;
  portENTER_CRITICAL(&mux);
  for (int i = 0; i < RING; i++)
    if (stepTimes[i] && now - stepTimes[i] < 60000) n++;
  portEXIT_CRITICAL(&mux);
  return n;
}

void resetAll() {
  portENTER_CRITICAL(&mux);
  st.count = 0;
  st.lastPeakV = st.lastEnergyMJ = st.totalEnergyMJ = 0;
  st.pending = false;
  for (int i = 0; i < RING; i++) stepTimes[i] = 0;
  portEXIT_CRITICAL(&mux);
  prefs.putUInt("count", 0);
  prefs.putFloat("emj", 0);
  Serial.println("HELLO,steptile," FW_VERSION);   // tells a USB dashboard to reset too
  Serial.println("# reset");
}

void fakeStep() {
  portENTER_CRITICAL(&mux);
  beginStep(millis(), 0, "test");
  queuePrint();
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
              "{\"device\":\"steptile\",\"version\":\"" FW_VERSION "\",\"state\":\"/api/state\","
              "\"note\":\"Open dashboard/index.html on a laptop with ?tile=192.168.4.1\"}");
}

void handleState() {
  State s = snapshot();
  char buf[320];
  snprintf(buf, sizeof buf,
           "{\"count\":%lu,\"spm\":%lu,\"last_peak_v\":%.2f,\"last_energy_mj\":%.3f,"
           "\"total_energy_mj\":%.3f,\"live_v\":%.2f,\"uptime_s\":%lu,\"source\":\"%s\",\"threshold_v\":%.2f}",
           (unsigned long)s.count, (unsigned long)stepsLastMinute(), s.lastPeakV, s.lastEnergyMJ,
           s.totalEnergyMJ, s.liveV, (unsigned long)(millis() / 1000), s.source, thresholdV);
  cors();
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json", buf);
}

// ---- serial commands ----------------------------------------------------------------
void showSettings() {
  Serial.printf("# StepTile %s  threshold %.2f V  lockout %lu ms  LEDs %d  count %lu\n", FW_VERSION, thresholdV,
                (unsigned long)lockoutMs, nLeds, (unsigned long)snapshot().count);
  Serial.printf("# WiFi \"%s\" -> http://%s\n", AP_SSID, WiFi.softAPIP().toString().c_str());
}

void handleCommand(String line) {
  line.trim();
  if (!line.length()) return;
  char c = line[0];
  float arg = line.length() > 1 ? line.substring(1).toFloat() : 0;
  if (c == 's') fakeStep();
  else if (c == 'r') resetAll();
  else if (c == 'v') streamVolts = !streamVolts;
  else if (c == 't' && arg > 0.05f) { thresholdV = arg; prefs.putFloat("thr", arg); showSettings(); }
  else if (c == 'l' && arg >= 150) { lockoutMs = (uint32_t)arg; prefs.putUInt("lock", lockoutMs); showSettings(); }
  else if (c == 'n' && arg >= 0) { nLeds = (int)arg; prefs.putInt("leds", nLeds); showSettings(); }
  else if (c == '?') showSettings();
  else Serial.println("# commands: s r v ? | t <volts> | l <ms> | n <leds>");
}

// ---- main ---------------------------------------------------------------------------
uint32_t rgbOffAt = 0, lastSave = 0, savedCount = 0, lastStream = 0, seenCount = 0;
String serialLine;

void setup() {
  Serial.begin(115200);
  pinMode(PIN_IR, INPUT_PULLUP);
  analogReadResolution(12);                       // default attenuation is the widest: ~0-3.1 V at the pin = ~0-18 V from the motor

  prefs.begin("steptile", false);
  thresholdV = prefs.getFloat("thr", thresholdV);
  lockoutMs = prefs.getUInt("lock", lockoutMs);
  nLeds = prefs.getInt("leds", nLeds);
  st.count = savedCount = seenCount = prefs.getUInt("count", 0);
  st.totalEnergyMJ = prefs.getFloat("emj", 0);

  WiFi.mode(WIFI_AP);
  WiFi.softAP(AP_SSID, nullptr, 6, 0, 8);           // open network, channel 6, up to 8 phones
  WiFi.setSleep(false);
  server.on("/", HTTP_GET, handleRoot);
  server.on("/api/state", HTTP_GET, handleState);
  server.on("/api/reset", HTTP_POST, [] { resetAll(); cors(); server.send(204); });
  server.on("/api/sim", HTTP_POST, [] { fakeStep(); cors(); server.send(204); });
  server.on("/api/state", HTTP_OPTIONS, preflight);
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
  Serial.println("HELLO,steptile," FW_VERSION);
  showSettings();
}

void loop() {
  server.handleClient();

  State s = snapshot();
  if (s.pending) {
    portENTER_CRITICAL(&mux);
    st.pending = false;
    portEXIT_CRITICAL(&mux);
    Serial.printf("STEP,%lu,%.2f,%.3f\n", (unsigned long)s.pCount, s.pPeak, s.pEnergy);
  }

  uint32_t now = millis();
  if (PIN_RGB >= 0) {
    if (s.count != seenCount) {
      seenCount = s.count;
      rgbLedWrite(PIN_RGB, 255, 170, 0);
      rgbOffAt = now + 150;
    } else if (rgbOffAt && (int32_t)(now - rgbOffAt) >= 0) {
      rgbLedWrite(PIN_RGB, 0, 0, 0);
      rgbOffAt = 0;
    }
  }

  if (streamVolts && now - lastStream >= 50) {
    lastStream = now;
    Serial.printf("V,%.2f\n", s.liveV);
  }

  if (s.count != savedCount && now - lastSave > 5000) {   // keep the count across reboots
    lastSave = now;
    savedCount = s.count;
    prefs.putUInt("count", s.count);
    prefs.putFloat("emj", s.totalEnergyMJ);
  }

  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') { handleCommand(serialLine); serialLine = ""; }
    else if (serialLine.length() < 40) serialLine += c;
  }
  delay(1);
}
