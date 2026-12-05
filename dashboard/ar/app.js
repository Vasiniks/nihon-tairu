// StepTile AR viewer: WebXR scene + tile tracking.
//
// Sources: real tiles over Web Bluetooth, or simulated tiles.
// Views:   WebXR immersive-ar (phone camera), or a desktop 3D view.
// Either source works with either view.

import * as THREE from 'three';
import { rssiToDistance, horizontalRange, RssiFilter, SampleSet, locate, spread } from './locate.js';
import { bluetoothSupport, startBluetooth } from './beacon.js';
import { startSimulator } from './sim.js';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const PATH_LOSS_N = Number(params.get('n')) || 2.0;
const HEX_R = 0.0577;            // tile is 100 mm across flats -> 57.7 mm corner radius
const PHONE_H = 1.35;            // assumed phone height when tracking has no floor

// ---------------------------------------------------------------- renderer
const canvas = $('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight, false);
renderer.xr.enabled = true;
renderer.setClearColor(0x000000, 0);      // transparent: the AR camera (or page colour) shows through

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.02, 100);
scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 2.2));
const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(3, 8, 2); scene.add(sun);

// Desktop-only world: concrete plaza and grid, hidden in AR (the camera is the world).
const deskWorld = new THREE.Group();
{
  const floor = new THREE.Mesh(new THREE.CircleGeometry(14, 64), new THREE.MeshStandardMaterial({ color: 0xD9DCD8, roughness: 1 }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -0.002; deskWorld.add(floor);
  const grid = new THREE.GridHelper(28, 28, 0xB9BEB8, 0xC8CDC8); grid.position.y = 0; deskWorld.add(grid);
}
deskWorld.visible = false;
scene.add(deskWorld);

// Simulated phone (desktop view only).
const phoneMesh = new THREE.Group();
{
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.16, 0.012), new THREE.MeshStandardMaterial({ color: 0x15233A }));
  const dir = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.3, 3), new THREE.MeshStandardMaterial({ color: 0xFFC21A }));
  dir.rotation.x = -Math.PI / 2; dir.position.z = -0.25; dir.position.y = -PHONE_H + 0.01; dir.scale.y = 0.2;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.01, 24), new THREE.MeshBasicMaterial({ color: 0x15233A, transparent: true, opacity: 0.35 }));
  pole.position.y = -PHONE_H + 0.005;
  phoneMesh.add(body, dir, pole);
}
phoneMesh.visible = false;
scene.add(phoneMesh);

// ---------------------------------------------------------------- state
const state = {
  view: null,          // 'ar' | 'desk'
  source: null,        // 'ble' | 'sim'
  pose: null,          // {x, y, z, yaw} in floor coords, y = height above floor
  floorY: null,        // AR: y of the floor in reference space
  tiles: new Map(),    // key -> tile
  sim: null, ble: null,
  showTruth: params.has('truth'),
  deskCam: params.get('view') === 'phone' ? 'phone' : 'overhead',
  autoWalk: params.has('auto'),
};
const simPose = { x: 0, z: 0, yaw: 0, t: 0 };

// ---------------------------------------------------------------- tiles
const MAT = {
  hex: () => new THREE.MeshStandardMaterial({ color: 0x15233A, emissive: 0xFFC21A, emissiveIntensity: 0, roughness: .6 }),
  beam: () => new THREE.MeshBasicMaterial({ color: 0xFFC21A, transparent: true, opacity: .85 }),
  halo: () => new THREE.MeshBasicMaterial({ color: 0xFFC21A, transparent: true, opacity: .16, depthWrite: false, side: THREE.DoubleSide }),
  ring: () => new THREE.MeshBasicMaterial({ color: 0xFFFFFF, transparent: true, opacity: .55, depthWrite: false, side: THREE.DoubleSide }),
};

