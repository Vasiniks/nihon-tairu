import { createCity } from './city.js'
import { createStomp } from './stomp.js'
import { createMechanism } from './mechanism.js'
import { reduceMotion } from './view.js'
import {
  STEP_MJ, COUNTER_J_PER_DAY, LOADS, SITES, holdToMJ, holdKind,
  fmtInt, fmt1, fmtJ, fmtRuntime, fmtDays, fmtSteps
} from './data.js'

const $ = (id) => document.getElementById(id)

function webglOK () {
  try {
    const c = document.createElement('canvas')
    return !!(c.getContext('webgl2') || c.getContext('webgl'))
  } catch { return false }
}
const GL = webglOK()
if (!GL) document.documentElement.classList.add('no-webgl')

/* ================= hero ================= */
const hero = { steps: 0, joules: 0, dirty: false }
let heroCity = null
if (GL) {
  heroCity = createCity({
    canvas: $('hero-canvas'),
    mode: 'hero',
    onStep (site, mj) { hero.steps++; hero.joules += mj / 1000; hero.dirty = true }
  })
  const heroEl = document.querySelector('.hero')
  window.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return
    heroCity.setPointer(e.clientX / window.innerWidth * 2 - 1, e.clientY / window.innerHeight * 2 - 1)
  }, { passive: true })
  const onScroll = () => {
    const p = Math.min(1, Math.max(0, window.scrollY / heroEl.offsetHeight))
    heroCity.setScroll(p)
  }
  window.addEventListener('scroll', onScroll, { passive: true })
  onScroll()
}

setInterval(() => {
  if (!hero.dirty) return
  hero.dirty = false
  $('hero-steps').textContent = fmtInt(hero.steps)
  $('hero-energy').textContent = fmt1(hero.joules)
  const days = hero.joules / COUNTER_J_PER_DAY
  if (days < 1) {
    $('hero-days').textContent = fmt1(days * 24)
    $('hero-days-unit').textContent = 'hours'
  } else {
    $('hero-days').textContent = fmt1(days)
    $('hero-days-unit').textContent = days < 1.05 ? 'day' : 'days'
  }
}, 125)

if (reduceMotion.matches) {
  // A still frame: show what a minute of the district would give, without animating.
  hero.steps = 1200; hero.joules = 36; hero.dirty = true
  document.querySelector('.board-title').textContent = 'This model district, after about a minute'
}

/* ================= 01 step on it ================= */
const stepUI = {
  hit: $('step-hit'),
  marker: $('press-marker'),
  caption: $('press-caption'),
  count: 0,
  totalMJ: 0,
  downAt: 0,
  down: false,
  raf: 0
}
const stomp = GL ? createStomp({ canvas: $('step-canvas') }) : null

function markerFrac (ms) {
  const z1 = 1 / 3.5; const z2 = 2.1 / 3.5
  if (ms <= 180) return (ms / 180) * z1
  if (ms <= 480) return z1 + ((ms - 180) / 300) * (z2 - z1)
  return z2 + Math.min(1, (ms - 480) / 520) * (1 - z2)
}

function moveMarker () {
  const ms = performance.now() - stepUI.downAt
  const track = stepUI.marker.parentElement
  stepUI.marker.style.transform = `translateX(${markerFrac(ms) * (track.clientWidth - 3)}px)`
  if (stepUI.down) stepUI.raf = requestAnimationFrame(moveMarker)
}

function stepDown () {
  if (stepUI.down) return
  stepUI.down = true
  stepUI.downAt = performance.now()
  stepUI.marker.classList.add('on')
  stepUI.caption.textContent = 'Holding… let go to finish the step'
  if (stomp) stomp.press()
  cancelAnimationFrame(stepUI.raf)
  moveMarker()
}

