import * as THREE from 'three'

// One rAF loop for every canvas on the page. A view renders only while it's on screen
// and the tab is visible. With reduced motion, views render on demand (invalidate()).

export const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
export const isTouch = navigator.maxTouchPoints > 0
export const isSmall = () => window.innerWidth < 700

const views = new Set()
let last = 0
let running = false

export function createRenderer (canvas, { maxDpr = 2, alpha = false, shadows = false } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.NeutralToneMapping
  renderer.toneMappingExposure = 1
  if (shadows) {
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFShadowMap // soft by default since r180
  }
  return renderer
}

// view: { canvas, renderer, scene, camera, update(dt, t) -> bool (true = keep animating), resize?(w, h) }
export function addView (view) {
  view.visible = false
  view.dirty = true
  view.invalidate = () => { view.dirty = true; kick() }
  const host = view.canvas.parentElement
  const ro = new ResizeObserver(() => {
    const w = Math.max(1, host.clientWidth)
    const h = Math.max(1, host.clientHeight)
    view.renderer.setSize(w, h, false)
    if (view.camera.isPerspectiveCamera) {
      view.camera.aspect = w / h
      view.camera.updateProjectionMatrix()
    }
    if (view.resize) view.resize(w, h)
    view.invalidate()
  })
  ro.observe(host)
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) view.visible = e.isIntersecting
    if (view.visible) view.invalidate()
  }, { rootMargin: '80px 0px' })
  io.observe(view.canvas)
  views.add(view)
  kick()
  return view
}

function kick () {
  if (running) return
  running = true
  last = performance.now()
  requestAnimationFrame(frame)
}

function frame (now) {
  const dt = Math.min(0.05, (now - last) / 1000)
  last = now
  let any = false
  if (!document.hidden) {
    for (const v of views) {
      if (!v.visible) continue
      const animating = v.update ? v.update(dt, now / 1000) : false
      if (animating || v.dirty) {
        v.renderer.render(v.scene, v.camera)
        if (v.afterRender) v.afterRender()
        v.dirty = false
      }
      if (animating) any = true
    }
  }
  if (any) requestAnimationFrame(frame)
  else running = false
}

document.addEventListener('visibilitychange', () => { if (!document.hidden) kick() })

// Allocation-free damping toward a target
export function damp (current, target, lambda, dt) {
  return current + (target - current) * (1 - Math.exp(-lambda * dt))
}

export function mulberry32 (seed) {
  let a = seed >>> 0
  return function () {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