function makeTile(r) {
  const g = new THREE.Group();
  const marker = new THREE.Group();
  const hex = new THREE.Mesh(new THREE.CylinderGeometry(HEX_R, HEX_R, 0.02, 6), MAT.hex());
  hex.position.y = 0.01;
  const halo = new THREE.Mesh(new THREE.CircleGeometry(1, 48), MAT.halo());
  halo.rotation.x = -Math.PI / 2; halo.position.y = 0.003;
  const haloEdge = new THREE.Mesh(new THREE.RingGeometry(0.97, 1, 64), MAT.ring());
  haloEdge.rotation.x = -Math.PI / 2; haloEdge.position.y = 0.004; haloEdge.material.color.set(0xFFC21A);
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 1.45, 8), MAT.beam());
  beam.position.y = 0.725;
  const label = makeLabel();
  label.position.y = 1.72;
  marker.add(hex, halo, haloEdge, beam, label);
  marker.visible = false;

  // Range ring around the phone while the tile isn't located yet.
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.98, 1, 96), MAT.ring());
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.006;
  ring.visible = false;

  const truth = new THREE.Mesh(new THREE.CylinderGeometry(HEX_R * 1.6, HEX_R * 1.6, 0.03, 6), new THREE.MeshBasicMaterial({ color: 0x1E7F4A, wireframe: true }));
  truth.visible = false;

  g.add(marker, ring, truth);
  scene.add(g);

  const tile = {
    key: r.key, id: r.id, name: r.name,
    filter: new RssiFilter(), rssi: null, txPower: r.txPower ?? -59,
    range3: null, steps: r.steps, peakV: r.peakV, lastSeen: r.t,
    set: new SampleSet(), est: null, shown: null, lastSolve: 0,
    flash: 0, labelText: '',
    obj: { g, marker, hex, halo, haloEdge, beam, label, ring, truth },
    card: null,
  };
  state.tiles.set(r.key, tile);
  renderCards();
  return tile;
}

function makeLabel() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 232;
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  sprite.renderOrder = 10;
  sprite.userData = { c, tex };
  sprite.center.set(0.5, 0);
  return sprite;
}

function drawLabel(tile, dist) {
  const text = `${tile.id}|${tile.steps ?? ''}|${dist.toFixed(1)}|${tile.est ? tile.est.sigma.toFixed(1) : ''}|${tile.flash > 0.5}`;
  if (text === tile.labelText) return;
  tile.labelText = text;
  const { c, tex } = tile.obj.label.userData;
  const x = c.getContext('2d');
  x.clearRect(0, 0, c.width, c.height);
  const hot = tile.flash > 0.5;
  roundRect(x, 6, 6, 500, 200, 26);
  x.fillStyle = hot ? '#FFC21A' : 'rgba(21,35,58,0.92)'; x.fill();
  x.lineWidth = 4; x.strokeStyle = hot ? '#FFC21A' : '#30446A'; x.stroke();
  const fg = hot ? '#15233A' : '#FFFFFF', sub = hot ? '#15233A' : '#AFBCCE';
  const din = '"DIN Alternate","Bahnschrift","Roboto Condensed",sans-serif';
  x.fillStyle = sub; x.font = `600 34px ${din}`; x.textBaseline = 'top';
  x.fillText(`TILE ${tile.id}`, 30, 26);
  x.textAlign = 'right';
  x.fillText(`${dist.toFixed(1)} m`, 476, 26);
  x.textAlign = 'left'; x.fillStyle = fg; x.font = `700 92px ${din}`;
  x.fillText(tile.steps == null ? '—' : tile.steps.toLocaleString(), 28, 72);
  x.fillStyle = sub; x.font = `600 28px ${din}`;
  const w = x.measureText(' ').width;
  x.fillText('steps', 30 + measure(x, tile.steps, din) + w, 140);
  tex.needsUpdate = true;
}
function measure(x, steps, din) { x.save(); x.font = `700 92px ${din}`; const w = x.measureText(steps == null ? '—' : steps.toLocaleString()).width; x.restore(); return w; }
function roundRect(x, a, b, w, h, r) { x.beginPath(); x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r); x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath(); }

