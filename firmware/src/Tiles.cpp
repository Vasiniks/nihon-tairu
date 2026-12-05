#include "Tiles.h"
#include <Preferences.h>

namespace tiles {

const char* const ID[N] = {"A", "B"};
const int PIN[N] = {1, 2};  // divider outputs (ADC1). Never connect a motor directly!

namespace {

constexpr float DIVIDER = 6.0f;  // (10k + 2k) / 2k

// ---- detection (steptile 2.0.0) ----
// Per-tile threshold: was 0.5 V in steptile 2.0.0, but with GPIO1/GPIO2 shorted
// and floating the idle noise sits at 0.4-0.6 V, so 7 V like the combined
// channel. Saved under a new key ("thr7") so an old 0.5 V doesn't come back.
float thresholdV = 7.0f;
uint32_t lockoutMs = 800;  // ignore new triggers on a tile this long after its last step
constexpr uint32_t PEAK_WINDOW_MS = 150;  // a step's peak/energy is measured over this window

// ---- energy model ----
int nLeds = 2;                    // LEDs per tile
constexpr float LED_VF = 2.0f;    // red/yellow LED forward voltage
constexpr float LED_R = 220.0f;   // series resistor per LED
constexpr float DIODE_DROP = 0.8f;  // 1N4001 isolation diode

constexpr uint32_t V_WINDOW_MS = 20;  // 50 Hz live stream

Preferences prefs;
portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;

constexpr int QLEN = 16;  // finished steps waiting to be printed
constexpr int VLEN = 128;  // 2.5 s of V windows

struct State {
  Tile t[N];
  int lastTile = -1;
  Step q[QLEN];
  int qHead = 0, qTail = 0;
  Volts vq[VLEN];
  int vHead = 0, vTail = 0;
  // combined channel
  uint32_t cSteps = 0;
  float cPeak = 0;
  uint32_t cLastStep = 0;
  bool cArmed = true;
  uint32_t stepMs[STEP_MARKS] = {};
  int stepHead = 0;
  float graph[GRAPH_N] = {};
  int gHead = 0;  // next slot to write = oldest point
  uint32_t gNewestMs = 0;
} st;
uint32_t savedCombined = 0;

volatile bool streamOn = false;
volatile bool paused = false;
int simNext = 0;
uint32_t savedTotal = 0;
float savedEnergy = 0;

float ledPowerW(float v) {
  float vLed = v - DIODE_DROP;
  if (vLed <= LED_VF) return 0;
  return vLed * nLeds * (vLed - LED_VF) / LED_R;
}

uint32_t totalCount() { return st.t[0].count + st.t[1].count; }

// inside the critical section
void beginStep(int i, float peak) {
  st.t[i].count++;
  st.t[i].lastPeakV = peak;
  st.t[i].lastEnergyMJ = 0;
  st.lastTile = i;
}

// inside the critical section
void combinedStep(uint32_t now, float peak) {
  st.cSteps++;
  st.cPeak = peak;
  st.cLastStep = now;
  st.stepMs[st.stepHead] = now ? now : 1;
  st.stepHead = (st.stepHead + 1) % STEP_MARKS;
}

// inside the critical section
void queueStep(int i) {
  int next = (st.qHead + 1) % QLEN;
  if (next == st.qTail) return;  // serial far behind; drop the line, the count is still right
  st.q[st.qHead] = {totalCount(), st.t[i].lastPeakV, st.t[i].lastEnergyMJ, i};
  st.qHead = next;
}

void sampler(void*) {
  struct Det {
    bool inPulse = false;
    uint32_t pulseStart = 0, lockUntil = 0;
    float hold = 0;
  } det[N];
  float winMax[N] = {0, 0};
  uint32_t winStart = millis();
  TickType_t wake = xTaskGetTickCount();
  uint32_t lastUs = micros();
  for (;;) {
    vTaskDelayUntil(&wake, pdMS_TO_TICKS(1));
    if (paused) continue;
    uint32_t now = millis(), us = micros();
    float dt = (us - lastUs) * 1e-6f;
    lastUs = us;
    if (dt > 0.02f) dt = 0.02f;

    float v[N], eMJ[N];
    for (int i = 0; i < N; i++) {
      v[i] = (int32_t)analogReadMilliVolts(PIN[i]) * DIVIDER / 1000.0f;
      eMJ[i] = ledPowerW(v[i]) * dt * 1000.0f;
      det[i].hold = max(v[i], det[i].hold - 0.02f);  // peak hold, decays 20 V/s
      if (v[i] > winMax[i]) winMax[i] = v[i];
    }
    bool winDone = now - winStart >= V_WINDOW_MS;

    portENTER_CRITICAL(&mux);
    for (int i = 0; i < N; i++) {
      Det& d = det[i];
      Tile& t = st.t[i];
      t.liveV = d.hold;
      t.totalEnergyMJ += eMJ[i];  // every bit harvested counts, press and release
      bool armed = !d.inPulse && (int32_t)(now - d.lockUntil) >= 0;
      if (armed && v[i] >= thresholdV) {
        beginStep(i, v[i]);
        d.inPulse = true;
        d.pulseStart = now;
        d.lockUntil = now + lockoutMs;
      }
      if (d.inPulse) {
        if (v[i] > t.lastPeakV) t.lastPeakV = v[i];
        t.lastEnergyMJ += eMJ[i];
        if (now - d.pulseStart >= PEAK_WINDOW_MS) {
          d.inPulse = false;
          queueStep(i);
        }
      }
    }
    // Combined channel: one detector on max(vA, vB).
    float vc = max(v[0], v[1]);
    if (st.cArmed) {
      if (vc >= COMBINED_THRESHOLD_V && now - st.cLastStep >= COMBINED_GAP_MS) {
        combinedStep(now, vc);
        st.cArmed = false;
      }
    } else {
      if (vc > st.cPeak) st.cPeak = vc;
      if (vc < COMBINED_REARM_V) st.cArmed = true;
    }
    if (winDone) {
      st.graph[st.gHead] = max(winMax[0], winMax[1]);
      st.gHead = (st.gHead + 1) % GRAPH_N;
      st.gNewestMs = now;
    }
    if (winDone && streamOn) {
      int next = (st.vHead + 1) % VLEN;
      if (next != st.vTail) {  // full: drop this window
        st.vq[st.vHead] = {now, {winMax[0], winMax[1]}};
        st.vHead = next;
      }
    }
    portEXIT_CRITICAL(&mux);

    if (winDone) {
      winStart = now;
      winMax[0] = winMax[1] = 0;
    }
  }
}

void saveCounts(const Snapshot& s) {
  for (int i = 0; i < N; i++) {
    prefs.putUInt((String("c") + ID[i]).c_str(), s.t[i].count);
    prefs.putFloat((String("e") + ID[i]).c_str(), s.t[i].totalEnergyMJ);
  }
  savedTotal = s.total();
  savedEnergy = s.totalEnergyMJ();
  savedCombined = combinedSteps();
  prefs.putUInt("cstep", savedCombined);
}

}  // namespace

void begin() {
  analogReadResolution(12);  // default attenuation is the widest: ~0-3.1 V at the pin = ~0-18 V from a motor
  prefs.begin("steptile", false);
  thresholdV = prefs.getFloat("thr7", thresholdV);
  st.cSteps = savedCombined = prefs.getUInt("cstep", 0);
  lockoutMs = prefs.getUInt("lock", lockoutMs);
  nLeds = prefs.getInt("leds", nLeds);
  for (int i = 0; i < N; i++) {
    st.t[i].count = prefs.getUInt((String("c") + ID[i]).c_str(), 0);
    st.t[i].totalEnergyMJ = prefs.getFloat((String("e") + ID[i]).c_str(), 0);
  }
  savedTotal = totalCount();
  savedEnergy = st.t[0].totalEnergyMJ + st.t[1].totalEnergyMJ;
  xTaskCreatePinnedToCore(sampler, "sampler", 4096, nullptr, 5, nullptr, 0);
}

uint32_t combinedSteps() {
  portENTER_CRITICAL(&mux);
  uint32_t n = st.cSteps;
  portEXIT_CRITICAL(&mux);
  return n;
}

void live(Live& out) {
  portENTER_CRITICAL(&mux);
  out.steps = st.cSteps;
  out.lastPeakV = st.cPeak;
  out.newestMs = st.gNewestMs;
  int tail = GRAPH_N - st.gHead;  // unroll the ring, oldest first
  memcpy(out.graph, st.graph + st.gHead, tail * sizeof(float));
  memcpy(out.graph + tail, st.graph, st.gHead * sizeof(float));
  memcpy(out.stepMs, st.stepMs, sizeof(out.stepMs));
  portEXIT_CRITICAL(&mux);
}

Snapshot snapshot() {
  Snapshot s;
  portENTER_CRITICAL(&mux);
  for (int i = 0; i < N; i++) s.t[i] = st.t[i];
  s.lastTile = st.lastTile;
  portEXIT_CRITICAL(&mux);
  return s;
}

bool popStep(Step& out) {
  portENTER_CRITICAL(&mux);
  bool have = st.qTail != st.qHead;
  if (have) {
    out = st.q[st.qTail];
    st.qTail = (st.qTail + 1) % QLEN;
  }
  portEXIT_CRITICAL(&mux);
  return have;
}

bool popVolts(Volts& out) {
  portENTER_CRITICAL(&mux);
  bool have = st.vTail != st.vHead;
  if (have) {
    out = st.vq[st.vTail];
    st.vTail = (st.vTail + 1) % VLEN;
  }
  portEXIT_CRITICAL(&mux);
  return have;
}

void setStreaming(bool on) {
  portENTER_CRITICAL(&mux);
  streamOn = on;
  st.vHead = st.vTail = 0;
  portEXIT_CRITICAL(&mux);
}
bool streaming() { return streamOn; }

void fakeStep(int i) {
  if (i < 0 || i >= N) {
    i = simNext;
    simNext = (simNext + 1) % N;
  }
  portENTER_CRITICAL(&mux);
  beginStep(i, 0);
  queueStep(i);
  combinedStep(millis(), 0);
  portEXIT_CRITICAL(&mux);
}

void reset() {
  portENTER_CRITICAL(&mux);
  for (int i = 0; i < N; i++) st.t[i] = Tile();
  st.lastTile = -1;
  st.qHead = st.qTail = 0;
  st.cSteps = 0;
  st.cPeak = 0;
  for (int i = 0; i < STEP_MARKS; i++) st.stepMs[i] = 0;
  portEXIT_CRITICAL(&mux);
  saveCounts(snapshot());
}

void saveIfChanged() {
  Snapshot s = snapshot();
  // Energy creeps up with any voltage; only save it with a count change or a
  // real difference, to spare the flash.
  if (s.total() != savedTotal || combinedSteps() != savedCombined || s.totalEnergyMJ() - savedEnergy > 50.0f)
    saveCounts(s);
}

void diag(Print& out) {
  paused = true;
  delay(5);
  char buf[160];
  bool floatHi[N], loadedLow[N];
  for (int i = 0; i < N; i++) {
    pinMode(PIN[i], INPUT_PULLUP);
    delay(3);
    floatHi[i] = digitalRead(PIN[i]);
    pinMode(PIN[i], INPUT_PULLDOWN);
    delay(3);
    loadedLow[i] = !digitalRead(PIN[i]);
    pinMode(PIN[i], INPUT);
  }
  bool shorted = false;
  {
    // Drive A high, watch B against its pull-down; then low against its pull-up.
    pinMode(PIN[1], INPUT_PULLDOWN);
    pinMode(PIN[0], OUTPUT);
    digitalWrite(PIN[0], HIGH);
    delay(3);
    bool hi = digitalRead(PIN[1]);
    pinMode(PIN[1], INPUT_PULLUP);
    digitalWrite(PIN[0], LOW);
    delay(3);
    bool lo = digitalRead(PIN[1]);
    shorted = hi && !lo;
    snprintf(buf, sizeof buf, "# diag: GPIO%d driven high -> GPIO%d reads %d; driven low -> reads %d (pull-up on)\n", PIN[0],
             PIN[1], hi, lo);
    out.print(buf);
    pinMode(PIN[0], INPUT);
    pinMode(PIN[1], INPUT);
  }
  for (int i = 0; i < N; i++) {
    snprintf(buf, sizeof buf, "# diag: tile %s GPIO%d with pull-up reads %d, pull-down %d -> %s\n", ID[i], PIN[i],
             floatHi[i], !loadedLow[i],
             floatHi[i] ? "FLOATING: no path to GND (2k divider resistor or ground wire missing)"
                        : (loadedLow[i] ? "ok, pulled to GND through the divider" : "held HIGH by something"));
    out.print(buf);
  }
  snprintf(buf, sizeof buf, "# diag: GPIO%d and GPIO%d %s\n", PIN[0], PIN[1],
           shorted ? "are SHORTED together (same breadboard row or a bridging wire)" : "are separate");
  out.print(buf);
  for (int i = 0; i < N; i++) pinMode(PIN[i], ANALOG);
  for (int i = 0; i < N; i++) analogReadMilliVolts(PIN[i]);
  paused = false;
}

float threshold() { return thresholdV; }
void setThreshold(float v) {
  thresholdV = v;
  prefs.putFloat("thr7", v);
}
uint32_t lockout() { return lockoutMs; }
void setLockout(uint32_t ms) {
  lockoutMs = ms;
  prefs.putUInt("lock", ms);
}
int leds() { return nLeds; }
void setLeds(int n) {
  nLeds = n;
  prefs.putInt("leds", n);
}

}  // namespace tiles
