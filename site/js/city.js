import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { createRenderer, addView, reduceMotion, isSmall, damp, mulberry32 } from './view.js'

// A small low-poly model district: station plaza with ticket gates, a scramble crossing,
// a shopping street, a park, a residential lane and an office back alley. 1 unit = 1 m.
// Walkers follow polylines; when one crosses a band of StepTiles, that tile dips and flashes.
// perf: ~11 draw calls; walkers + tiles instanced; static shadow map rendered once.

const C = {
  night: 0x15233A,
  slab: 0x1E2B40,
  slabSide: 0x101A2B,
  road: 0x273449,
  walk: 0x5F6C80,
  plaza: 0x6E7B8F,
  street: 0x75839A,
  lawn: 0x34514F,
  lawn2: 0x2E4847,
  path: 0x7F8A99,
  pond: 0x1C3550,
  zebra: 0xC5CDD8,
  tactile: 0x9E8C55,
  bldg: [0x8F9BAE, 0x9AA6B8, 0xA7B2C2, 0x8693A8, 0xB3BDCB],
  shop: [0xA49A8E, 0x98A3B3, 0xB0A795, 0x8E9AAC, 0xA9B2BF],
  house: [0xB9BFC8, 0xA9AFB8, 0xC3C6CB, 0x9DA6B2],
  station: 0xC9CFD8,
  gate: 0x3A4A64,
  tree: [0x3F6458, 0x4A6E5E, 0x37594F, 0x557563],
  trunk: 0x3B342D,
  viaduct: 0x7A8496,
  train: 0xDCE2EA,
  stripe: 0x3A5078,
  coat: [0xDDE2EA, 0x2E3A4F, 0x8D96A3, 0x5A6475, 0xB9AB92, 0x6B7A8F, 0xEEEFF1, 0x44505F],
  head: 0x17191E,
  tile: 0xB8C0CC,
  frame: 0x0E1625,
  signal: 0xFFC21A
}

const SW_Y = 0.15 // sidewalk top
const LAWN_Y = 0.08

// ---------- paths (x, z polylines) ----------
const PATHS = [
  { pts: [[0, -26.8], [0, -14.6]], width: 13, walkers: 60, lanes: [-6, -4, -2, 0, 2, 4, 6], y: SW_Y, band: { site: 'gates', at: [0, -20.4] } },
  { pts: [[-7, -15], [-7, -2.4]], width: 3.4, walkers: 18, y: SW_Y, band: { site: 'crossing', at: [-7, -3.4] } },
  { pts: [[7, -15], [7, -2.4]], width: 3.4, walkers: 18, y: SW_Y },
  { pts: [[-6.5, -2.6], [6.5, -2.6]], width: 2.6, walkers: 10, y: SW_Y },
  { pts: [[-7, -14.5], [6, -3]], width: 2, walkers: 8, y: SW_Y },
  { pts: [[7, -14.5], [-6, -3]], width: 2, walkers: 8, y: SW_Y },
  { pts: [[7.5, 8], [60, 8]], width: 5, walkers: 34, y: SW_Y, band: { site: 'shops', at: [19, 8] } },
  { pts: [[5.5, -1.5], [5.5, 45]], width: 2, walkers: 9, y: SW_Y },
  { pts: [[-5.5, -1.5], [-5.5, 45]], width: 2, walkers: 7, y: SW_Y },
  { pts: [[-60, -3], [-8.5, -3]], width: 2.6, walkers: 9, y: SW_Y },
  { pts: [[8.5, -3], [60, -3]], width: 2.6, walkers: 9, y: SW_Y },
  { pts: [[-60, -14.6], [-25, -14.6]], width: 2.4, walkers: 5, y: SW_Y },
  { pts: [[25, -14.6], [60, -14.6]], width: 2.4, walkers: 5, y: SW_Y },
  { pts: [[-21, -17.5], [21, -17.5]], width: 4, walkers: 10, y: SW_Y },
  { pts: [[-7.5, 3], [-16, 9], [-24, 15.5], [-33, 19], [-42, 26], [-50, 35], [-58, 40]], width: 2, walkers: 6, y: 0.13, band: { site: 'park', at: [-33, 19] } },
  { pts: [[7.5, 27], [58, 27]], width: 2, walkers: 3, y: SW_Y, band: { site: 'lane', at: [31, 27] } },
  { pts: [[36, -15.5], [36, -35]], width: 1.6, walkers: 1, y: SW_Y, band: { site: 'alley', at: [36, -25] } }
]