function onReading(r) {
  let tile = state.tiles.get(r.key) || makeTile(r);
  tile.lastSeen = r.t;
  if (r.txPower != null) tile.txPower = r.txPower;
  if (r.steps != null) {
    if (tile.steps != null && r.steps > tile.steps) tile.flash = 1;
    tile.steps = r.steps;
  }
  if (r.peakV != null) tile.peakV = r.peakV;
  tile.rssi = tile.filter.update(r.rssi);
  tile.range3 = rssiToDistance(tile.rssi, tile.txPower, PATH_LOSS_N);
  const p = state.pose;
  if (p) tile.set.add({ x: p.x, z: p.z, d: tile.range3, h: p.y }, r.t);
}

function solveTiles(now) {
  for (const t of state.tiles.values()) {
    if (now - t.lastSolve < 250) continue;
    t.lastSolve = now;
    const e = locate(t.set.items, { prev: t.est });
    // Only show a position once it's at least roughly pinned down.
    t.est = e && e.sigma < 2.5 ? e : (e && t.est ? t.est : null);
    if (e && e.sigma >= 2.5) t.pending = e; else t.pending = null;
  }
}

// ---------------------------------------------------------------- per-frame
const tmpV = new THREE.Vector3(), tmpQ = new THREE.Quaternion(), tmpE = new THREE.Euler();

function updatePose(frame) {
  if (state.view === 'ar') {
    const ref = renderer.xr.getReferenceSpace();
    const vp = frame && ref && frame.getViewerPose(ref);
    if (!vp) { state.pose = null; return; }
    const { position: p, orientation: o } = vp.transform;
    tmpQ.set(o.x, o.y, o.z, o.w);
    tmpE.setFromQuaternion(tmpQ, 'YXZ');
    const floor = state.floorY ?? (state.refType === 'local-floor' ? 0 : p.y - PHONE_H);
    if (state.floorY == null && state.refType !== 'local-floor') state.floorY = floor;
    state.pose = { x: p.x, y: p.y - floor, z: p.z, yaw: tmpE.y, floor };
  } else {
    state.pose = { x: simPose.x, y: PHONE_H, z: simPose.z, yaw: simPose.yaw, floor: 0 };
  }
}

function updateHitTest(frame) {
  if (!state.hitSource || !frame) return;
  const ref = renderer.xr.getReferenceSpace();
  const hits = frame.getHitTestResults(state.hitSource);
  if (!hits.length) return;
  const pose = hits[0].getPose(ref);
  if (!pose) return;
  // A horizontal hit well below the phone is the floor; keep the lowest seen, smoothed.
  const y = pose.transform.position.y;
  const vp = frame.getViewerPose(ref);
  if (vp && vp.transform.position.y - y > 0.6) {
    state.floorY = state.floorY == null ? y : Math.min(state.floorY + 0.02, 0.9 * state.floorY + 0.1 * y);
  }
}

function placeTiles(dt) {
  const p = state.pose;
  const floor = p ? p.floor : 0;
  for (const t of state.tiles.values()) {
    const o = t.obj;
    o.g.position.y = floor;
    t.flash = Math.max(0, t.flash - dt * 1.6);
    const stale = performance.now() - t.lastSeen > 6000;

    if (t.est) {
      if (!t.shown) t.shown = { x: t.est.x, z: t.est.z, s: t.est.sigma };
      const k = 1 - Math.exp(-dt * 3);
      t.shown.x += (t.est.x - t.shown.x) * k; t.shown.z += (t.est.z - t.shown.z) * k; t.shown.s += (t.est.sigma - t.shown.s) * k;
      o.marker.visible = true;
      o.marker.position.set(t.shown.x, 0, t.shown.z);
      // Halo = 1.5 sigma: holds the real tile ~70 % of the time (simulator Monte Carlo).
      o.halo.scale.setScalar(1.5 * t.shown.s); o.haloEdge.scale.setScalar(1.5 * t.shown.s);
      o.hex.material.emissiveIntensity = 0.15 + 1.6 * t.flash;
      o.beam.material.opacity = stale ? 0.25 : 0.55 + 0.45 * t.flash;
      o.beam.scale.x = o.beam.scale.z = 1 + 2.5 * t.flash;
      const dist = p ? Math.hypot(t.shown.x - p.x, t.shown.z - p.z) : 0;
      // Keep labels readable: size them by distance from whatever is looking (phone or desktop camera).
      const camDist = state.view === 'desk' ? camera.position.distanceTo(tmpV.set(t.shown.x, floor + 1.7, t.shown.z)) : dist;
      o.label.scale.set(1, 0.453, 1).multiplyScalar(THREE.MathUtils.clamp(0.28 + camDist * 0.09, 0.35, 2.2));
      drawLabel(t, dist);
    } else {
      o.marker.visible = false;
    }

    // Range ring: shown until located, centred on the phone.
    const showRing = !t.est && p && t.range3 != null && !stale;
    o.ring.visible = !!showRing;
    if (showRing) {
      const r = Math.max(0.25, horizontalRange(t.range3, p.y));
      o.ring.position.set(p.x, 0.006, p.z);
      o.ring.scale.setScalar(r);
      o.ring.material.opacity = 0.35 + 0.4 * t.flash;
    }

    const sim = state.sim?.tiles.find(s => `sim:${s.id}` === t.key);
    o.truth.visible = state.showTruth && !!sim;
    if (sim) o.truth.position.set(sim.x, 0.015, sim.z);
  }
}

