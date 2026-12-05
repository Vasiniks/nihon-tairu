import * as THREE from 'three'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'

// The real StepTile CAD parts (cad/out/anim/*.stl): millimetres, Z-up world coords, at rest.
// Motion from cad/out/report.txt: plate + rack translate (0, 0, -18) at full press; the pinion
// turns -2.0 rad about +X through (0, -13, 26.5). Base, motor and screw stay still.

export const TRAVEL_MM = 18
export const PINION_TURN = -2.0
const PINION_AXIS = new THREE.Vector3(0, -13, 26.5)
const CENTER = new THREE.Vector3(-19.75, -13, 0) // hexagon centre
export const TUBES = [[24.2, -13.0], [-41.7, 25.1], [-41.8, -51.1]]
export const LED_POS = new THREE.Vector3(-19.75 + 34, -13, 70.6) // proof-of-power LED in the plate top

const PARTS = ['base', 'motor', 'pinion', 'plate', 'rack', 'screw']
let loading = null

export function loadParts () {
  if (loading) return loading
  const loader = new STLLoader()
  loading = Promise.all(PARTS.map((name) => loader.loadAsync(`assets/stl/${name}.stl`).then((g) => {
    g.computeVertexNormals()
    g.computeBoundingBox()
    return [name, g]
  }))).then((entries) => Object.fromEntries(entries))
  return loading
}

export const PALETTE = {
  plate: 0xE9ECEF,
  base: 0x8E99A8,
  rack: 0x3A5078,
  pinion: 0x3A5078,
  motor: 0x3B4049,
  screw: 0xB7BDC6
}

// Builds a Y-up group (1 unit = 1 mm) centred on the hexagon, with a setPress(0..1) method.
export function buildTile (geos, { materials = {}, led = false } = {}) {
  const root = new THREE.Group() // Y-up, centred
  const zup = new THREE.Group() // CAD frame (Z-up)
  zup.rotation.x = -Math.PI / 2
  zup.position.set(-CENTER.x, 0, CENTER.y) // after rotation (x, y, z) -> (x, z, -y)
  root.add(zup)

  const mat = (name) => materials[name] || new THREE.MeshStandardMaterial({
    color: PALETTE[name],
    roughness: name === 'motor' ? 0.45 : name === 'screw' ? 0.35 : 0.72,
    metalness: name === 'motor' || name === 'screw' ? 0.55 : 0
  })

  const mesh = {}
  for (const name of PARTS) {
    const m = new THREE.Mesh(geos[name], mat(name))
    m.castShadow = true
    m.receiveShadow = true
    m.name = name
    mesh[name] = m
  }

  // moving: plate + rack in one carriage; pinion on a pivot at its axis
  const carriage = new THREE.Group()
  carriage.add(mesh.plate, mesh.rack)
  const pivot = new THREE.Group()
  pivot.position.copy(PINION_AXIS)
  mesh.pinion.position.copy(PINION_AXIS).multiplyScalar(-1)
  pivot.add(mesh.pinion)
  zup.add(mesh.base, mesh.motor, mesh.screw, carriage, pivot)

  // exploded-view offsets (CAD frame), lerped by setExplode
  const explode = {
    carriage: new THREE.Vector3(0, 0, 0),
    plate: new THREE.Vector3(0, 0, 46),
    rack: new THREE.Vector3(0, 0, 22),
    pinion: new THREE.Vector3(30, 0, 0),
    motor: new THREE.Vector3(-36, 0, 0),
    screw: new THREE.Vector3(26, 10, 0)
  }

  let ledMesh = null
  let ledLight = null
  if (led) {
    const ledMat = new THREE.MeshStandardMaterial({ color: 0x6B5A2A, emissive: 0xFFC21A, emissiveIntensity: 0, roughness: 0.3 })
    ledMesh = new THREE.Mesh(new THREE.SphereGeometry(3.2, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), ledMat)
    ledMesh.position.copy(LED_POS)
    ledMesh.rotation.x = Math.PI / 2 // dome up in Z-up frame
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 4.6, 0.8, 24), new THREE.MeshStandardMaterial({ color: 0x2B3443, roughness: 0.6 }))
    ring.rotation.x = Math.PI / 2
    ring.position.copy(LED_POS).add(new THREE.Vector3(0, 0, -0.3))
    carriage.add(ring, ledMesh)
    ledLight = new THREE.PointLight(0xFFC21A, 0, 260, 1.6)
    ledLight.position.copy(LED_POS).add(new THREE.Vector3(0, 0, 14))
    carriage.add(ledLight)
  }

  let press = 0
  let ex = 0
  function apply () {
    const z = -TRAVEL_MM * press
    carriage.position.set(0, 0, z)
    mesh.plate.position.copy(explode.plate).multiplyScalar(ex)
    mesh.rack.position.copy(explode.rack).multiplyScalar(ex)
    pivot.position.copy(PINION_AXIS).addScaledVector(explode.pinion, ex)
    pivot.rotation.x = PINION_TURN * press
    mesh.motor.position.copy(explode.motor).multiplyScalar(ex)
    mesh.screw.position.copy(explode.screw).multiplyScalar(ex)
    if (ledMesh) {
      ledMesh.position.copy(LED_POS).addScaledVector(explode.plate, ex)
    }
  }
  apply()

  // anchor points for labels (CAD frame, before explode), mapped by part
  const anchors = {
    plate: { part: 'plate', p: new THREE.Vector3(-44, -40, 70) },
    rack: { part: 'rack', p: new THREE.Vector3(0, 4.8, 44) },
    pinion: { part: 'pinion', p: new THREE.Vector3(5, -13, 36) },
    motor: { part: 'motor', p: new THREE.Vector3(-24, -16, 47.7) },
    tubes: { part: 'base', p: new THREE.Vector3(TUBES[2][0], TUBES[2][1], 40) },
    screw: { part: 'screw', p: new THREE.Vector3(7.3, 1, 33) }
  }
  const tmp = new THREE.Vector3()
  function anchorWorld (key, out) {
    const a = anchors[key]
    out.copy(a.p)
    if (a.part === 'plate' || a.part === 'rack') out.z -= TRAVEL_MM * press
    if (explode[a.part]) out.addScaledVector(explode[a.part], ex)
    return zup.localToWorld(out)
  }

  return {
    root,
    zup,
    mesh,
    ledMesh,
    ledLight,
    setPress (p) { press = p; apply() },
    setExplode (e) { ex = e; apply() },
    anchorWorld,
    tmp
  }
}
