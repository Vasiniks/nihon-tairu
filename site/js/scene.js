import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import {
  IMPACTS, sharedUniforms, patchSurface, groutMaterial, concreteMaterial,
  contactShadowTexture, GrainShader, waveAt, pulseAt
} from './materials.js'

// The whole story on one canvas. Units: metres (the GLB is in metres, Y-up, hex centred).
// setTimeline(t) with t in [0, 6]: 0 floor, 1 flow, 2 individual, 3 zoom + press,
// 4 wireframe + dimensions, 5 exploded.
// perf: floor = 2 instanced meshes (plates + base blocks) + 1 grout mesh; tile = 8 meshes;
// bloom + grain on desktop only.

export const PITCH = 0.106 // 100 mm across flats + 6 mm grout
const CORNER = PITCH / Math.sqrt(3)

const ease = (x) => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x)
const clamp01 = (x) => Math.min(1, Math.max(0, x))
const ramp = (t, a, b) => ease((t - a) / (b - a))
const mulberry32 = (seed) => () => {
  seed = (seed + 0x6D2B79F5) >>> 0
  let t = seed
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

// Camera shots on the timeline. Floor shots are absolute [position, target]. Close-ups are
// framed from the subject instead: a target, a view direction and the subject's half-size
// (metres, rx across and ry up), fitted into the free part of the screen beside the copy
// for the actual aspect and FOV. padX/padY reserve screen pixels for labels around it.
const D = (x, y, z) => { const l = Math.hypot(x, y, z); return [x / l, y / l, z / l] }
const SHOTS = [
  { t: 0, pos: [0.62, 0.17, 1.12], target: [0.02, 0.0, -0.25] },
  { t: 1, pos: [0.05, 0.95, 0.88], target: [0.0, 0.0, -0.08] },
  { t: 2, pos: [-0.5, 0.34, 0.47], target: [0.0, 0.02, 0.02] },
  // b3: 18 mm then a hard stop. In through the open side, on the rack, pinion and stop.
  { t: 2.95, target: [0.024, 0.042, -0.004], dir: D(0.8, 0.27, 0.62), rx: 0.036, ry: 0.046, padX: 110, padY: 20 },
  { t: 3.8, target: [0.026, 0.04, -0.006], dir: D(0.84, 0.24, 0.56), rx: 0.034, ry: 0.044, padX: 110, padY: 20 },
  // b4: the whole tile with room for the dimension labels
  { t: 4.15, target: [0.0, 0.035, 0.0], dir: D(0.55, 0.5, 0.67), rx: 0.072, ry: 0.06, padX: 120, padY: 40 },
  { t: 4.75, target: [0.0, 0.035, 0.0], dir: D(0.62, 0.46, 0.64), rx: 0.072, ry: 0.06, padX: 120, padY: 40 },
  // b5: the exploded parts, tall, with label columns either side
  { t: 5.35, target: [0.0, 0.088, 0.0], dir: D(0.6, 0.36, 0.71), rx: 0.07, ry: 0.098, padX: 170, padY: 24 },
  { t: 6, target: [0.0, 0.088, 0.0], dir: D(0.74, 0.34, 0.58), rx: 0.07, ry: 0.098, padX: 170, padY: 24 }
]

export async function createScene ({ canvas, small, reduced }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !small, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, small ? 1.5 : 1.75))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.05
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.localClippingEnabled = true

  const scene = new THREE.Scene()
  const bg = new THREE.Color(0x0A0B0D)
  scene.background = bg
  scene.fog = new THREE.Fog(bg, 1.2, 3.4)
  const pmrem = new THREE.PMREMGenerator(renderer)
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  scene.environmentIntensity = 0.16

  const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 20)

  // light: one key from front-left above, a strong cool rim from behind
  const key = new THREE.DirectionalLight(0xFFF6EA, 2.1)
  key.position.set(-0.9, 1.6, 1.1)
  key.castShadow = true
  key.shadow.mapSize.set(small ? 1024 : 2048, small ? 1024 : 2048)
  Object.assign(key.shadow.camera, { left: -0.22, right: 0.22, top: 0.22, bottom: -0.22, near: 0.5, far: 4 })
  key.shadow.bias = -0.0004
  key.shadow.normalBias = 0.002
  key.shadow.radius = 4
  scene.add(key)
  const rim = new THREE.SpotLight(0xC8D6FF, 7, 6, 0.6, 0.7, 1.2)
  rim.position.set(0.9, 0.85, -1.8)
  rim.target.position.set(0, 0, 0.2)
  scene.add(rim, rim.target)
  scene.add(new THREE.HemisphereLight(0x8E96A6, 0x050506, 0.1))

  const U = sharedUniforms()

  // ground
  const ground = new THREE.Mesh(new THREE.CircleGeometry(8, 64), concreteMaterial())
  ground.rotation.x = -Math.PI / 2
  ground.receiveShadow = true
  scene.add(ground)
  const contact = new THREE.Mesh(
    new THREE.PlaneGeometry(0.2, 0.2),
    new THREE.MeshBasicMaterial({ map: contactShadowTexture(), transparent: true, depthWrite: false, opacity: 0.7 })
  )
  contact.rotation.x = -Math.PI / 2
  contact.position.y = 0.0006
  scene.add(contact)

  // ---------- the real tile ----------
  const gltf = await new GLTFLoader().loadAsync('assets/models/steptile.glb')
  const tile = gltf.scene
  const node = {}
  tile.traverse((o) => { if (o.name) node[o.name] = o })
  const rest = {}
  for (const n of ['Plate', 'Rack', 'Pinion', 'Motor', 'StopScrew', 'LED_Red', 'LED_Yellow', 'Base']) rest[n] = node[n].position.clone()

  // the scan plane: solids keep below it, edges keep above it
  const clipSolid = new THREE.Plane(new THREE.Vector3(0, -1, 0), 10)
  const clipWire = new THREE.Plane(new THREE.Vector3(0, 1, 0), -10)

  const PLA_GRAPHITE = 0x34373D
  const mats = {
    Plate: patchSurface(new THREE.MeshStandardMaterial({ color: PLA_GRAPHITE, roughness: 0.5, clippingPlanes: [clipSolid] }), U, { kind: 'plate', led: true }),
    Base: patchSurface(new THREE.MeshStandardMaterial({ color: 0x24262B, roughness: 0.6, clippingPlanes: [clipSolid] }), U, { kind: 'print' }),
    Rack: patchSurface(new THREE.MeshStandardMaterial({ color: 0xD9D5CC, roughness: 0.48, clippingPlanes: [clipSolid] }), U, { kind: 'print' }),
    Motor: new THREE.MeshStandardMaterial({ color: 0x3A3C42, roughness: 0.42, metalness: 0.35, envMapIntensity: 2.5, clippingPlanes: [clipSolid] }),
    StopScrew: new THREE.MeshStandardMaterial({ color: 0xB3B8BF, roughness: 0.28, metalness: 1, envMapIntensity: 3, clippingPlanes: [clipSolid] }),
    LED_Yellow: new THREE.MeshStandardMaterial({ color: 0x4A3C10, emissive: 0xFFC21A, emissiveIntensity: 0, roughness: 0.25, clippingPlanes: [clipSolid] }),
    LED_Red: new THREE.MeshStandardMaterial({ color: 0x3A1210, emissive: 0xFF3A2A, emissiveIntensity: 0, roughness: 0.25, clippingPlanes: [clipSolid] })
  }
  // the pinion rotates, so it gets a plain material (the surface patch assumes unrotated parts)
  mats.Pinion = new THREE.MeshStandardMaterial({ color: 0xD9D5CC, roughness: 0.45, clippingPlanes: [clipSolid] })
  const edgeMat = new THREE.LineBasicMaterial({ color: 0xEDEDE6, transparent: true, opacity: 0.8, clippingPlanes: [clipWire], depthWrite: false })
  const edges = []
  tile.traverse((o) => {
    if (!o.isMesh) return
    o.material = mats[o.name] || o.material
    o.castShadow = true
    o.receiveShadow = true
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(o.geometry, 24), edgeMat)
    e.visible = false
    o.add(e)
    edges.push(e)
  })
  scene.add(tile)

  // scan ring (accent) that sweeps the tile
  const ringPts = []
  for (let i = 0; i <= 6; i++) { const a = i * Math.PI / 3; ringPts.push(new THREE.Vector3(Math.cos(a) * 0.0655, 0, Math.sin(a) * 0.0655)) }
  const scanRing = new THREE.Line(new THREE.BufferGeometry().setFromPoints(ringPts), new THREE.LineBasicMaterial({ color: 0xFFC21A, transparent: true, opacity: 0.95 }))
  scanRing.visible = false
  scene.add(scanRing)

  // ---------- the floor (instanced copies of the real plate) ----------
  const R = small ? 7 : 12
  const cells = []
  for (let q = -R; q <= R; q++) {
    for (let r = -R; r <= R; r++) {
      if (Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) > R) continue
      if (q === 0 && r === 0) continue // the real tile sits here
      cells.push([0.8660254 * q * PITCH, (0.5 * q + r) * PITCH])
    }
  }
  const N = cells.length
  const rand = mulberry32(5122026)
  const seeds = new Float32Array(N * 2)
  for (let i = 0; i < N * 2; i++) seeds[i] = rand()

  const plateGeo = node.Plate.geometry.clone()
  plateGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 2))
  const plateMat = patchSurface(new THREE.MeshStandardMaterial({ color: PLA_GRAPHITE, roughness: 0.5 }), U, { kind: 'plate', motion: 'floor', led: true })
  const plates = new THREE.InstancedMesh(plateGeo, plateMat, N)
  // base prism stays below the pressed plate (plate top 52 mm at full travel)
  const blockGeo = new THREE.CylinderGeometry(0.0548, 0.0548, 0.046, 6)
  blockGeo.rotateY(Math.PI / 6)
  blockGeo.translate(0, 0.023, 0)
  const blocks = new THREE.InstancedMesh(blockGeo, patchSurface(new THREE.MeshStandardMaterial({ color: 0x141518, roughness: 0.7 }), U, { kind: 'print', motion: 'prism' }), N)
  const m4 = new THREE.Matrix4()
  cells.forEach(([x, z], i) => { m4.makeTranslation(x, 0, z); plates.setMatrixAt(i, m4); blocks.setMatrixAt(i, m4) })
  plates.frustumCulled = false
  blocks.frustumCulled = false
  plates.receiveShadow = true
  scene.add(blocks, plates)

  // grout ribbons along every cell edge (including the centre cell)
  {
    const pos = []
    const cel = []
    const w = 0.0032
    const y = 0.0688
    const all = cells.concat([[0, 0]])
    for (const [cx, cz] of all) {
      for (let k = 0; k < 6; k++) {
        const a0 = k * Math.PI / 3; const a1 = (k + 1) * Math.PI / 3
        const ax = cx + Math.cos(a0) * CORNER; const az = cz + Math.sin(a0) * CORNER
        const bx = cx + Math.cos(a1) * CORNER; const bz = cz + Math.sin(a1) * CORNER
        const dx = bx - ax; const dz = bz - az; const l = Math.hypot(dx, dz)
        const nx = -dz / l * w; const nz = dx / l * w
        // each cell owns the inner half of the grout around it (n points inward), so its outline
        // can light with its own press without fighting the neighbour's ribbon
        pos.push(ax + nx, y, az + nz, bx + nx, y, bz + nz, bx, y, bz)
        pos.push(ax + nx, y, az + nz, bx, y, bz, ax, y, az)
        for (let v = 0; v < 6; v++) cel.push(cx, cz)
      }
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('aCell', new THREE.Float32BufferAttribute(cel, 2))
    g.computeVertexNormals()
    const grout = new THREE.Mesh(g, groutMaterial(U))
    grout.frustumCulled = false
    scene.add(grout)
    // normals of a flat ribbon may face down depending on winding; force up
    const nArr = g.attributes.normal.array
    for (let i = 0; i < nArr.length; i += 3) { nArr[i] = 0; nArr[i + 1] = 1; nArr[i + 2] = 0 }
  }

  // ---------- post ----------
  let composer = null
  let grain = null
  let bloom = null
  if (!small) {
    composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }))
    composer.addPass(new RenderPass(scene, camera))
    bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.5, 0.42, 1.1)
    composer.addPass(bloom)
    composer.addPass(new OutputPass())
    grain = new ShaderPass(GrainShader)
    composer.addPass(grain)
  }

  // ---------- footsteps: virtual walkers crossing the floor ----------
  const floorR = R * PITCH * 0.82
  const walkers = [0, 1].map((i) => ({ x: 0, z: 0, dx: 0, dz: 0, next: i * 0.37, side: 1, left: 0 }))
  let impCursor = 0
  function respawn (w) {
    const a = rand() * Math.PI * 2
    const b = a + Math.PI + (rand() - 0.5) * 0.9
    w.x = Math.cos(a) * floorR; w.z = Math.sin(a) * floorR
    const tx = Math.cos(b) * floorR; const tz = Math.sin(b) * floorR
    const l = Math.hypot(tx - w.x, tz - w.z)
    w.dx = (tx - w.x) / l; w.dz = (tz - w.z) / l
    w.left = l
  }
  walkers.forEach(respawn)
  function stepWalkers (time) {
    for (const w of walkers) {
      if (time < w.next) continue
      w.next = time + 0.5 + rand() * 0.08
      const stride = 0.36
      w.x += w.dx * stride; w.z += w.dz * stride; w.left -= stride
      w.side = -w.side
      if (w.left < 0) { respawn(w); continue }
      const im = U.uImp.value[impCursor]
      impCursor = (impCursor + 1) % IMPACTS
      im.set(w.x - w.dz * 0.05 * w.side, w.z + w.dx * 0.05 * w.side, time, 1)
    }
  }

  // ---------- state ----------
  const tmpA = new THREE.Vector3()
  const camPos = new THREE.Vector3(); const camTarget = new THREE.Vector3()
  const xAxis = new THREE.Vector3(1, 0, 0)
  const centreSeed = [0.42, 0.17]
  let w = 1; let h = 1
  const S = { t: 0, press: 0, explode: 0, scan: 0, scanY: 10, wire: false, glow: 0 }

  // screen area the subject may use, in px (set by the page from where the copy sits)
  const safe = { left: 0, right: 1, top: 0, bottom: 1 }
  const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
  const shot = (k, o) => {
    if (k.pos) {
      o.p.set(...k.pos); o.q.set(...k.target)
      o.ox = 0; o.oy = w < h ? -h * 0.1 : 0
      return o
    }
    const padX = (k.padX || 0) * (w < h ? 0.5 : 1); const padY = k.padY || 0
    const ax = Math.max(40, (safe.right - safe.left) / 2 - padX)
    const ay = Math.max(40, (safe.bottom - safe.top) / 2 - padY)
    const d = Math.max(k.rx / ax, k.ry / ay) * (h / 2) / tanV
    o.q.set(...k.target)
    o.p.set(k.dir[0] * d, k.dir[1] * d, k.dir[2] * d).add(o.q)
    // the subject sits in the middle of the free area
    o.ox = w / 2 - (safe.left + safe.right) / 2
    o.oy = h / 2 - (safe.top + safe.bottom) / 2
    return o
  }
  const sA = { p: new THREE.Vector3(), q: new THREE.Vector3(), ox: 0, oy: 0 }
  const sB = { p: new THREE.Vector3(), q: new THREE.Vector3(), ox: 0, oy: 0 }
  let offX = 0; let offY = 0
  function keyframe (t, outPos, outTarget) {
    let i = 0
    while (i < SHOTS.length - 2 && t >= SHOTS[i + 1].t) i++
    const a = SHOTS[i]; const b = SHOTS[i + 1]
    const k = ease((t - a.t) / (b.t - a.t))
    shot(a, sA); shot(b, sB)
    outPos.lerpVectors(sA.p, sB.p, k)
    outTarget.lerpVectors(sA.q, sB.q, k)
    // ease the distance in log space so a big zoom feels even
    const dA = sA.p.distanceTo(sA.q); const dB = sB.p.distanceTo(sB.q)
    const dir = tmpA.subVectors(outPos, outTarget)
    if (dir.lengthSq() > 1e-10) outPos.copy(outTarget).addScaledVector(dir.normalize(), dA * Math.pow(dB / dA, k))
    offX = sA.ox + (sB.ox - sA.ox) * k
    offY = sA.oy + (sB.oy - sA.oy) * k
  }
  function setSafe (r) { Object.assign(safe, r) }

  function apply (t, time) {
    S.t = t
    U.uTime.value = time
    U.uWave.value = 0.55 + 0.45 * ramp(t, 0.5, 1.0) - ramp(t, 1.55, 2.1)
    U.uSeam.value = (0.4 + 0.6 * ramp(t, 0.55, 1.0)) * (1 - ramp(t, 1.5, 1.95))
    U.uIndiv.value = ramp(t, 1.7, 2.2)
    // the footstep waves sink the plates 4x deeper, back to the real 18 mm before the single-tile beats
    const depth = 1 + 3 * (1 - ramp(t, 1.5, 2.0))
    U.uDepth.value = depth
    U.uSplit.value = ramp(t, 1.8, 2.35) * (1 - ramp(t, 2.55, 2.9))
    U.uFocus.value = ramp(t, 2.45, 3.1)

    // the real tile: floor behaviour, then a scroll-scrubbed press, scan, explosion
    const floorPress = Math.min(1, waveAt(0, 0, time, U.uImp.value) * U.uWave.value + pulseAt(centreSeed[0], centreSeed[1], time) * U.uIndiv.value) * (1 - ramp(t, 2.6, 3.0))
    const scrubPress = ramp(t, 3.15, 3.45) * (1 - ramp(t, 3.7, 3.95))
    S.press = Math.max(floorPress, scrubPress)
    S.glow = Math.max(floorPress, ramp(t, 3.3, 3.45) * (1 - ramp(t, 3.55, 3.95)))
    const down = ramp(t, 4.05, 4.5); const up = ramp(t, 4.62, 4.97)
    S.scan = down * (1 - up)
    S.wire = S.scan > 0.001 && S.scan < 0.999 ? true : S.scan >= 0.999
    S.explode = ramp(t, 4.98, 5.4)

    const p = S.press
    const e = S.explode
    // exploded view: everything lifts out of the base in order (plate, rack, drive, screw),
    // then the pinion slides off along its axle (+X) and the motor the other way, so no teeth cross
    const lift = (a) => ease(clamp01((e - a) / 0.55))
    const slide = ease(clamp01((e - 0.45) / 0.55))
    node.Plate.position.set(rest.Plate.x, rest.Plate.y - 0.018 * p * depth + lift(0) * 0.095, rest.Plate.z)
    node.LED_Red.position.copy(node.Plate.position)
    node.LED_Yellow.position.copy(node.Plate.position)
    node.Rack.position.set(rest.Rack.x, rest.Rack.y - 0.018 * p * depth + lift(0.12) * 0.055, rest.Rack.z)
    node.Pinion.position.set(rest.Pinion.x + slide * 0.038, rest.Pinion.y + lift(0.2) * 0.048, rest.Pinion.z)
    node.Pinion.quaternion.setFromAxisAngle(xAxis, -2.0 * p)
    node.Motor.position.set(rest.Motor.x - slide * 0.045, rest.Motor.y + lift(0.2) * 0.048, rest.Motor.z)
    node.StopScrew.position.set(rest.StopScrew.x + slide * 0.03, rest.StopScrew.y + lift(0.3) * 0.02, rest.StopScrew.z)
    U.uTileGlow.value = S.glow
    mats.LED_Yellow.emissiveIntensity = S.glow * 9
    mats.LED_Red.emissiveIntensity = S.glow * 2.5

    // scan: solid below the plane, edges above it
    const scanY = 0.076 - S.scan * 0.082
    const scanning = S.scan > 0.0005
    clipSolid.constant = scanning ? scanY : 10
    clipWire.constant = scanning ? -scanY : -10
    for (const ed of edges) ed.visible = scanning
    scanRing.visible = scanning && S.scan < 0.995
    scanRing.position.y = scanY
    contact.material.opacity = 0.7 * (1 - S.scan * 0.6) * ramp(t, 2.6, 3.0)

    // camera
    keyframe(t, camPos, camTarget)
    camera.position.copy(camPos)
    camera.lookAt(camTarget)
    camera.setViewOffset(w, h, offX, offY, w, h)

    // close-ups get more key and a stronger rim so the printed texture reads
    const close = ramp(t, 2.5, 3.1)
    key.intensity = 2.1 + close * 1.5
    rim.intensity = 7 + close * 14
    // fog: far in the wide shots, irrelevant in close-up
    scene.fog.near = 0.9 + ramp(t, 2.5, 3.2) * 2
    scene.fog.far = 3.2 + ramp(t, 2.5, 3.2) * 4
    if (grain) grain.uniforms.uTime.value = time
    camera.updateMatrixWorld()
    tile.updateMatrixWorld(true)
  }

  function render () {
    if (composer) composer.render()
    else renderer.render(scene, camera)
  }

  function resize (nw, nh) {
    w = nw; h = nh
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    if (composer) {
      composer.setSize(w, h)
      composer.setPixelRatio(renderer.getPixelRatio())
    }
  }

  const v = new THREE.Vector3()
  function project (p, out) {
    v.copy(p).project(camera)
    out.x = (v.x * 0.5 + 0.5) * w
    out.y = (-v.y * 0.5 + 0.5) * h
    out.z = v.z
    return out
  }

  key.shadow.camera.updateProjectionMatrix()
  renderer.compile(scene, camera)

  return {
    renderer, scene, camera, apply, render, resize, project, stepWalkers, setSafe,
    node, cells, seeds, S, U, tile, safe
  }
}