// ---------------------------------------------------------------- desktop sim movement
const keys = new Set();
addEventListener('keydown', e => { if (state.view === 'desk') keys.add(e.key.toLowerCase()); });
addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
const padHeld = new Set();
document.querySelectorAll('.pad button').forEach(b => {
  const k = b.dataset.k;
  b.addEventListener('pointerdown', e => { e.preventDefault(); padHeld.add(k); });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => padHeld.delete(k));
});

function moveSim(dt) {
  if (state.autoWalk) {
    // A relaxed 3 m x 2 m loop, about 0.5 m/s, phone pointing where you walk.
    simPose.t += dt * 0.2;
    const a = simPose.t;
    simPose.x = 1.5 * Math.sin(a); simPose.z = 1 - Math.cos(a);
    simPose.yaw = Math.atan2(-1.5 * Math.cos(a), -Math.sin(a));
    return;
  }
  const on = k => keys.has(k) || padHeld.has(k);
  const turn = (on('q') || on('arrowleft') || on('turnL') ? 1 : 0) - (on('e') || on('arrowright') || on('turnR') ? 1 : 0);
  const fwd = (on('w') || on('arrowup') || on('fwd') ? 1 : 0) - (on('s') || on('arrowdown') || on('back') ? 1 : 0);
  const side = (on('d') || on('right') ? 1 : 0) - (on('a') || on('left') ? 1 : 0);
  simPose.yaw += turn * dt * 1.6;
  const sp = 1.1 * dt, s = Math.sin(simPose.yaw), c = Math.cos(simPose.yaw);
  simPose.x += (-s * fwd + c * side) * sp;
  simPose.z += (-c * fwd - s * side) * sp;
}

function placeDeskCamera() {
  const p = state.pose;
  phoneMesh.position.set(p.x, PHONE_H, p.z);
  phoneMesh.rotation.set(0, p.yaw, 0);
  if (state.deskCam === 'phone') {
    phoneMesh.visible = false;
    camera.position.set(p.x, PHONE_H, p.z);
    camera.rotation.set(-0.32, p.yaw, 0, 'YXZ');
  } else {
    phoneMesh.visible = true;
    camera.position.set(0.6, 9.5, 8.2);
    camera.lookAt(0.6, 0, -0.4);
  }
}

// ---------------------------------------------------------------- HUD
function renderCards() {
  const list = $('list');
  const tiles = [...state.tiles.values()].sort((a, b) => a.id - b.id);
  if (!tiles.length) { list.innerHTML = '<div class="empty">Listening for tiles…</div>'; return; }
  list.querySelector('.empty')?.remove();
  for (const t of tiles) {
    if (t.card) continue;
    const el = document.createElement('div');
    el.className = 'card';
    el.innerHTML = `<h3>Tile ${t.id}<em></em></h3><div class="steps"></div><div class="where"></div><div class="meter"><i></i></div>`;
    t.card = el;
  }
  list.append(...tiles.map(t => t.card));   // re-append in id order
}

