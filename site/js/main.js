import * as THREE from 'three'
import { createScene } from './scene.js'
import { createHexField } from './hexfield.js'
import { pulseAt, stepIndex } from './materials.js'

// Native scroll drives a damped timeline t in [0, 6] (one unit per beat). No scroll library:
// the panels are CSS sticky, the canvas is fixed, and everything else reads t each frame.

const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
const small = matchMedia('(max-width: 820px)').matches
if (reduced) document.documentElement.classList.add('reduced')

const ease = (x) => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x)
const ramp = (t, a, b) => ease((t - a) / (b - a))
const damp = (c, target, lambda, dt) => c + (target - c) * (1 - Math.exp(-lambda * dt))

const stage = document.getElementById('stage')
const canvas = document.getElementById('gl')
const story = document.getElementById('story')
const beats = [...story.querySelectorAll('.beat')]
const panels = beats.map((b) => b.querySelector('.panel'))
const copies = beats.map((b) => b.querySelector('.copy'))
const loading = document.getElementById('loading')

// ---------- scroll → timeline ----------
let tops = []; let heights = []; let vh = innerHeight; let storyEnd = 0
let W = innerWidth; let H = innerHeight
function measure () {
  vh = innerHeight
  tops = beats.map((b) => b.getBoundingClientRect().top + scrollY)
  heights = beats.map((b) => b.offsetHeight)
  storyEnd = tops[tops.length - 1] + heights[heights.length - 1]
}
measure()

// reduced motion: one still per beat instead of a scrub
const STILL = [0.0, 1.0, 2.25, 3.36, 4.4, 5.5]
function targetT (y) {
  if (reduced) {
    const c = y + vh * 0.5
    let i = 0
    for (let k = 0; k < beats.length; k++) if (c >= tops[k]) i = k
    return STILL[i]
  }
  // the pinned part of each beat (its panel is on screen) covers 70% of the unit,
  // the hand-over to the next panel the last 30%
  for (let i = beats.length - 1; i >= 0; i--) {
    if (y < tops[i]) continue
    const s = y - tops[i]
    const pin = heights[i] - vh
    return s < pin ? i + 0.7 * s / pin : Math.min(i + 1, i + 0.7 + 0.3 * (s - pin) / vh)
  }
  return 0
}

const panelState = panels.map(() => ({ op: -1, ty: -1 }))
function updatePanels (y) {
  panels.forEach((p, i) => {
    const local = (y - tops[i]) / (heights[i] - vh)
    let fadeIn = i === 0 ? 1 : ramp(local, -0.3, 0.06)
    let fadeOut = 1 - ramp(local, 0.8, 1.0)
    if (reduced) { fadeIn = local > -0.35 ? 1 : 0; fadeOut = local < 1 ? 1 : 0 }
    const op = Math.round(fadeIn * fadeOut * 100) / 100
    const ty = reduced ? 0 : Math.round((1 - fadeIn) * 28)
    const st = panelState[i]
    if (op !== st.op) { st.op = op; p.style.opacity = op }
    if (ty !== st.ty) { st.ty = ty; copies[i].style.transform = ty ? `translate3d(0,${ty}px,0)` : '' }
  })
}

// ---------- overlays ----------
const NS = 'http://www.w3.org/2000/svg'
const svg = document.getElementById('dims')
const svgEl = (tag, cls, parent = svg) => {
  const e = document.createElementNS(NS, tag)
  if (cls) e.setAttribute('class', cls)
  parent.appendChild(e)
  return e
}
const V = (x, y, z) => new THREE.Vector3(x, y, z)
const P = () => ({ x: 0, y: 0, z: 0 })
const setLine = (l, a, b) => {
  l.setAttribute('x1', a.x.toFixed(1)); l.setAttribute('y1', a.y.toFixed(1))
  l.setAttribute('x2', b.x.toFixed(1)); l.setAttribute('y2', b.y.toFixed(1))
}
const lerp2 = (a, b, k, out) => { out.x = a.x + (b.x - a.x) * k; out.y = a.y + (b.y - a.y) * k; return out }

