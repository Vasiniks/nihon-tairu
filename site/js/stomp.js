import * as THREE from 'three'
import { createRenderer, addView, reduceMotion } from './view.js'
import { loadParts, buildTile } from './tile.js'

// Section 01: one big StepTile, the real CAD parts, standing on the floor as in the demo.
// press() drops the plate; release(mJ) springs it back and flashes the LED by the energy made.
// perf: 6 meshes + 1 point light, 1024 shadow map; renders only while animating.

export function createStomp ({ canvas, onReady }) {
  const renderer = createRenderer(canvas, { maxDpr: 2, shadows: true })
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x0F1B2E)
  scene.fog = new THREE.Fog(0x0F1B2E, 520, 1100)
  const camera = new THREE.PerspectiveCamera(30, 1, 10, 3000)

  scene.add(new THREE.HemisphereLight(0xC9D5E8, 0x0C1422, 1.5))
  const key = new THREE.DirectionalLight(0xFFFFFF, 1.9)
  key.position.set(-160, 320, 200)
  key.castShadow = true
  key.shadow.mapSize.set(1024, 1024)
  Object.assign(key.shadow.camera, { left: -160, right: 160, top: 160, bottom: -160, near: 50, far: 900 })
  key.shadow.bias = -0.0005
  scene.add(key)
  const rim = new THREE.DirectionalLight(0x8FA6C8, 0.8)
  rim.position.set(220, 120, -240)
  scene.add(rim)

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(900, 48),
    new THREE.MeshStandardMaterial({ color: 0x1B2A42, roughness: 0.95 })
  )
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  scene.add(floor)

  // a faint hex floor grid around the tile, so it reads as "part of a floor"
  const ringGeo = new THREE.CylinderGeometry(57.75, 57.75, 1.2, 6, 1, true)
  ringGeo.rotateY(Math.PI / 6)
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x2C3F5E, side: THREE.DoubleSide })
  const rings = new THREE.InstancedMesh(ringGeo, ringMat, 18)
  {
    const m = new THREE.Matrix4(); let n = 0
    const D = 104
    for (let ring = 1; ring <= 2; ring++) {
      for (let a = 0; a < 6; a++) {
        const ang = a * Math.PI / 3
        for (let k = 0; k < ring; k++) {
          const ang2 = ang + 2 * Math.PI / 3
          const x = Math.sin(ang) * D * ring + Math.sin(ang2) * D * k
          const z = Math.cos(ang) * D * ring + Math.cos(ang2) * D * k
          m.makeTranslation(x, 0.7, z)
          rings.setMatrixAt(n++, m)
        }
      }
    }
    rings.count = n
  }
  scene.add(rings)

  let tile = null
  const state = { p: 0, v: 0, target: 0, flash: 0, level: 0, ready: false }

  function frame () {
    const w = canvas.parentElement.clientWidth
    const h = canvas.parentElement.clientHeight
    const a = w / h
    const dist = a < 1 ? 470 / Math.max(0.62, a) : 420
    camera.position.set(dist * 0.52, dist * 0.6, dist * 0.62)
    camera.lookAt(0, 34, 0)
  }

  const view = addView({
    canvas,
    renderer,
    scene,
    camera,
    resize () { frame() },
    update (dt) {
      if (!tile) return false
      // spring toward target (plate down while held, up when released)
      const k = 900; const c = reduceMotion.matches ? 60 : 26
      const acc = -k * (state.p - state.target) - c * state.v
      state.v += acc * dt
      state.p += state.v * dt
      if (state.p > 1) { state.p = 1; state.v = 0 } // hard stop
      if (state.p < -0.04) { state.p = -0.04; state.v *= -0.3 }
      tile.setPress(Math.max(0, state.p))
      state.flash *= Math.exp(-dt * 2.4)
      const glow = state.flash * state.level
      tile.ledMesh.material.emissiveIntensity = glow * 6
      tile.ledLight.intensity = glow * 9000
      const moving = Math.abs(state.v) > 0.002 || Math.abs(state.p - state.target) > 0.002 || state.flash > 0.01
      if (!moving) { state.flash = 0; tile.ledLight.intensity = 0; tile.ledMesh.material.emissiveIntensity = 0 }
      return moving
    }
  })

  loadParts().then((geos) => {
    tile = buildTile(geos, { led: true })
    scene.add(tile.root)
    frame()
    state.ready = true
    view.invalidate()
    if (onReady) onReady()
  })

  return {
    view,
    press () {
      state.target = 1
      if (reduceMotion.matches) state.v = 0
      view.invalidate()
    },
    release (mj) {
      state.target = 0
      state.flash = 1
      state.level = Math.max(0.12, Math.min(1, mj / 70)) // a gentle 3 mJ step barely glows
      view.invalidate()
    }
  }
}