function updateHud() {
  const p = state.pose;
  let anyLocated = false, anyTile = false, bestSpread = 0;
  for (const t of state.tiles.values()) {
    if (!t.card) continue;
    anyTile = true;
    const el = t.card;
    el.classList.toggle('flash', t.flash > 0.4);
    el.querySelector('.steps').innerHTML = `${t.steps == null ? '—' : t.steps.toLocaleString()}<small>steps</small>`;
    el.querySelector('em').textContent = t.rssi == null ? '' : `${Math.round(t.rssi)} dBm`;
    const sp = spread(t.set.items);
    bestSpread = Math.max(bestSpread, sp.minor);
    let where, pct;
    if (t.est) {
      anyLocated = true;
      const d = p ? Math.hypot(t.est.x - p.x, t.est.z - p.z) : 0;
      where = `<b>${d.toFixed(1)} m</b> away · ±${t.est.sigma.toFixed(1)} m${t.est.ambiguous ? ' · walk sideways' : ''}`;
      pct = Math.round(100 * THREE.MathUtils.clamp(1 - (t.est.sigma - 0.2) / 2.3, 0.1, 1));
    } else if (t.range3 != null) {
      where = p ? `about <b>${Math.max(0.3, horizontalRange(t.range3, p.y)).toFixed(1)} m</b> · locating` : `about <b>${t.range3.toFixed(1)} m</b> (no AR tracking)`;
      pct = Math.round(100 * Math.min(0.9, sp.major / 1.2 * 0.6 + sp.minor / 0.6 * 0.3));
    } else { where = 'waiting for signal'; pct = 0; }
    el.dataset.located = t.est ? 'yes' : 'no';
    el.querySelector('.where').innerHTML = where;
    el.querySelector('.meter i').style.width = pct + '%';
  }
  const hint = $('hint');
  if (!anyTile) hint.innerHTML = state.source === 'ble' ? 'Listening for tiles nearby…' : 'Starting simulated tiles…';
  else if (!p) hint.innerHTML = 'No position tracking: distances only';
  else if (!anyLocated) hint.innerHTML = bestSpread < 0.25 ? 'Walk a few steps <b>sideways</b> to locate tiles' : 'Keep walking, <b>change direction</b> once';
  else if ([...state.tiles.values()].some(t => !t.est)) hint.innerHTML = 'Some tiles located. Keep walking for the rest';
  else hint.innerHTML = 'All tiles located. Step on one to see it light up';
  drawRadar();
}

function drawRadar() {
  const c = $('radar'), x = c.getContext('2d'), W = c.width, R = W / 2 - 6, range = 6;
  x.clearRect(0, 0, W, W);
  x.save(); x.translate(W / 2, W / 2);
  x.strokeStyle = '#30446A'; x.lineWidth = 2;
  for (const m of [2, 4, 6]) { x.beginPath(); x.arc(0, 0, R * m / range, 0, 7); x.stroke(); }
  const p = state.pose;
  // Heading up: rotate world by yaw.
  if (p) x.rotate(p.yaw);
  const toPx = (wx, wz) => [(wx - (p?.x ?? 0)) * R / range, (wz - (p?.z ?? 0)) * R / range];
  for (const t of state.tiles.values()) {
    if (t.est) {
      const [a, b] = toPx(t.est.x, t.est.z);
      const s = Math.max(5, 1.5 * t.est.sigma * R / range);
      x.fillStyle = 'rgba(255,194,26,.18)'; x.beginPath(); x.arc(a, b, s, 0, 7); x.fill();
      x.fillStyle = t.flash > 0.3 ? '#FFF2B8' : '#FFC21A'; x.beginPath(); x.arc(a, b, 9, 0, 7); x.fill();
      x.save(); x.translate(a, b); if (p) x.rotate(-p.yaw);
      x.fillStyle = '#15233A'; x.font = '700 13px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(t.id, 0, 1);
      x.restore();
    } else if (t.range3 != null && p) {
      x.strokeStyle = 'rgba(255,255,255,.35)'; x.setLineDash([5, 6]);
      x.beginPath(); x.arc(0, 0, Math.min(R, horizontalRange(t.range3, p.y) * R / range), 0, 7); x.stroke(); x.setLineDash([]);
    }
    const sim = state.showTruth && state.sim?.tiles.find(s => `sim:${s.id}` === t.key);
    if (sim) { const [a, b] = toPx(sim.x, sim.z); x.strokeStyle = '#3BC47A'; x.lineWidth = 2; x.strokeRect(a - 6, b - 6, 12, 12); }
  }
  x.restore();
  // Phone marker (always pointing up).
  x.fillStyle = '#fff'; x.beginPath(); x.moveTo(W / 2, W / 2 - 11); x.lineTo(W / 2 + 8, W / 2 + 8); x.lineTo(W / 2, W / 2 + 3); x.lineTo(W / 2 - 8, W / 2 + 8); x.closePath(); x.fill();
}

