// Full-bleed honeycomb behind the specs: calm graphite cells, footstep ripples that light
// cells in the accent and fade. Canvas 2D, one Path2D per cell size, ~1.5k fills a frame.

export function createHexField (canvas, { reduced }) {
  const ctx = canvas.getContext('2d')
  const S = 19 // corner radius, px
  const hexPath = new Path2D()
  for (let k = 0; k < 6; k++) {
    const a = k * Math.PI / 3
    const x = Math.cos(a) * S * 0.9; const y = Math.sin(a) * S * 0.9
    if (k === 0) hexPath.moveTo(x, y); else hexPath.lineTo(x, y)
  }
  hexPath.closePath()
  const AMBER = [255, 194, 26]
  let w = 0; let h = 0; let cells = []; let dpr = 1
  const ripples = []
  let nextRipple = 0
  let rnd = 12345
  const rand = () => { rnd = (rnd * 1664525 + 1013904223) >>> 0; return rnd / 4294967296 }

  function layout () {
    dpr = Math.min(window.devicePixelRatio || 1, 1.5)
    w = canvas.clientWidth; h = canvas.clientHeight
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    cells = []
    const dx = S * 1.5; const dy = S * Math.sqrt(3)
    for (let c = 0, x = 0; x < w + S; c++, x += dx) {
      for (let y = (c % 2) * dy / 2; y < h + S; y += dy) cells.push([x, y, rand()])
    }
  }

  function draw (time) {
    ctx.clearRect(0, 0, w, h)
    if (time > nextRipple) {
      nextRipple = time + 0.9 + rand() * 1.2
      ripples.push({ x: w * (0.35 + rand() * 0.65), y: h * rand(), t0: time, c: AMBER, k: 1 })
      if (ripples.length > 8) ripples.shift()
    }
    for (const [x, y, s] of cells) {
      let v = 0; let cr = 0; let cg = 0; let cb = 0
      for (const r of ripples) {
        const dt = time - r.t0
        const d = Math.hypot(x - r.x, y - r.y)
        const ring = (d - dt * 240 * r.k) / (34 * r.k)
        const e = Math.exp(-ring * ring) * Math.exp(-dt * 0.9 / r.k)
        v += e; cr += e * r.c[0]; cg += e * r.c[1]; cb += e * r.c[2]
      }
      const drift = 0.5 + 0.5 * Math.sin(x * 0.011 + y * 0.007 + time * 0.35 + s * 6.28)
      ctx.setTransform(dpr, 0, 0, dpr, x * dpr, y * dpr)
      const base = 0.028 + drift * 0.035
      ctx.fillStyle = `rgba(237,237,232,${base.toFixed(3)})`
      ctx.fill(hexPath)
      // a few cells "step" on their own, the rest follow the ripples
      const own = s > 0.985 ? Math.max(0, Math.sin(time * (0.6 + s) + s * 40)) ** 12 : 0
      const lit = Math.min(1, v * 0.9 + own)
      if (lit > 0.04) {
        const tot = v + own
        const r = Math.round((cr + own * 255) / tot); const g = Math.round((cg + own * 194) / tot); const b = Math.round((cb + own * 26) / tot)
        ctx.fillStyle = `rgba(${r},${g},${b},${(lit * 0.26).toFixed(3)})`
        ctx.fill(hexPath)
      }
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  }
  let clock = 0

  let running = false
  let visible = false
  function loop (now) {
    if (!visible) { running = false; return }
    clock = now / 1000
    draw(clock)
    requestAnimationFrame(loop)
  }
  new ResizeObserver(() => { layout(); if (reduced) draw(4) }).observe(canvas)
  new IntersectionObserver(([e]) => {
    visible = e.isIntersecting
    if (reduced) { draw(4); return }
    if (visible && !running) { running = true; requestAnimationFrame(loop) }
  }).observe(canvas.parentElement)
  layout()
  return {
    // a spec row arriving sends a ripple from where it sits on screen
    pulse (x, y, c = AMBER, k = 1) {
      if (reduced) return
      ripples.push({ x, y, t0: clock, c, k })
      if (ripples.length > 8) ripples.shift()
    }
  }
}