function stepUp () {
  if (!stepUI.down) return
  stepUI.down = false
  cancelAnimationFrame(stepUI.raf)
  const ms = performance.now() - stepUI.downAt
  const track = stepUI.marker.parentElement
  stepUI.marker.style.transform = `translateX(${markerFrac(ms) * (track.clientWidth - 3)}px)`
  const mj = holdToMJ(ms)
  if (stomp) stomp.release(mj)
  stepUI.count++
  stepUI.totalMJ += mj
  renderStep(mj, ms)
}

function renderStep (mj, ms) {
  $('ro-mj').textContent = mj < 10 ? fmt1(mj) : fmtInt(mj)
  const kind = holdKind(ms)
  const pct = (mj / 1000) / (70 * 9.81 * 0.018) * 100
  $('ro-kind').textContent = `${kind}: held ${(ms / 1000).toFixed(2)} s, ${pct < 0.1 ? pct.toFixed(2) : pct.toFixed(1)}% of the ~12 J you put in`
  stepUI.caption.textContent = kind === 'Stomp' ? 'Stomp. Try holding longer for a gentle step' : 'Tap fast for a stomp, hold for a gentle press'
  $('ro-count').textContent = fmtInt(stepUI.count)
  const t = fmtJ(stepUI.totalMJ / 1000)
  $('ro-total').textContent = t.v
  $('ro-total-unit').textContent = t.u
  $('ro-runtime').textContent = fmtRuntime(stepUI.totalMJ / 1000)
  const frac = Math.min(1, stepUI.totalMJ / 1000 / COUNTER_J_PER_DAY)
  $('meter-fill').style.transform = `scaleX(${frac})`
  $('meter-pct').textContent = (frac >= 1 ? '100' : fmt1(frac * 100)) + '%'
}

stepUI.hit.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return
  e.preventDefault()
  stepUI.hit.setPointerCapture(e.pointerId)
  stepDown()
})
stepUI.hit.addEventListener('pointerup', stepUp)
stepUI.hit.addEventListener('pointercancel', stepUp)
stepUI.hit.addEventListener('lostpointercapture', stepUp)
stepUI.hit.addEventListener('contextmenu', (e) => e.preventDefault())

// Keyboard: Space or Enter on the tile; Space anywhere while the section is on screen.
let stepInView = false
new IntersectionObserver(([e]) => { stepInView = e.intersectionRatio > 0.5 }, { threshold: [0, 0.5, 1] })
  .observe(document.querySelector('.stage-step'))
const isField = (el) => el && (el.matches('input, textarea, select, [contenteditable]') || (el.matches('button, a') && el !== stepUI.hit))
window.addEventListener('keydown', (e) => {
  const onTile = document.activeElement === stepUI.hit
  if ((e.code === 'Space' && (onTile || (stepInView && !isField(document.activeElement)))) || (e.key === 'Enter' && onTile)) {
    e.preventDefault()
    if (!e.repeat) stepDown()
  }
})
window.addEventListener('keyup', (e) => {
  if ((e.code === 'Space' || e.key === 'Enter') && stepUI.down) { e.preventDefault(); stepUp() }
})
window.addEventListener('blur', stepUp)

$('step-reset').addEventListener('click', () => {
  stepUI.count = 0; stepUI.totalMJ = 0
  $('ro-mj').textContent = '0'
  $('ro-kind').textContent = 'Waiting for your first step'
  $('ro-count').textContent = '0'
  $('ro-total').textContent = '0'; $('ro-total-unit').textContent = 'mJ'
  $('ro-runtime').textContent = '0 min'
  $('meter-fill').style.transform = 'scaleX(0)'
  $('meter-pct').textContent = '0%'
  stepUI.marker.classList.remove('on')
})

/* ================= 02 how it works ================= */
const range = $('press-range')
const out = $('press-out')
let lastOut = 0
const mech = GL
  ? createMechanism({
    canvas: $('how-canvas'),
    tagsEl: $('how-tags'),
    statusEl: $('how-status'),
    onPress (p) {
      const now = performance.now()
      if (now - lastOut < 90) return
      lastOut = now
      range.value = (p * 18).toFixed(1)
      out.textContent = (p * 18).toFixed(1) + ' mm'
    }
  })
  : null