function setStatus(text, s = 'live') { const el = $('status'); el.dataset.state = s; el.querySelector('span').textContent = text; }

// ---------------------------------------------------------------- capabilities
async function checkCaps() {
  const xrOk = !!navigator.xr && await navigator.xr.isSessionSupported('immersive-ar').catch(() => false);
  const bt = bluetoothSupport();
  const rows = [
    ['HTTPS', window.isSecureContext ? 'yes' : 'no', window.isSecureContext ? 'Secure page: camera and Bluetooth allowed.' : 'Open this page over https:// (the tile’s own WiFi page is plain http).'],
    ['AR camera (WebXR)', xrOk ? 'yes' : 'no', xrOk ? 'immersive-ar is available.' : 'Not on this device/browser. Use Chrome on an ARCore Android phone.'],
    ['Bluetooth tiles', bt.ok ? (bt.mode === 'scan' ? 'yes' : 'maybe') : 'no', bt.ok ? (bt.mode === 'scan' ? 'Can scan all tiles at once.' : bt.why) : bt.why],
  ];
  $('caps').innerHTML = rows.map(([b, ok, s]) => `<li data-ok="${ok}"><span class="mark">${ok === 'yes' ? '✓' : ok === 'no' ? '✕' : '!'}</span><div><b>${b}</b><span>${s}</span></div></li>`).join('');
  $('go-ar-ble').disabled = !(xrOk && bt.ok);
  $('go-ar-sim').disabled = !xrOk;
  return { xrOk, bt };
}

// ---------------------------------------------------------------- sessions
async function startSource(source) {
  state.source = source;
  if (source === 'sim') {
    state.sim = startSimulator(() => state.pose || { x: 0, y: PHONE_H, z: 0 }, onReading, { noiseDb: Number(params.get('noise') ?? 4) });
    setStatus('Simulated tiles', 'warn');
  } else {
    state.ble = await startBluetooth(onReading, s => setStatus(s, 'live'));
    $('add-tile').hidden = !state.ble.addMore;
  }
}

async function startAR(source) {
  const session = await navigator.xr.requestSession('immersive-ar', {
    optionalFeatures: ['local-floor', 'hit-test', 'dom-overlay'],
    domOverlay: { root: $('overlay') },
  });
  // Prefer a floor-level origin; fall back to 'local' and find the floor with hit-test.
  state.refType = 'local-floor';
  try { await session.requestReferenceSpace('local-floor'); } catch { state.refType = 'local'; }
  renderer.xr.setReferenceSpaceType(state.refType);
  await renderer.xr.setSession(session);
  try {
    const viewer = await session.requestReferenceSpace('viewer');
    state.hitSource = await session.requestHitTestSource?.({ space: viewer });
  } catch { state.hitSource = null; }
  session.addEventListener('end', stopAll);
  state.view = 'ar';
  deskWorld.visible = false; phoneMesh.visible = false;
  enterHud();
  await startSource(source);
}