// Tiles are drawn ~8x life size (a real StepTile is 100 mm across) so a flash reads at district scale.
const TILE_R = 0.78
const TILE_PITCH = 1.62

// ---------- geometry helpers ----------
function colored (geo, color) {
  const g = geo.index ? geo.toNonIndexed() : geo
  const c = new THREE.Color(color)
  const n = g.attributes.position.count
  const arr = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3))
  if (g.attributes.uv) g.deleteAttribute('uv')
  return g
}

function box (list, x0, x1, z0, z1, y0, y1, color) {
  const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0)
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)
  list.push(colored(g, color))
}

function windowMaterial () {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0, flatShading: true })
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWN;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWN = normalize(mat3(modelMatrix) * objectNormal);')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWN;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      if (abs(vWN.y) < 0.5 && vWPos.y > 2.4) {
        float u = abs(vWN.x) > 0.5 ? vWPos.z : vWPos.x;
        vec2 g = vec2(u / 2.4, (vWPos.y - 0.6) / 3.2);
        vec2 f = fract(g);
        float wm = step(0.2, f.x) * step(f.x, 0.8) * step(0.3, f.y) * step(f.y, 0.78);
        float side = abs(vWN.x) > 0.5 ? vWPos.x : vWPos.z;
        float h = fract(sin(dot(floor(g) + vec2(floor(side * 0.37) * 3.1, 0.0), vec2(12.9898, 78.233))) * 43758.5453);
        float lit = wm * step(0.66, h);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.2, 0.28), wm * 0.62);
        totalEmissiveRadiance += mix(vec3(0.62, 0.72, 0.86), vec3(0.95, 0.86, 0.72), step(0.9, h)) * lit * 0.55;
      }`)
  }
  return m
}

function tileMaterial () {
  const m = new THREE.MeshStandardMaterial({ color: C.tile, roughness: 0.6, metalness: 0, flatShading: true })
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aFlash;\nvarying float vFlash;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFlash = aFlash;')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vFlash;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0, 0.62, 0.02), vFlash);
      totalEmissiveRadiance += vec3(1.0, 0.66, 0.05) * vFlash * 2.4;`)
  }
  return m
}

// ---------- polyline sampling ----------
function buildPath (def) {
  const pts = def.pts.map(([x, z]) => new THREE.Vector2(x, z))
  const cum = [0]
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]))
  return { ...def, p: pts, cum, len: cum[cum.length - 1] }
}

function sample (path, s, out, dir) {
  const { p, cum } = path
  let i = 1
  while (i < cum.length - 1 && cum[i] < s) i++
  const a = p[i - 1]; const b = p[i]
  const segLen = cum[i] - cum[i - 1] || 1
  const k = (s - cum[i - 1]) / segLen
  out.set(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k)
  dir.set(b.x - a.x, b.y - a.y).divideScalar(segLen)
}

function project (path, x, z) {
  let best = 0; let bestD = Infinity
  for (let i = 1; i < path.p.length; i++) {
    const a = path.p[i - 1]; const b = path.p[i]
    const abx = b.x - a.x; const abz = b.y - a.y
    const l2 = abx * abx + abz * abz
    const t = Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.y) * abz) / l2))
    const px = a.x + abx * t; const pz = a.y + abz * t
    const d = (px - x) ** 2 + (pz - z) ** 2
    if (d < bestD) { bestD = d; best = path.cum[i - 1] + Math.sqrt(l2) * t }
  }
  return best
}

function bandOffsets (n) {
  return Array.from({ length: n }, (_, k) => (k - (n - 1) / 2) * TILE_PITCH)
}