function buildOverlays (sc) {
  const pv = new THREE.Vector3()
  const sp = P()

  // --- beat 3: per-tile readouts ---
  const tagsEl = document.getElementById('tags')
  const tags = Array.from({ length: small ? 3 : 5 }, () => {
    const el = document.createElement('div')
    el.className = 'tag'
    el.innerHTML = '<div class="tag-in"><b></b><span></span><em>+30 mJ</em></div>'
    tagsEl.appendChild(el)
    return { el, b: el.querySelector('b'), s: el.querySelector('span'), idx: -1, count: -1, hit: null, op: -1 }
  })
  let picked = false
  function pickTags () {
    const box = small ? [0.12, 0.88, 0.16, 0.5] : [0.5, 0.92, 0.24, 0.8]
    const cand = []
    sc.cells.forEach(([x, z], i) => {
      const r = Math.hypot(x, z)
      if (r > 0.75 || r < 0.1) return
      sc.project(pv.set(x, 0.07, z), sp)
      if (sp.z > 1) return
      const u = sp.x / W; const v = sp.y / H
      if (u < box[0] || u > box[1] || v < box[2] || v > box[3]) return
      cand.push({ i, x: sp.x, y: sp.y, d: sc.camera.position.distanceTo(pv) })
    })
    cand.sort((a, b) => a.d - b.d)
    const minD = small ? 125 : 200
    const chosen = []
    for (const c of cand) {
      if (chosen.length === tags.length) break
      if (chosen.every((o) => Math.hypot(o.x - c.x, (o.y - c.y) * 1.7) > minD)) chosen.push(c)
    }
    tags.forEach((tg, k) => {
      tg.idx = chosen[k] ? chosen[k].i : -1
      tg.count = -1
      if (tg.idx >= 0) tg.s.textContent = 'T-' + String(tg.idx).padStart(4, '0')
    })
  }
  function setTagOp (tg, op) {
    const o = Math.round(op * 100) / 100
    if (o !== tg.op) { tg.op = o; tg.el.style.opacity = o }
  }
  function updateTags (t, time) {
    const op = ramp(t, 1.95, 2.2) * (1 - ramp(t, 2.45, 2.62))
    if (op <= 0.001) {
      if (picked) { picked = false; tags.forEach((tg) => setTagOp(tg, 0)) }
      return
    }
    if (!picked) { pickTags(); picked = true }
    const spread = 1 + sc.U.uSplit.value * 0.07
    const indiv = sc.U.uIndiv.value
    for (const tg of tags) {
      if (tg.idx < 0) { setTagOp(tg, 0); continue }
      const [x, z] = sc.cells[tg.idx]
      const sx = sc.seeds[tg.idx * 2]; const sy = sc.seeds[tg.idx * 2 + 1]
      const pr = pulseAt(sx, sy, time) * indiv
      sc.project(pv.set(x * spread, 0.07 - 0.018 * pr, z * spread), sp)
      tg.el.style.transform = `translate3d(${sp.x.toFixed(1)}px,${sp.y.toFixed(1)}px,0)`
      // keep the whole label on screen (it is ~150 px wide, centred on the anchor)
      const edge = Math.min(sp.x - 80, W - 80 - sp.x, sp.y - 130)
      setTagOp(tg, op * Math.max(0, Math.min(1, edge / 40)))
      const count = 240 + Math.floor(sx * 2600) + stepIndex(sx, sy, time)
      if (count !== tg.count) { tg.count = count; tg.b.textContent = count.toLocaleString('en-US') + ' steps' }
      const hit = pr > 0.45
      if (hit !== tg.hit) { tg.hit = hit; tg.el.classList.toggle('hit', hit) }
    }
  }

  // --- beats 4 and 5: engineering dimensions, drawn on with scroll ---
  // All in tile space (metres); corners on ±X, flats on ±Z, floor at y = 0, top at 70 mm.
  const C = 0.0577; const F = 0.05; const T = 0.07
  const dims = [
    { // across flats, on the right
      text: '100 mm', sub: 'A/F', win: [4.02, 4.22],
      pts: () => [V(0.0289, T, -F), V(0.098, T, -F), V(0.0289, T, F), V(0.098, T, F), V(0.09, T, -F), V(0.09, T, F)]
    },
    { // across corners, on the floor in front
      text: '115.5 mm', sub: 'A/C', win: [4.08, 4.28],
      pts: () => [V(-C, 0, 0), V(-C, 0, 0.078), V(C, 0, 0), V(C, 0, 0.078), V(-C, 0, 0.07), V(C, 0, 0.07)]
    },
    { // height, at the left corner
      text: '70 mm', sub: 'H', win: [4.14, 4.34],
      pts: () => [V(-C, 0, 0), V(-C - 0.032, 0, 0), V(-C, T, 0), V(-C - 0.032, T, 0), V(-C - 0.025, 0, 0), V(-C - 0.025, T, 0)]
    },
    { // plate travel, live, at the +X corner while the plate is pressed
      text: '18.0 mm', sub: 'TRAVEL', win: [3.12, 3.24], out: [3.85, 3.98], live: true,
      pts: (p) => {
        // at the right-hand corner (+X), beside the open side the close-up looks into;
        // extension lines run out to screen right of that camera
        const y = T - 0.018 * p
        const cx = C; const cz = 0; const dx = 0.6; const dz = -0.8
        const e = 0.017; const m = 0.013
        return [V(cx, T, cz), V(cx + dx * e, T, cz + dz * e), V(cx, y, cz), V(cx + dx * e, y, cz + dz * e), V(cx + dx * m, T, cz + dz * m), V(cx + dx * m, y, cz + dz * m)]
      }
    }
  ]
  const gDims = svgEl('g')
  for (const d of dims) {
    d.g = svgEl('g', null, gDims)
    d.e1 = svgEl('line', 'ext', d.g); d.e2 = svgEl('line', 'ext', d.g); d.l = svgEl('line', null, d.g)
    d.ticks = svgEl('path', null, d.g)
    d.label = svgEl('text', null, d.g)
    d.tv = svgEl('tspan', null, d.label); d.tv.textContent = d.text
    d.ts = svgEl('tspan', 'sub', d.label); d.ts.setAttribute('dx', '7'); d.ts.textContent = d.sub
    d.p = Array.from({ length: 6 }, P)
    d.shown = null
  }
  const centre = P()
  // nudge a label back inside the viewport (phones) without changing its anchor
  function keepOnScreen (label, x, anchor) {
    const wdt = label.getComputedTextLength() + 14
    const left = anchor === 'start' ? x : anchor === 'end' ? x - wdt : x - wdt / 2
    const dx = Math.max(0, 10 - left) - Math.max(0, left + wdt - (W - 10))
    if (dx) label.setAttribute('x', (x + dx).toFixed(1))
  }
  const tmp1 = P(); const tmp2 = P(); const tmp3 = P()
  function drawDim (d, k, press) {
    const show = k > 0.002
    if (show !== d.shown) { d.shown = show; d.g.style.display = show ? '' : 'none' }
    if (!show) return
    const w = d.pts(press)
    for (let i = 0; i < 6; i++) sc.project(w[i], d.p[i])
    const [a1, b1, a2, b2, la, lb] = d.p
    const ke = ease(Math.min(1, k * 1.6))
    setLine(d.e1, a1, lerp2(a1, b1, ke, tmp1))
    setLine(d.e2, a2, lerp2(a2, b2, ke, tmp1))
    const kl = ease(Math.max(0, k * 1.6 - 0.45))
    const mx = (la.x + lb.x) / 2; const my = (la.y + lb.y) / 2
    tmp2.x = mx + (la.x - mx) * kl; tmp2.y = my + (la.y - my) * kl
    tmp3.x = mx + (lb.x - mx) * kl; tmp3.y = my + (lb.y - my) * kl
    setLine(d.l, tmp2, tmp3)
    // 45° architectural ticks at both ends
    let ux = lb.x - la.x; let uy = lb.y - la.y
    const len = Math.hypot(ux, uy) || 1
    ux /= len; uy /= len
    const tx = (ux - uy) * 4.2; const ty = (uy + ux) * 4.2
    const tk = kl > 0.95 ? 1 : 0
    d.ticks.setAttribute('d', tk
      ? `M${(la.x - tx).toFixed(1)} ${(la.y - ty).toFixed(1)}L${(la.x + tx).toFixed(1)} ${(la.y + ty).toFixed(1)}M${(lb.x - tx).toFixed(1)} ${(lb.y - ty).toFixed(1)}L${(lb.x + tx).toFixed(1)} ${(lb.y + ty).toFixed(1)}`
      : '')
    // label sits off the middle of the dimension line, away from the tile
    let ox = mx - centre.x; let oy = my - centre.y
    const ol = Math.hypot(ox, oy) || 1
    ox /= ol; oy /= ol
    const lx = mx + ox * 14; const ly = my + oy * 14
    d.label.setAttribute('x', lx.toFixed(1))
    d.label.setAttribute('y', ly.toFixed(1))
    const anchor = ox > 0.35 ? 'start' : ox < -0.35 ? 'end' : 'middle'
    d.label.setAttribute('text-anchor', anchor)
    d.label.style.opacity = ramp(k, 0.55, 0.9).toFixed(2)
    if (d.live) {
      const txt = (18 * press).toFixed(1) + ' mm'
      if (txt !== d.last) { d.last = txt; d.tv.textContent = txt }
    }
    keepOnScreen(d.label, lx, anchor)
  }

  // pinion pitch circle: Ø18, in the YZ plane around the axle (X)
  const gPin = svgEl('g', 'acc')
  const pinCircle = svgEl('path', 'acc', gPin)
  pinCircle.setAttribute('pathLength', '1')
  const pinLeader = svgEl('path', 'acc', gPin)
  const pinText = svgEl('text', 'acc', gPin)
  pinText.textContent = 'Ø18 PITCH · 12T · m1.5'
  const circlePts = Array.from({ length: 33 }, (_, i) => {
    const a = i / 32 * Math.PI * 2
    return V(0, Math.cos(a) * 0.009, Math.sin(a) * 0.009)
  })
  let pinShown = null
  function drawPinion (k) {
    const show = k > 0.002
    if (show !== pinShown) { pinShown = show; gPin.style.display = show ? '' : 'none' }
    if (!show) return
    const o = sc.node.Pinion.getWorldPosition(pv.set(0, 0, 0)).clone()
    let d = ''
    let top = null
    circlePts.forEach((c, i) => {
      sc.project(pv.copy(o).add(c), sp)
      d += (i ? 'L' : 'M') + sp.x.toFixed(1) + ' ' + sp.y.toFixed(1)
      // phones: lead down into the free space under the tile; desktop: up and out
      if (!top || (small ? sp.y > top.y : sp.y < top.y)) top = { x: sp.x, y: sp.y }
    })
    pinCircle.setAttribute('d', d)
    pinCircle.style.strokeDasharray = '1 1'
    pinCircle.style.strokeDashoffset = (1 - ease(k * 1.5)).toFixed(3)
    const right = top.x < W * (small ? 0.62 : 0.72)
    const ex = top.x + (right ? 46 : -46); const ey = top.y + (small ? 96 : -52)
    const hx = ex + (right ? 18 : -18)
    const kl = ease(Math.max(0, k * 1.5 - 0.5))
    pinLeader.setAttribute('d', `M${top.x.toFixed(1)} ${top.y.toFixed(1)}L${(top.x + (ex - top.x) * kl).toFixed(1)} ${(top.y + (ey - top.y) * kl).toFixed(1)}${kl > 0.98 ? `L${hx.toFixed(1)} ${ey.toFixed(1)}` : ''}`)
    pinText.setAttribute('x', (hx + (right ? 8 : -8)).toFixed(1))
    pinText.setAttribute('y', (ey + 4).toFixed(1))
    pinText.setAttribute('text-anchor', right ? 'start' : 'end')
    pinText.style.opacity = ramp(k, 0.7, 1).toFixed(2)
    keepOnScreen(pinText, hx + (right ? 8 : -8), right ? 'start' : 'end')
  }

  // --- beat 6: exploded-view part labels ---
  const coEl = document.getElementById('callouts')
  const gLead = svgEl('g', 'leaders')
  const bboxCentre = (name) => {
    const g = sc.node[name].geometry
    g.computeBoundingBox()
    return g.boundingBox.getCenter(new THREE.Vector3())
  }
  const parts = [
    ['01', 'PLATE', 'Plate', V(-0.03, 0.07, 0.025)],
    ['02', 'RACK', 'Rack', bboxCentre('Rack').setY(0.055)],
    ['03', 'PINION', 'Pinion', V(0, 0, 0)],
    ['04', small ? 'NEMA17' : 'NEMA17 GENERATOR', 'Motor', V(-0.012, 0.047, 0.012)],
    ['05', 'SPRING TUBES ×3', 'Base', V(0.04395, 0.049, 0)],
    ['06', 'STOP SCREW', 'StopScrew', bboxCentre('StopScrew')],
    ['07', 'BASE', 'Base', V(-0.014, 0.025, 0.05)]
  ].map(([n, name, node, local]) => {
    const el = document.createElement('div')
    el.className = 'co'
    el.innerHTML = `<span><i>${n}</i>${name}</span>`
    coEl.appendChild(el)
    const line = svgEl('line', null, gLead)
    const dot = svgEl('circle', null, gLead)
    dot.setAttribute('r', '2.5')
    return { el, line, dot, node, local, a: P(), wdt: 0, hgt: 0, op: -1, x: 0, y: 0 }
  })
  let measured = false
  function measureParts () {
    for (const p of parts) { p.wdt = p.el.offsetWidth; p.hgt = p.el.offsetHeight }
    measured = parts[0].wdt > 0
  }
  document.fonts.ready.then(() => { measured = false })
  let leadShown = null
  function updateParts (t) {
    const base = ramp(t, 5.2, 5.34) * (1 - ramp(t, 5.86, 6.0))
    const show = base > 0.002
    if (show !== leadShown) {
      leadShown = show
      gLead.style.display = show ? '' : 'none'
      coEl.style.display = show ? '' : 'none'
    }
    if (!show) return
    if (!measured) measureParts()
    for (const p of parts) {
      sc.node[p.node].localToWorld(pv.copy(p.local))
      sc.project(pv, p.a)
    }
    // two columns hugging the assembly, stacked by height
    let minX = Infinity; let maxX = -Infinity; let cx = 0
    for (const p of parts) { minX = Math.min(minX, p.a.x); maxX = Math.max(maxX, p.a.x); cx += p.a.x }
    cx /= parts.length
    const gap = small ? 28 : 34
    const pad = small ? 10 : 28
    const leftEdge = small ? pad : Math.max(pad, sc.safe.left - 24)
    const sides = [parts.filter((p) => p.a.x < cx), parts.filter((p) => p.a.x >= cx)]
    sides.forEach((list, s) => {
      list.sort((a, b) => a.a.y - b.a.y)
      let prev = -Infinity
      for (const p of list) { p.y = Math.max(p.a.y, prev + gap); prev = p.y }
      const over = prev - (H - 90)
      if (over > 0) for (const p of list) p.y -= over
      for (const p of list) {
        if (s === 0) p.x = Math.max(leftEdge, Math.min(minX - 44, p.a.x - 44) - p.wdt)
        else p.x = Math.min(W - pad - p.wdt, Math.max(maxX + 44, p.a.x + 44))
      }
    })
    parts.forEach((p, i) => {
      const k = ramp(t, 5.2 + i * 0.018, 5.3 + i * 0.018) * (1 - ramp(t, 5.86, 6.0))
      const o = Math.round(k * 100) / 100
      if (o !== p.op) { p.op = o; p.el.style.opacity = o; p.line.style.opacity = o; p.dot.style.opacity = o }
      const left = p.x < p.a.x
      const ex = left ? p.x + p.wdt : p.x
      p.el.style.transform = `translate3d(${p.x.toFixed(1)}px,${(p.y - p.hgt / 2).toFixed(1)}px,0)`
      setLine(p.line, p.a, { x: p.a.x + (ex - p.a.x) * k, y: p.a.y + (p.y - p.a.y) * k })
      p.dot.setAttribute('cx', p.a.x.toFixed(1))
      p.dot.setAttribute('cy', p.a.y.toFixed(1))
    })
  }

  return function update (t, time) {
    updateTags(t, time)
    sc.project(pv.set(0, 0.035, 0), centre)
    for (const d of dims) {
      let k
      if (d.live) k = ramp(t, d.win[0], d.win[1]) * (1 - ramp(t, d.out[0], d.out[1]))
      else k = ramp(t, d.win[0], d.win[1]) * (1 - ramp(t, 4.6, 4.72))
      drawDim(d, k, sc.S.press)
    }
    drawPinion(ramp(t, 4.22, 4.38) * (1 - ramp(t, 4.6, 4.7)))
    updateParts(t)
  }
}

