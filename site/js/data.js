// The honest numbers, from docs/energy-budget.md. Estimates, not measurements.

export const STEP_MJ = { gentle: 3, walk: 30, stomp: 70 }

// 70 kg person, 18 mm plate travel
export const INPUT_J = 70 * 9.81 * 0.018 // ≈ 12.4 J

// Low-power counter (µA sleep) + radio report every 15 min
export const COUNTER_J_PER_DAY = 2.4

export const LOADS = [
  { id: 'counter', label: 'Its own counter + radio, 24 h', joules: 2.4, verdict: 'yes' },
  { id: 'led', label: 'One 1 mA wayfinding LED, 12 h', joules: 86, verdict: 'some' },
  { id: 'esp', label: 'Our prototype ESP32-S3 + WiFi, 24 h', joules: 43e3, verdict: 'no' },
  { id: 'street', label: 'One 50 W LED streetlight, 12 h', joules: 50 * 12 * 3600, verdict: 'no' }
]

// Sites in the model district. stepsPerDay = rough estimate of steps landing on ONE tile
// laid where walkers' feet fall. Clearly labelled as estimates on the page.
export const SITES = [
  { id: 'gates', name: 'Station ticket gates', short: 'Ticket gates', stepsPerDay: 10000 },
  { id: 'crossing', name: 'Scramble crossing corner', short: 'Crossing', stepsPerDay: 6000 },
  { id: 'shops', name: 'Shopping street', short: 'Shopping street', stepsPerDay: 2500 },
  { id: 'park', name: 'Park path', short: 'Park path', stepsPerDay: 300 },
  { id: 'lane', name: 'Residential lane', short: 'Residential lane', stepsPerDay: 100 },
  { id: 'alley', name: 'Back alley behind offices', short: 'Back alley', stepsPerDay: 30 }
]

// Hold time (ms) → energy (mJ). Tap = stomp, long press = gentle; log-interpolated between.
const HOLD_POINTS = [
  [110, STEP_MJ.stomp],
  [300, STEP_MJ.walk],
  [800, STEP_MJ.gentle]
]
export const HOLD_MIN = HOLD_POINTS[0][0]
export const HOLD_MAX = HOLD_POINTS[HOLD_POINTS.length - 1][0]

export function holdToMJ (ms) {
  if (ms <= HOLD_POINTS[0][0]) return HOLD_POINTS[0][1]
  for (let i = 1; i < HOLD_POINTS.length; i++) {
    const [t1, e1] = HOLD_POINTS[i]
    if (ms <= t1) {
      const [t0, e0] = HOLD_POINTS[i - 1]
      const k = (ms - t0) / (t1 - t0)
      return Math.exp(Math.log(e0) + (Math.log(e1) - Math.log(e0)) * k)
    }
  }
  return HOLD_POINTS[HOLD_POINTS.length - 1][1]
}

export function holdKind (ms) {
  if (ms <= 180) return 'Stomp'
  if (ms <= 480) return 'Walking step'
  return 'Gentle step'
}

// ---- formatting ----
const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const nf1 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
export const fmtInt = (n) => nf0.format(Math.round(n))
export const fmt1 = (n) => nf1.format(n)

// Two significant figures, as in docs/energy-budget.md (2,867 -> 2,900; 72.0 M -> 72 million)
export function fmtSteps (n) {
  const p = Math.pow(10, Math.max(0, Math.floor(Math.log10(n)) - 1))
  const r = Math.round(n / p) * p
  if (r >= 1e6) return String(Math.round(r / 1e5) / 10) + ' million'
  return fmtInt(r)
}

export function fmtJ (j) {
  if (j < 1) return { v: fmtInt(j * 1000), u: 'mJ' }
  if (j < 10) return { v: (Math.round(j * 100) / 100).toString(), u: 'J' }
  if (j < 100) return { v: fmt1(j), u: 'J' }
  if (j < 1000) return { v: fmtInt(j), u: 'J' }
  if (j < 1e6) return { v: fmt1(j / 1000), u: 'kJ' }
  return { v: fmt1(j / 1e6), u: 'MJ' }
}

// Counter runtime that an amount of energy buys, as a phrase
export function fmtRuntime (j) {
  const minutes = j / COUNTER_J_PER_DAY * 24 * 60
  if (minutes < 1) return minutes > 0 ? 'under a minute' : '0 min'
  if (minutes < 60) return fmtInt(minutes) + ' min'
  const hours = minutes / 60
  if (hours < 24) return Math.floor(hours) + ' h ' + fmtInt(minutes % 60) + ' min'
  const days = hours / 24
  return (days < 10 ? fmt1(days) : fmtInt(days)) + (days === 1 ? ' day' : ' days')
}

export function fmtDays (d) {
  if (d < 1) return fmt1(d * 24) + ' hours'
  if (d < 10) return fmt1(d) + ' days'
  return fmtInt(d) + ' days'
}