const tAnim = $('t-anim')
if (reduceMotion.matches) tAnim.setAttribute('aria-pressed', 'false')
function toggle (btn, fn) {
  btn.addEventListener('click', () => {
    const on = btn.getAttribute('aria-pressed') !== 'true'
    btn.setAttribute('aria-pressed', String(on))
    fn(on)
  })
}
toggle(tAnim, (on) => mech && mech.setAnimate(on))
toggle($('t-xray'), (on) => mech && mech.setXray(on))
toggle($('t-explode'), (on) => mech && mech.setExplode(on))
range.addEventListener('input', () => {
  const mm = Number(range.value)
  out.textContent = mm.toFixed(1) + ' mm'
  tAnim.setAttribute('aria-pressed', 'false')
  if (mech) mech.setManual(mm / 18)
})

/* ================= 03 siting ================= */
const placed = new Set(['gates', 'park'])
let assumeMJ = STEP_MJ.walk
const mapCity = GL ? createCity({ canvas: $('map-canvas'), mode: 'map' }) : null
const pinsEl = $('map-pins')
const listEl = $('site-list')
const pins = {}
const rows = {}

for (const site of SITES) {
  const pin = document.createElement('button')
  pin.type = 'button'
  pin.className = 'pin'
  pin.textContent = site.short
  pin.dataset.site = site.id
  pin.setAttribute('aria-label', `${site.name}: place a tile`)
  pin.addEventListener('click', () => setPlaced(site.id, !placed.has(site.id)))
  pinsEl.appendChild(pin)
  pins[site.id] = pin

  const li = document.createElement('li')
  li.className = 'site'
  li.innerHTML = `<span class="site-name">${site.name}</span><span class="site-sub"></span><button type="button" class="chip"></button>`
  li.querySelector('.chip').addEventListener('click', () => setPlaced(site.id, !placed.has(site.id)))
  listEl.appendChild(li)
  rows[site.id] = li
}
if (!GL) pinsEl.hidden = true

function setPlaced (id, on) {
  if (on) placed.add(id); else placed.delete(id)
  if (mapCity) {
    mapCity.setPlaced(id, on)
    if (on) mapCity.pulse(id)
  }
  renderSites()
}

function siteNumbers (site) {
  const j = site.stepsPerDay * assumeMJ / 1000
  return { j, days: j / COUNTER_J_PER_DAY, pays: site.stepsPerDay * assumeMJ / 1000 >= COUNTER_J_PER_DAY }
}

function renderSites () {
  let n = 0; let people = 0; let joules = 0; let paying = 0
  for (const site of SITES) {
    const on = placed.has(site.id)
    const { j, days, pays } = siteNumbers(site)
    const row = rows[site.id]
    const e = fmtJ(j)
    row.querySelector('.site-sub').innerHTML =
      `<b>${fmtInt(site.stepsPerDay)}</b> steps a day, <b class="e">${e.v} ${e.u}</b>. ` +
      `A day's steps run its counter for <b>${fmtDays(days)}</b>` +
      `<span class="verdict ${pays ? 'yes' : 'no'}">${pays ? 'Pays for itself' : 'Falls short'}</span>`
    const chip = row.querySelector('.chip')
    chip.setAttribute('aria-pressed', String(on))
    chip.textContent = on ? 'Tile placed' : 'Place a tile'
    chip.setAttribute('aria-label', `${site.name}: ${on ? 'remove the tile' : 'place a tile'}`)
    pins[site.id].setAttribute('aria-pressed', String(on))
    pins[site.id].setAttribute('aria-label', `${site.name}: ${on ? 'remove the tile' : 'place a tile'}`)
    if (on) {
      n++; people += site.stepsPerDay; joules += j
      if (pays) paying++
    }
  }
  const totals = $('totals')
  if (!n) {
    totals.innerHTML = 'No tiles placed yet. Pick a site on the map or in the list.'
    return
  }
  const e = fmtJ(joules)
  const need = fmtJ(n * COUNTER_J_PER_DAY)
  totals.innerHTML =
    `<b>${n}</b> ${n === 1 ? 'tile' : 'tiles'} would count about <b>${fmtInt(people)}</b> people a day and collect <b class="e">${e.v} ${e.u}</b> a day. ` +
    `${n === 1 ? 'Its counter needs' : 'Their counters need'} <b>${need.v} ${need.u}</b>. ` +
    (paying === n ? (n === 1 ? 'It pays for itself.' : 'Every one pays for itself.') : `${paying} of ${n} ${paying === 1 ? 'pays' : 'pay'} for itself; the rest would need sharing with a busier neighbour.`)
}