// ---------- the district ----------
export function createCity ({ canvas, mode = 'hero', onStep = null, stepMJ = 30 }) {
  const rand = mulberry32(20261205)
  const small = isSmall()
  const renderer = createRenderer(canvas, { maxDpr: small ? 2 : 1.75, shadows: true })
  renderer.shadowMap.autoUpdate = false
  renderer.localClippingEnabled = true

  const scene = new THREE.Scene()
  scene.background = new THREE.Color(C.night)
  scene.fog = new THREE.Fog(C.night, 140, 330)

  const camera = new THREE.PerspectiveCamera(mode === 'hero' ? 30 : 32, 1, 1, 600)

  // lights: blue hour. Cool sky fill + a low cool key; windows and tiles carry the warmth.
  scene.add(new THREE.HemisphereLight(0xBFCBE0, 0x1A2333, 1.55))
  const key = new THREE.DirectionalLight(0xE4EBF7, 1.5)
  key.position.set(-45, 70, 32)
  key.castShadow = true
  key.shadow.mapSize.set(small ? 1024 : 2048, small ? 1024 : 2048)
  Object.assign(key.shadow.camera, { left: -75, right: 75, top: 60, bottom: -60, near: 10, far: 220 })
  key.shadow.bias = -0.0008
  key.shadow.normalBias = 0.04
  scene.add(key)

  // ---------- static ground (one merged mesh) ----------
  const ground = []
  box(ground, -62, 62, -46, 46, -4, 0, C.slab)
  // roads already = slab top; avenue darker strip
  box(ground, -62, 62, -13, -5, 0, 0.02, C.road)
  box(ground, -4, 4, -5, 46, 0, 0.02, C.road)
  // plaza + sidewalks
  box(ground, -24, 24, -27, -13, 0, SW_Y, C.plaza)
  box(ground, -62, -24, -16, -13, 0, SW_Y, C.walk)
  box(ground, 24, 62, -16, -13, 0, SW_Y, C.walk)
  box(ground, -62, -4, -5, -1, 0, SW_Y, C.walk)
  box(ground, 4, 62, -5, -1, 0, SW_Y, C.walk)
  box(ground, -7, -4, -1, 46, 0, SW_Y, C.walk)
  box(ground, 4, 7, -1, 46, 0, SW_Y, C.walk)
  // shopping street + residential lane + alley
  box(ground, 7, 62, 5, 11, 0, SW_Y, C.street)
  box(ground, 7, 62, 25.6, 28.4, 0, SW_Y, C.walk)
  box(ground, 34.6, 37.4, -38, -16, 0, SW_Y, C.walk)
  // park
  box(ground, -62, -7, -1, 46, 0, LAWN_Y, C.lawn)
  // zebra crossings: across the avenue (west + east legs), across the N-S road (south leg)
  for (let z = -12.4; z < -5.4; z += 1.05) {
    box(ground, -9, -5, z, z + 0.55, 0.02, 0.035, C.zebra)
    box(ground, 5, 9, z, z + 0.55, 0.02, 0.035, C.zebra)
  }
  for (let x = -3.5; x < 3.6; x += 1.05) box(ground, x, x + 0.55, -4.2, -1.2, 0.02, 0.035, C.zebra)
  // tactile guide lines leading to the gates (muted ochre; the bright yellow is kept for energy)
  box(ground, -0.25, 0.25, -21.5, -13.2, SW_Y, SW_Y + 0.02, C.tactile)
  box(ground, -6.5, 6.5, -21.9, -21.4, SW_Y, SW_Y + 0.02, C.tactile)
  // pond
  const pond = new THREE.CylinderGeometry(1, 1, 0.04, 20)
  pond.scale(7, 1, 4.2)
  pond.translate(-45, LAWN_Y + 0.01, 11)
  ground.push(colored(pond, C.pond))

  // park path ribbon
  const parkPath = buildPath(PATHS[14])
  {
    const v = new THREE.Vector2(); const d = new THREE.Vector2()
    for (let s = 0; s < parkPath.len; s += 1.2) {
      sample(parkPath, s, v, d)
      const g = new THREE.BoxGeometry(1.6, 0.05, 2.4)
      g.rotateY(Math.atan2(d.x, d.y))
      g.translate(v.x, LAWN_Y + 0.025, v.y)
      ground.push(colored(g, C.path))
    }
  }

  const groundGeo = mergeGeometries(ground)
  ground.forEach((g) => g.dispose())
  const groundMesh = new THREE.Mesh(groundGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true }))
  groundMesh.receiveShadow = true
  scene.add(groundMesh)

  // ---------- buildings (one merged mesh, procedural windows) ----------
  const bl = []
  const pick = (arr) => arr[Math.floor(rand() * arr.length)]
  function row (x0, x1, z0, z1, wMin, wMax, hMin, hMax, palette, skip) {
    let x = x0
    while (x < x1 - 2) {
      const w = Math.min(x1 - x, wMin + rand() * (wMax - wMin))
      const gap = 0.6 + rand() * 0.8
      const xa = x; const xb = x + w - gap
      if (!(skip && xb > skip[0] && xa < skip[1])) {
        const inset = rand() * 1.2
        box(bl, xa, xb, z0 + inset, z1, 0, hMin + rand() * (hMax - hMin), pick(palette))
      }
      x += w
    }
  }
  // offices north of the avenue
  row(-61.5, -25, -38, -29, 8, 13, 16, 34, C.bldg)
  row(-61.5, -25, -27.5, -17, 8, 12, 12, 26, C.bldg)
  row(25, 61.5, -38, -29, 8, 13, 14, 30, C.bldg, [34, 38])
  row(25, 61.5, -27.5, -17, 8, 12, 10, 22, C.bldg, [34, 38])
  // station building + gate machines
  box(bl, -23, 23, -39, -27.2, 0, 9, C.station)
  box(bl, -18, 18, -39, -30, 9, 12, C.station)
  box(bl, -9, 9, -27.6, -26.8, 3.6, 4.4, C.stripe) // entrance band
  for (let x = -7; x <= 7.1; x += 2) box(bl, x - 0.22, x + 0.22, -24.6, -22.6, SW_Y, SW_Y + 1.0, C.gate)
  // shopping street: low shops both sides, apartments behind
  row(7.5, 61.5, -0.6, 4.6, 4, 7, 4, 9, C.shop)
  row(7.5, 61.5, 11.4, 16.6, 4, 7, 4, 9, C.shop)
  row(7.5, 61.5, 17.6, 25, 8, 12, 8, 17, C.bldg)
  // residential lane: small houses
  row(7.5, 61.5, 29, 35, 5, 7, 3.5, 6.5, C.house)
  row(7.5, 61.5, 37, 45, 6, 8, 3.5, 7, C.house)
  // a pavilion in the park
  box(bl, -28, -22, 32, 37, 0, 3.4, C.house)

  const bGeo = mergeGeometries(bl)
  bl.forEach((g) => g.dispose())
  const buildings = new THREE.Mesh(bGeo, windowMaterial())
  buildings.castShadow = true
  buildings.receiveShadow = true
  scene.add(buildings)

  // ---------- trees + viaduct (merged) ----------
  const props = []
  const crown = new THREE.IcosahedronGeometry(1, 0)
  const trunk = new THREE.CylinderGeometry(0.16, 0.2, 1, 5)
  function tree (x, z, s) {
    const c = crown.clone(); c.scale(1.5 * s, 1.8 * s, 1.5 * s); c.translate(x, 1.4 + 1.6 * s, z)
    props.push(colored(c, pick(C.tree)))
    const t = trunk.clone(); t.scale(1, 1.6 * s, 1); t.translate(x, 0.8 * s, z)
    props.push(colored(t, C.trunk))
  }
  const v2 = new THREE.Vector2(); const d2 = new THREE.Vector2()
  let placed = 0; let guard = 0
  while (placed < 70 && guard++ < 2000) {
    const x = -60 + rand() * 51; const z = 1 + rand() * 43
    if (((x + 45) / 8.5) ** 2 + ((z - 11) / 5.5) ** 2 < 1) continue // pond
    if (x > -29 && x < -21 && z > 30.5 && z < 38.5) continue // pavilion
    let near = false
    for (let s = 0; s < parkPath.len; s += 1.5) {
      sample(parkPath, s, v2, d2)
      if ((v2.x - x) ** 2 + (v2.y - z) ** 2 < 9) { near = true; break }
    }
    if (near) continue
    tree(x, z, 0.75 + rand() * 0.6)
    placed++
  }
  for (let x = -58; x < -10; x += 7) tree(x, -1.9 + (rand() - 0.5) * 0.2, 0.55)
  for (let x = 12; x < 60; x += 7) tree(x, -1.9, 0.55)
  // rail viaduct
  box(props, -62, 62, -45.5, -40.5, 5, 6, C.viaduct)
  for (let x = -56; x <= 56; x += 14) box(props, x - 0.8, x + 0.8, -44, -42, 0, 5, C.viaduct)
  const propGeo = mergeGeometries(props)
  props.forEach((g) => g.dispose())
  const propMesh = new THREE.Mesh(propGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true }))
  propMesh.castShadow = true
  propMesh.receiveShadow = true
  scene.add(propMesh)

  // ---------- train (clipped at the slab edges) ----------
  const tl = []
  for (let i = 0; i < 6; i++) {
    const x0 = i * 16
    box(tl, x0, x0 + 15.4, -44.6, -41.4, 6.2, 9.4, C.train)
    box(tl, x0, x0 + 15.4, -41.42, -41.38, 7.2, 7.7, C.stripe)
  }
  const trainGeo = mergeGeometries(tl)
  tl.forEach((g) => g.dispose())
  trainGeo.translate(-48, 0, 0)
  const clip = [new THREE.Plane(new THREE.Vector3(1, 0, 0), 62), new THREE.Plane(new THREE.Vector3(-1, 0, 0), 62)]
  const train = new THREE.Mesh(trainGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, flatShading: true, clippingPlanes: clip }))
  scene.add(train)
  let trainX = -120; let trainWait = 3

  // ---------- paths, walkers ----------
  const paths = PATHS.map(buildPath)
  const walkers = []
  for (const path of paths) {
    for (let i = 0; i < path.walkers; i++) {
      const off = path.lanes
        ? path.lanes[Math.floor(rand() * path.lanes.length)] + (rand() - 0.5) * 0.3
        : (rand() - 0.5) * path.width
      walkers.push({
        path,
        s: rand() * path.len,
        dir: rand() < 0.5 ? 1 : -1,
        speed: 1.05 + rand() * 0.55,
        off,
        phase: rand() * 6.28,
        pause: 0
      })
    }
  }
  const WN = walkers.length
  const body = new THREE.CapsuleGeometry(0.22, 0.72, 2, 8)
  body.translate(0, 0.58, 0)
  const head = new THREE.SphereGeometry(0.17, 8, 6)
  head.translate(0, 1.36, 0)
  const bodies = new THREE.InstancedMesh(body, new THREE.MeshStandardMaterial({ roughness: 0.8, flatShading: true }), WN)
  const heads = new THREE.InstancedMesh(head, new THREE.MeshStandardMaterial({ color: C.head, roughness: 0.7, flatShading: true }), WN)
  heads.instanceMatrix = bodies.instanceMatrix // share one matrix buffer
  bodies.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  const col = new THREE.Color()
  for (let i = 0; i < WN; i++) bodies.setColorAt(i, col.set(pick(C.coat)))
  bodies.frustumCulled = false
  heads.frustumCulled = false
  scene.add(bodies, heads)

  // ---------- StepTile bands ----------
  const bands = []
  let tileCount = 0
  for (const path of paths) {
    if (!path.band) continue
    const s = project(path, path.band.at[0], path.band.at[1])
    const offsets = path.lanes
      ? path.lanes.slice()
      : bandOffsets(Math.max(1, Math.round(path.width / TILE_PITCH)))
    const band = { site: path.band.site, path, s, offsets, start: tileCount, placed: mode === 'hero', anchor: new THREE.Vector3() }
    tileCount += offsets.length
    path.bandRef = band
    bands.push(band)
  }
  const hexTop = new THREE.CylinderGeometry(TILE_R, TILE_R, 0.1, 6)
  hexTop.rotateY(Math.PI / 6)
  hexTop.translate(0, 0.05, 0)
  const hexFrame = new THREE.CylinderGeometry(TILE_R + 0.07, TILE_R + 0.07, 0.07, 6)
  hexFrame.rotateY(Math.PI / 6)
  hexFrame.translate(0, 0.035, 0)
  const flash = new Float32Array(tileCount)
  const press = new Float32Array(tileCount)
  const flashAttr = new THREE.InstancedBufferAttribute(flash, 1)
  flashAttr.setUsage(THREE.DynamicDrawUsage)
  hexTop.setAttribute('aFlash', flashAttr)
  const tiles = new THREE.InstancedMesh(hexTop, tileMaterial(), tileCount)
  tiles.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  const frames = new THREE.InstancedMesh(hexFrame, new THREE.MeshStandardMaterial({ color: C.frame, roughness: 0.8, flatShading: true }), tileCount)
  tiles.frustumCulled = false
  frames.frustumCulled = false
  // light pool under a flashing tile: shares the tile matrices and the flash attribute
  const glowGeo = new THREE.PlaneGeometry(TILE_R * 10, TILE_R * 10)
  glowGeo.rotateX(-Math.PI / 2)
  glowGeo.translate(0, 0.14, 0)
  glowGeo.setAttribute('aFlash', flashAttr)
  const glowMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uColor: { value: new THREE.Color(C.signal) } },
    vertexShader: /* glsl */`
      attribute float aFlash;
      varying float vF;
      varying vec2 vUv;
      void main () {
        vF = aFlash;
        vUv = uv;
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor;
      varying float vF;
      varying vec2 vUv;
      void main () {
        float d = length(vUv - 0.5) * 2.0;
        float a = pow(max(0.0, 1.0 - d), 1.4) * vF * 1.1;
        gl_FragColor = vec4(uColor * a, a);
      }`
  })
  const glows = new THREE.InstancedMesh(glowGeo, glowMat, tileCount)
  glows.instanceMatrix = tiles.instanceMatrix
  glows.frustumCulled = false
  glows.renderOrder = 3
  scene.add(frames, tiles, glows)

  const tilePos = []
  {
    const v = new THREE.Vector2(); const d = new THREE.Vector2()
    for (const band of bands) {
      sample(band.path, band.s, v, d)
      const nx = -d.y; const nz = d.x
      band.anchor.set(v.x, band.path.y + 2.6, v.y)
      for (const o of band.offsets) tilePos.push(new THREE.Vector3(v.x + nx * o, band.path.y, v.y + nz * o))
    }
  }
  const m4 = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const up = new THREE.Vector3(0, 1, 0)
  const pos = new THREE.Vector3()
  const scl = new THREE.Vector3(1, 1, 1)
  const zero = new THREE.Vector3(0, 0, 0)

  function writeTiles () {
    for (const band of bands) {
      for (let k = 0; k < band.offsets.length; k++) {
        const i = band.start + k
        const p = tilePos[i]
        pos.set(p.x, p.y - 0.09 * press[i], p.z)
        m4.compose(pos, q.identity(), band.placed ? scl : zero)
        tiles.setMatrixAt(i, m4)
        pos.y = p.y - 0.005
        m4.compose(pos, q.identity(), band.placed ? scl : zero)
        frames.setMatrixAt(i, m4)
      }
    }
    tiles.instanceMatrix.needsUpdate = true
    frames.instanceMatrix.needsUpdate = true
    flashAttr.needsUpdate = true
  }
  writeTiles()

  // ---------- energy motes ----------
  const PN = 360
  const pPos = new Float32Array(PN * 3)
  const pLife = new Float32Array(PN)
  const pVel = new Float32Array(PN * 3)
  for (let i = 0; i < PN; i++) { pLife[i] = 1; pPos[i * 3 + 1] = -100 }
  const pGeo = new THREE.BufferGeometry()
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage))
  pGeo.setAttribute('aLife', new THREE.BufferAttribute(pLife, 1).setUsage(THREE.DynamicDrawUsage))
  const pMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uColor: { value: new THREE.Color(C.signal) }, uScale: { value: 1 } },
    vertexShader: /* glsl */`
      attribute float aLife;
      varying float vA;
      uniform float uScale;
      void main () {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vA = (1.0 - aLife) * smoothstep(0.0, 0.12, aLife);
        gl_PointSize = uScale * (0.9 + 0.6 * (1.0 - aLife)) / -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor;
      varying float vA;
      void main () {
        float d = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.1, d) * vA;
        gl_FragColor = vec4(uColor * a, a);
      }`
  })
  const motes = new THREE.Points(pGeo, pMat)
  motes.frustumCulled = false
  scene.add(motes)
  let pCursor = 0
  function spawnMote (p) {
    for (let k = 0; k < 3; k++) {
      const i = pCursor; pCursor = (pCursor + 1) % PN
      pPos[i * 3] = p.x + (rand() - 0.5) * 0.4
      pPos[i * 3 + 1] = p.y + 0.2
      pPos[i * 3 + 2] = p.z + (rand() - 0.5) * 0.4
      pVel[i * 3] = (rand() - 0.5) * 0.5
      pVel[i * 3 + 1] = 3.2 + rand() * 2.2
      pVel[i * 3 + 2] = (rand() - 0.5) * 0.5
      pLife[i] = 0
    }
  }

  // ---------- simulation ----------
  const wPos = new THREE.Vector2(); const wDir = new THREE.Vector2()
  let simTime = 0
  function trigger (band, off, path) {
    let k = 0; let bd = Infinity
    for (let j = 0; j < band.offsets.length; j++) {
      const dd = Math.abs(band.offsets[j] - off)
      if (dd < bd) { bd = dd; k = j }
    }
    const i = band.start + k
    flash[i] = 1
    press[i] = 1
    spawnMote(tilePos[i])
    if (onStep) onStep(band.site, api.stepMJ)
  }

  function stepWalkers (dt) {
    for (let i = 0; i < WN; i++) {
      const w = walkers[i]
      const path = w.path
      const prev = w.s
      if (w.pause > 0) { w.pause -= dt } else {
        w.s += w.dir * w.speed * dt
        w.phase += dt * w.speed * 5.2
      }
      if (w.s > path.len) { w.s = path.len; w.dir = -1; w.pause = rand() * 1.5 }
      if (w.s < 0) { w.s = 0; w.dir = 1; w.pause = rand() * 1.5 }
      const band = path.bandRef
      if (band && band.placed && (prev - band.s) * (w.s - band.s) < 0) trigger(band, w.off, path)
      sample(path, w.s, wPos, wDir)
      const nx = -wDir.y; const nz = wDir.x
      const bob = w.pause > 0 ? 0 : Math.abs(Math.sin(w.phase)) * 0.07
      pos.set(wPos.x + nx * w.off, path.y + bob, wPos.y + nz * w.off)
      q.setFromAxisAngle(up, Math.atan2(wDir.x * w.dir, wDir.y * w.dir))
      scl.setScalar(1.25)
      m4.compose(pos, q, scl)
      bodies.setMatrixAt(i, m4)
    }
    scl.setScalar(1)
    bodies.instanceMatrix.needsUpdate = true
  }

  function stepTiles (dt) {
    const kf = Math.exp(-dt * 2.2)
    const kp = Math.exp(-dt * 9)
    for (let i = 0; i < tileCount; i++) { flash[i] *= kf; press[i] *= kp }
    writeTiles()
  }

  function stepMotes (dt) {
    for (let i = 0; i < PN; i++) {
      if (pLife[i] >= 1) continue
      pLife[i] = Math.min(1, pLife[i] + dt / 1.7)
      pPos[i * 3] += pVel[i * 3] * dt
      pPos[i * 3 + 1] += pVel[i * 3 + 1] * dt
      pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt
      pVel[i * 3 + 1] *= 0.985
      if (pLife[i] >= 1) pPos[i * 3 + 1] = -100
    }
    pGeo.attributes.position.needsUpdate = true
    pGeo.attributes.aLife.needsUpdate = true
  }

  function stepTrain (dt) {
    if (trainWait > 0) { trainWait -= dt; return }
    trainX += dt * 13
    if (trainX > 130) { trainX = -130; trainWait = 6 + rand() * 6 }
    train.position.x = trainX
  }

  // ---------- camera ----------
  const target = new THREE.Vector3()
  const camState = { az: 0, el: 0, r: 0, tx: 0, tz: 0 }
  const pointer = { x: 0, y: 0, sx: 0, sy: 0 }
  let scrollP = 0
  let aspect = 1
  let intro = mode === 'hero' && !reduceMotion.matches ? 0 : 1

  function cameraGoal (t) {
    if (mode === 'hero') {
      const drift = reduceMotion.matches ? 0 : Math.sin(t * 0.06) * 0.12
      const fit = aspect < 1 ? 0.95 / Math.max(0.5, aspect) : (aspect < 1.4 ? 1.12 : 1)
      const k = 1 - intro // 1 at load, eases to 0
      return {
        az: 0.5 + drift + pointer.sx * 0.06 - scrollP * 0.2 - k * 0.5,
        el: 0.74 + pointer.sy * 0.04 + scrollP * 0.08 + k * 0.45,
        r: 178 * fit * (1 - scrollP * 0.45) * (1 + k * 0.35),
        tx: (aspect < 1 ? 0 : -16) + scrollP * 16,
        tz: (aspect < 1 ? 0 : -4) - scrollP * 18
      }
    }
    // the map holds still so its pins are steady click targets
    const r = aspect < 1.2 ? 176 / Math.max(0.6, aspect) : 235
    return { az: 0.12, el: 1.0, r, tx: 2, tz: aspect < 1.2 ? -1 : -7 }
  }

  function placeCamera (g) {
    camState.az = g.az; camState.el = g.el; camState.r = g.r; camState.tx = g.tx; camState.tz = g.tz
  }

  function applyCamera () {
    target.set(camState.tx, 0, camState.tz)
    const ce = Math.cos(camState.el)
    camera.position.set(
      target.x + Math.sin(camState.az) * ce * camState.r,
      Math.sin(camState.el) * camState.r,
      target.z + Math.cos(camState.az) * ce * camState.r
    )
    camera.lookAt(target)
    scene.fog.near = camState.r * 0.8
    scene.fog.far = camState.r * 2.2
  }

  // ---------- view ----------
  let first = true
  const view = addView({
    canvas,
    renderer,
    scene,
    camera,
    resize (w, h) {
      aspect = w / h
      pMat.uniforms.uScale.value = h * renderer.getPixelRatio() * 1.5
      placeCamera(cameraGoal(simTime))
      applyCamera()
    },
    update (dt, t) {
      if (first) {
        // settle the sim so the first frame already has people and flashes
        for (let i = 0; i < 40; i++) { stepWalkers(0.05); stepTiles(0.05) }
        placeCamera(cameraGoal(0))
        applyCamera()
        renderer.shadowMap.needsUpdate = true
        first = false
        return !reduceMotion.matches
      }
      if (reduceMotion.matches) return false
      simTime += dt
      if (intro < 1) intro = Math.min(1, intro + dt / 3.2)
      stepWalkers(dt)
      stepTiles(dt)
      stepMotes(dt)
      stepTrain(dt)
      pointer.sx = damp(pointer.sx, pointer.x, 3, dt)
      pointer.sy = damp(pointer.sy, pointer.y, 3, dt)
      const g = cameraGoal(simTime)
      const lam = intro < 1 ? 1.6 : 4
      camState.az = damp(camState.az, g.az, lam, dt)
      camState.el = damp(camState.el, g.el, lam, dt)
      camState.r = damp(camState.r, g.r, lam, dt)
      camState.tx = damp(camState.tx, g.tx, 4, dt)
      camState.tz = damp(camState.tz, g.tz, 4, dt)
      applyCamera()
      return true
    }
  })

  const api = {
    view,
    camera,
    canvas,
    bands,
    stepMJ,
    setPointer (x, y) { pointer.x = x; pointer.y = y },
    setScroll (p) { scrollP = p; if (reduceMotion.matches) { placeCamera(cameraGoal(0)); applyCamera(); view.invalidate() } },
    setPlaced (site, on) {
      for (const b of bands) if (b.site === site) b.placed = on
      writeTiles()
      view.invalidate()
    },
    // stomp a site's tiles once (used when a pin is placed, so the change is visible)
    pulse (site) {
      for (const b of bands) {
        if (b.site !== site) continue
        for (let k = 0; k < b.offsets.length; k++) { flash[b.start + k] = 1; press[b.start + k] = 1 }
      }
      writeTiles()
      view.invalidate()
    },
    anchorToScreen (band, out) {
      out.copy(band.anchor).project(camera)
      return out
    }
  }
  return api
}
