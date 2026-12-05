import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { createRenderer, addView, reduceMotion, damp } from './view.js'
import { loadParts, buildTile, PALETTE } from './tile.js'

// Section 02: the mechanism, from the real STLs, with X-ray and exploded views and part labels.
// perf: 6 meshes + 2 edge overlays, no shadows; renders while animating or orbiting.

export function createMechanism ({ canvas, tagsEl, statusEl, onPress }) {
  const renderer = createRenderer(canvas, { maxDpr: 2 })
  renderer.setClearColor(0xF3F4F2, 1)
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(28, 1, 10, 4000)
  camera.position.set(255, 195, 300)

  scene.add(new THREE.HemisphereLight(0xFFFFFF, 0x8A93A0, 1.6))
  const key = new THREE.DirectionalLight(0xFFFFFF, 1.8)
  key.position.set(-200, 400, 260)
  scene.add(key)
  const fill = new THREE.DirectionalLight(0xDDE6F4, 0.7)
  fill.position.set(300, 120, -200)
  scene.add(fill)

  const controls = new OrbitControls(camera, canvas)
  controls.target.set(0, 30, 0)
  controls.enableDamping = true
  controls.enablePan = false
  controls.minDistance = 220
  controls.maxDistance = 900
  controls.minPolarAngle = 0.15
  controls.maxPolarAngle = 1.62
  controls.update()

  // materials: solid + x-ray variants (x-ray keeps the moving parts solid)
  const solid = {}
  for (const name of Object.keys(PALETTE)) {
    solid[name] = new THREE.MeshStandardMaterial({
      color: PALETTE[name],
      roughness: name === 'motor' ? 0.45 : name === 'screw' ? 0.35 : 0.7,
      metalness: name === 'motor' || name === 'screw' ? 0.5 : 0,
      transparent: true,
      opacity: 1
    })
  }
  solid.rack.color.set(0x2F6FD0)
  solid.pinion.color.set(0x2F6FD0)

  let tile = null
  const edges = []
  const tags = tagsEl ? [...tagsEl.querySelectorAll('li')] : []
  tags.forEach((li) => { li.innerHTML = '<span>' + li.textContent + '</span>' })
  // leader lines: one SVG line + anchor dot per tag
  const NS = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('class', 'leaders')
  svg.setAttribute('aria-hidden', 'true')
  if (tagsEl) tagsEl.before(svg)
  const leaders = tags.map(() => {
    const line = document.createElementNS(NS, 'line')
    const dot = document.createElementNS(NS, 'circle')
    dot.setAttribute('r', '4')
    svg.append(line, dot)
    return { line, dot }
  })
  let widths = null
  document.fonts.ready.then(() => { widths = null; view.invalidate() })

  const s = { anim: !reduceMotion.matches, press: 0, manual: 0, xray: 0, xrayT: 0, ex: 0, exT: 0, t: 0, interacting: false }

  controls.addEventListener('start', () => { s.interacting = true; view.invalidate() })
  controls.addEventListener('end', () => { s.interacting = false })
  controls.addEventListener('change', () => view.invalidate())

  function pressCurve (t) {
    // 2.6 s loop: fast press (0.12 s), hold, spring return, rest
    const T = 2.6
    const x = t % T
    if (x < 0.5) return 0
    if (x < 0.62) { const k = (x - 0.5) / 0.12; return k * k }
    if (x < 1.0) return 1
    if (x < 1.7) { const k = (x - 1.0) / 0.7; return 1 - (1 - (1 - k) ** 3) }
    return 0
  }

  const v = new THREE.Vector3()
  const pts = []
  // Callouts: anchors left of centre get labels in a left column, the rest on the right;
  // labels are stacked so they never overlap, with a straight leader to the part.
  function placeTags () {
    if (!tile || !tags.length) return
    const w = canvas.clientWidth; const h = canvas.clientHeight
    if (!widths) widths = tags.map((li) => li.firstChild.offsetWidth)
    const pad = w < 480 ? 10 : 22
    const gap = w < 480 ? 30 : 38
    pts.length = 0
    tags.forEach((li, i) => {
      tile.anchorWorld(li.dataset.part, v)
      v.project(camera)
      pts.push({ i, ax: (v.x * 0.5 + 0.5) * w, ay: (-v.y * 0.5 + 0.5) * h, ly: 0 })
    })
    const cx = w / 2
    for (const left of [true, false]) {
      const g = pts.filter((p) => (p.ax < cx) === left).sort((a, b) => a.ay - b.ay)
      let prev = -Infinity
      for (const p of g) { p.ly = Math.max(p.ay, prev + gap); prev = p.ly }
      const over = g.length ? g[g.length - 1].ly - (h - 28) : 0
      if (over > 0) for (const p of g) p.ly = Math.max(20, p.ly - over)
      for (const p of g) {
        const lw = widths[p.i]
        const lx = left ? pad : w - pad - lw
        tags[p.i].style.transform = `translate(${lx}px, ${p.ly - 14}px)`
        const ex = left ? lx + lw + 6 : lx - 6
        const L = leaders[p.i]
        L.line.setAttribute('x1', p.ax.toFixed(1)); L.line.setAttribute('y1', p.ay.toFixed(1))
        L.line.setAttribute('x2', ex.toFixed(1)); L.line.setAttribute('y2', p.ly.toFixed(1))
        L.dot.setAttribute('cx', p.ax.toFixed(1)); L.dot.setAttribute('cy', p.ay.toFixed(1))
      }
    }
  }

  const view = addView({
    canvas,
    renderer,
    scene,
    camera,
    resize (w, h) {
      const a = w / h
      controls.minDistance = a < 0.9 ? 300 : 220
      if (a < 0.9 && camera.position.length() < 520) camera.position.multiplyScalar(1.3)
      widths = null
    },
    update (dt) {
      if (!tile) return false
      controls.update()
      let moving = s.interacting
      if (s.anim) {
        s.t += dt
        s.press = pressCurve(s.t)
        moving = true
        if (onPress) onPress(s.press)
      } else {
        const prev = s.press
        s.press = damp(s.press, s.manual, 14, dt)
        if (Math.abs(prev - s.press) > 1e-4) moving = true
      }
      const xr = s.xray
      s.xray = damp(s.xray, s.xrayT, 8, dt)
      const exPrev = s.ex
      s.ex = damp(s.ex, s.exT, 6, dt)
      if (Math.abs(xr - s.xray) > 1e-4 || Math.abs(exPrev - s.ex) > 1e-4) moving = true
      tile.setPress(s.press)
      tile.setExplode(s.ex)
      const ghost = 1 - 0.84 * s.xray
      solid.plate.opacity = ghost
      solid.base.opacity = 1 - 0.78 * s.xray
      solid.plate.depthWrite = s.xray < 0.5
      solid.base.depthWrite = s.xray < 0.5
      for (const e of edges) e.material.opacity = s.xray * 0.55
      return moving
    },
    afterRender: placeTags
  })

  loadParts().then((geos) => {
    tile = buildTile(geos, { materials: solid })
    scene.add(tile.root)
    for (const name of ['plate', 'base']) {
      const eg = new THREE.EdgesGeometry(geos[name], 32)
      const line = new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ color: 0x15233A, transparent: true, opacity: 0, depthWrite: false }))
      tile.mesh[name].add(line)
      edges.push(line)
    }
    tile.mesh.plate.renderOrder = 2
    if (statusEl) statusEl.hidden = true
    if (tagsEl) { tagsEl.classList.add('ready'); svg.classList.add('ready') }
    view.invalidate()
  }).catch(() => {
    if (statusEl) statusEl.textContent = 'The CAD parts did not load. Serve this folder over HTTP (for example python3 -m http.server).'
  })

  return {
    view,
    setAnimate (on) { s.anim = on; if (!on) s.manual = s.press; view.invalidate() },
    setManual (p) { s.manual = p; s.anim = false; view.invalidate() },
    setXray (on) { s.xrayT = on ? 1 : 0; view.invalidate() },
    setExplode (on) { s.exT = on ? 1 : 0; view.invalidate() },
    get press () { return s.press }
  }
}