async function startDesk(source) {
  state.view = 'desk';
  deskWorld.visible = true;
  scene.background = new THREE.Color(0xE4E6E3);
  scene.fog = new THREE.Fog(0xE4E6E3, 14, 26);
  enterHud();
  $('sim-controls').hidden = false;
  addSimChips();
  await startSource(source);
}

function addSimChips() {
  const bar = $('bar');
  const chip = (label, pressed, on) => {
    const b = document.createElement('button'); b.className = 'chip sim-chip'; b.textContent = label;
    b.setAttribute('aria-pressed', String(pressed));
    b.onclick = () => { const v = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(v)); on(v); };
    bar.prepend(b);
  };
  chip('Phone view', state.deskCam === 'phone', v => state.deskCam = v ? 'phone' : 'overhead');
  chip('True positions', state.showTruth, v => state.showTruth = v);
  chip('Auto walk', state.autoWalk, v => state.autoWalk = v);
}

function enterHud() {
  $('start').hidden = true; $('hud').hidden = false;
  setStatus('Starting', 'warn');
}

function stopAll() {
  state.sim?.stop(); state.ble?.stop?.();
  state.sim = state.ble = null;
  for (const t of state.tiles.values()) scene.remove(t.obj.g);
  state.tiles.clear();
  state.view = null; state.pose = null; state.floorY = null; state.hitSource = null;
  deskWorld.visible = false; phoneMesh.visible = false; scene.background = null; scene.fog = null;
  document.querySelectorAll('.sim-chip').forEach(b => b.remove());
  $('sim-controls').hidden = true; $('hud').hidden = true; $('start').hidden = false;
  $('list').innerHTML = '<div class="empty">Listening for tiles…</div>';
  setStatus('Ready', 'idle');
}

function fail(e) {
  console.error(e);
  setStatus(e.message || String(e), 'err');
  if (state.view === 'desk' || !renderer.xr.isPresenting) { if (!state.view) return; }
}

// Taps on the HUD must not count as AR "select" taps.
$('overlay').addEventListener('beforexrselect', e => e.preventDefault());
$('go-ar-ble').onclick = () => startAR('ble').catch(fail);
$('go-ar-sim').onclick = () => startAR('sim').catch(fail);
$('go-desk-sim').onclick = () => startDesk('sim').catch(fail);
$('add-tile').onclick = () => state.ble?.addMore?.().catch(fail);
$('reset').onclick = () => { for (const t of state.tiles.values()) { t.set.clear(); t.est = null; t.shown = null; } };
$('exit').onclick = () => { const s = renderer.xr.getSession(); if (s) s.end(); else stopAll(); };

addEventListener('resize', () => {
  if (renderer.xr.isPresenting) return;
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight, false);
});

// ---------------------------------------------------------------- loop
let last = performance.now(), hudAt = 0;
renderer.setAnimationLoop((time, frame) => {
  const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (!state.view) { renderer.clear(); return; }
  if (state.view === 'desk') moveSim(dt);
  updateHitTest(frame);
  updatePose(frame);
  solveTiles(now);
  placeTiles(dt);
  if (state.view === 'desk') placeDeskCamera();
  if (now - hudAt > 120) { updateHud(); hudAt = now; }
  if (state.tiles.size && state.source === 'sim') setStatus(`${state.tiles.size} simulated tiles`, 'warn');
  renderer.render(scene, camera);
});

// For tests and debugging: tile estimates vs. simulator truth.
window.__ar = {
  state,
  report() {
    return [...state.tiles.values()].map(t => {
      const sim = state.sim?.tiles.find(s => `sim:${s.id}` === t.key);
      return {
        id: t.id, steps: t.steps, samples: t.set.items.length,
        est: t.est && { x: +t.est.x.toFixed(2), z: +t.est.z.toFixed(2), sigma: +t.est.sigma.toFixed(2), ambiguous: t.est.ambiguous },
        truth: sim && { x: sim.x, z: sim.z },
        error: sim && t.est ? +Math.hypot(t.est.x - sim.x, t.est.z - sim.z).toFixed(2) : null,
      };
    });
  },
};

checkCaps().then(() => { if (params.has('sim')) startDesk('sim').catch(fail); });