for (const b of document.querySelectorAll('.seg .chip')) {
  b.addEventListener('click', () => {
    assumeMJ = Number(b.dataset.mj)
    for (const o of document.querySelectorAll('.seg .chip')) o.setAttribute('aria-pressed', String(o === b))
    if (mapCity) mapCity.stepMJ = assumeMJ
    renderSites()
  })
}

if (mapCity) {
  for (const id of placed) mapCity.setPlaced(id, true)
  const tmp = mapCity.camera.position.clone()
  const pinW = {}
  document.fonts.ready.then(() => { for (const k in pinW) delete pinW[k]; mapCity.view.invalidate() })
  window.addEventListener('resize', () => { for (const k in pinW) delete pinW[k] })
  mapCity.view.afterRender = () => {
    const w = mapCity.canvas.clientWidth; const h = mapCity.canvas.clientHeight
    for (const band of mapCity.bands) {
      mapCity.anchorToScreen(band, tmp)
      const pin = pins[band.site]
      const half = (pinW[band.site] ||= pin.offsetWidth) / 2 + 8
      const x = Math.min(w - half, Math.max(half, (tmp.x * 0.5 + 0.5) * w))
      const y = Math.min(h - 24, Math.max(24, (-tmp.y * 0.5 + 0.5) * h))
      pin.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`
    }
  }
}
renderSites()

/* ================= 04 numbers chart ================= */
function renderChart () {
  const el = $('needs-chart')
  const lo = 1; const hi = 8 // log10 domain: 10 .. 100 million steps
  const x = (steps) => ((Math.log10(Math.max(10, steps)) - lo) / (hi - lo)) * 100
  const perStepJ = STEP_MJ.walk / 1000
  const rowsHtml = LOADS.map((l) => {
    const steps = l.joules / perStepJ
    return `<div class="ch-row ch-${l.verdict}">
      <p class="ch-label">${l.label}</p>
      <div class="ch-track"><i style="width:${x(steps).toFixed(2)}%"></i><span class="ch-val" style="left:${x(steps).toFixed(2)}%">${fmtSteps(steps)}</span></div>
    </div>`
  }).join('')
  const marks = [
    { steps: SITES[0].stepsPerDay, label: 'One tile at the ticket gates' },
    { steps: SITES[3].stepsPerDay, label: 'One tile on the park path' }
  ]
  const marksHtml = marks.map((m) => `<div class="ch-mark" style="left:${x(m.steps).toFixed(2)}%"><span>${m.label}<br><b>~${fmtInt(m.steps)} steps a day</b></span></div>`).join('')
  const ticks = ['10', '100', '1k', '10k', '100k', '1M', '10M', '100M']
  const ticksHtml = ticks.map((t, i) => `<span style="left:${(i / 7 * 100).toFixed(2)}%">${t}</span>`).join('')
  el.innerHTML = `<div class="ch-plot">${marksHtml}${rowsHtml}</div><div class="ch-axis" aria-hidden="true">${ticksHtml}</div>`
  el.setAttribute('role', 'img')
  el.setAttribute('aria-label', 'Steps a day needed, at 30 mJ a step: own counter and radio about 80; one wayfinding LED for a night about 2,900; the prototype ESP32 with WiFi about 1.4 million; one 50 W streetlight for a night about 72 million. One tile at the ticket gates gets about 10,000 steps a day; on the park path about 300.')
}
renderChart()