// ---------- specs: arrival animations + hex field ----------
const PULSE = { signal: [255, 194, 26], ok: [127, 211, 162] }
function setupSpecs () {
  const field = createHexField(document.getElementById('hexfield'), { reduced })
  const counters = [...document.querySelectorAll('[data-count]')]
  counters.forEach((el) => { el.dataset.final = el.textContent })
  const targets = [...document.querySelectorAll('.specs .blk, .hn, .lad li, .sc-i, .st-row, .verdict')]
  if (reduced || !('IntersectionObserver' in window)) {
    targets.forEach((r) => r.classList.add('in'))
    return
  }
  const fmt = (el, v) => {
    const dec = +(el.dataset.dec || 0)
    return (el.dataset.prefix || '') + v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + (el.dataset.suffix || '')
  }
  const countUp = (root) => {
    const list = root.matches('[data-count]') ? [root] : [...root.querySelectorAll('[data-count]')]
    for (const el of list) {
      const target = parseFloat(el.dataset.count)
      const t0 = performance.now()
      const tick = (now) => {
        const k = Math.min(1, (now - t0) / 1100)
        const e = 1 - Math.pow(2, -10 * k)
        el.textContent = k < 1 ? fmt(el, target * e) : el.dataset.final
        if (k < 1) requestAnimationFrame(tick)
      }
      el.textContent = fmt(el, 0)
      requestAnimationFrame(tick)
    }
  }
  let nextSlot = 0
  const io = new IntersectionObserver((entries) => {
    const now = performance.now()
    for (const e of entries) {
      if (!e.isIntersecting) continue
      const r = e.target
      io.unobserve(r)
      const delay = Math.max(0, nextSlot - now)
      nextSlot = now + delay + 85
      setTimeout(() => {
        r.classList.add('in')
        const b = r.getBoundingClientRect()
        if (r.classList.contains('blk')) {
          field.pulse(b.left + Math.min(b.width, 320) * 0.5, b.top + 24, PULSE.signal, 1)
        } else {
          countUp(r)
          // the numbers light the floor behind them: amber for today, green for the targets,
          // and the scale-up rows ripple wider as the scale grows
          const tgt = r.classList.contains('tgt') || r.classList.contains('hn-ok') || r.classList.contains('st-row')
          const k = r.classList.contains('st-row') ? 0.8 + [...r.parentNode.children].indexOf(r) * 0.45 : r.classList.contains('sc-i') ? 1 + [...r.parentNode.children].indexOf(r) * 0.8 : 0.8
          if (!r.classList.contains('verdict')) field.pulse(b.left + Math.min(b.width, 300) * 0.4, b.top + Math.min(b.height, 200) * 0.5, tgt ? PULSE.ok : PULSE.signal, k)
        }
      }, delay)
    }
  }, { rootMargin: '0px 0px -10% 0px' })
  targets.forEach((r) => io.observe(r))
}

// ---------- boot ----------
async function boot () {
  setupSpecs()
  let sc
  try {
    sc = await createScene({ canvas, small, reduced })
  } catch (err) {
    loading.textContent = 'The 3D view is unavailable on this device. The story continues below.'
    panels.forEach((p) => { p.style.opacity = 1 })
    throw err
  }
  const overlays = buildOverlays(sc)

  function resize () {
    W = stage.clientWidth; H = stage.clientHeight
    sc.resize(W, H)
    measure()
    // the model gets the screen beside the copy column (desktop) or above it (narrow)
    const bar = 52
    if (small || W < H) sc.setSafe({ left: 16, right: W - 16, top: bar + 16, bottom: H * 0.52 })
    else {
      const right = Math.max(...copies.slice(1).map((c) => c.getBoundingClientRect().right))
      sc.setSafe({ left: Math.min(W * 0.5, right + Math.max(32, W * 0.03)), right: W - Math.max(24, W * 0.03), top: bar + 28, bottom: H - 36 })
    }
    dirty = true
  }
  let dirty = true
  new ResizeObserver(resize).observe(stage)
  resize()

  let time = 0
  if (reduced) {
    // settle a few footsteps so the stills show ripples, then freeze the clock
    for (let k = 0; k <= 60; k++) sc.stepWalkers(k * 0.1)
    time = 6.05
  }
  let t = targetT(scrollY)
  let last = performance.now()
  let lastT = -1
  let stageShown = true

  function frame (now) {
    const dt = Math.min(0.05, (now - last) / 1000)
    last = now
    const y = scrollY
    const target = targetT(y)
    t = reduced || Math.abs(target - t) > 1.5 ? target : damp(t, target, 5.5, dt)
    if (Math.abs(target - t) < 1e-4) t = target
    updatePanels(y)
    const active = y < storyEnd - 1
    if (active !== stageShown) { stageShown = active; stage.style.visibility = active ? '' : 'hidden' }
    if (active && (!reduced || dirty || t !== lastT)) {
      if (!reduced) { time += dt; sc.stepWalkers(time) }
      sc.apply(t, time)
      sc.render()
      overlays(t, time)
      lastT = t
      dirty = false
    }
    requestAnimationFrame(frame)
  }
  requestAnimationFrame((now) => {
    last = now
    stage.classList.add('ready')
    loading.remove()
    frame(now)
  })
  window.__steptile = { sc, get t () { return t } }
}

boot()
