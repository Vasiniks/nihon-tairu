// node --test dashboard/ar/locate.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { rssiToDistance, distanceToRssi, RssiFilter, horizontalRange, locate, SampleSet } from './locate.js';

// Deterministic PRNG + Gaussian noise.
function rng(seed) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
function gauss(r) { return Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()); }

test('path loss round-trips', () => {
  for (const d of [0.5, 1, 3, 8]) assert.ok(Math.abs(rssiToDistance(distanceToRssi(d)) - d) < 1e-9);
  assert.ok(Math.abs(rssiToDistance(-59) - 1) < 1e-12);
});

test('horizontal range removes phone height', () => {
  assert.equal(horizontalRange(1.0, 1.3), 0);
  assert.ok(Math.abs(horizontalRange(5, 3) - 4) < 1e-12);
});

test('kalman filter smooths noise', () => {
  const r = rng(1), f = new RssiFilter();
  let v;
  for (let i = 0; i < 200; i++) v = f.update(-70 + 4 * gauss(r));
  assert.ok(Math.abs(v + 70) < 3, `filtered ${v}`);
});

test('not enough walking -> no estimate', () => {
  const s = Array.from({ length: 20 }, () => ({ x: 0, z: 0, d: 3 }));
  assert.equal(locate(s), null);
});

test('exact ranges from an L-shaped walk recover the tile', () => {
  const tile = [2.5, -3];
  const s = [];
  for (let i = 0; i <= 10; i++) s.push([i * 0.2, 0]);
  for (let i = 1; i <= 10; i++) s.push([2, -i * 0.2]);
  const samples = s.map(([x, z]) => ({ x, z, d: Math.hypot(tile[0] - x, tile[1] - z) }));
  const e = locate(samples);
  assert.ok(Math.hypot(e.x - tile[0], e.z - tile[1]) < 0.01, JSON.stringify(e));
  assert.equal(e.ambiguous, false);
});

test('noisy, filtered RSSI along walking loops: sigma is honest, typical error small', () => {
  const r = rng(7);
  const rel = [];
  let trials = 0, covered = 0;
  for (let seed = 0; seed < 10; seed++) {
    for (const tile of [[3, -2], [-2, -4], [0.5, 4], [5, 1]]) {
      const f = new RssiFilter();
      const samples = [];
      // 3 m x 2 m loop walked twice, phone 1.3 m above the floor, 5 adverts per sample, 4 dB noise
      for (let k = 0; k < 120; k++) {
        const t = (k / 60) * 2 * Math.PI;
        const x = 1.5 * Math.cos(t), z = Math.sin(t);
        const d3 = Math.hypot(tile[0] - x, tile[1] - z, 1.3);
        let v;
        for (let a = 0; a < 5; a++) v = f.update(distanceToRssi(d3) + 4 * gauss(r));
        samples.push({ x, z, d: rssiToDistance(v), h: 1.3 });
      }
      const e = locate(samples);
      const err = Math.hypot(e.x - tile[0], e.z - tile[1]);
      rel.push(err / Math.hypot(...tile));
      trials++; if (err < 2.5 * e.sigma) covered++;
    }
  }
  rel.sort((a, b) => a - b);
  const median = rel[rel.length >> 1];
  assert.ok(median < 0.25, `median relative error ${median.toFixed(2)}`);
  assert.ok(covered / trials >= 0.9, `error within 2.5 sigma in ${covered}/${trials}`);
});

test('straight walk is flagged ambiguous but still solves on one side', () => {
  const tile = [1, 3];
  const samples = Array.from({ length: 15 }, (_, i) => {
    const x = -1.5 + i * 0.2;
    return { x, z: 0, d: Math.hypot(tile[0] - x, tile[1]) };
  });
  const e = locate(samples);
  assert.equal(e.ambiguous, true);
  assert.ok(Math.abs(Math.abs(e.z) - 3) < 0.05 && Math.abs(e.x - 1) < 0.05, JSON.stringify(e));
});

test('sample set ignores standing still', () => {
  const set = new SampleSet();
  for (let i = 0; i < 10; i++) set.add({ x: 0, z: 0, d: 2 }, i * 100);
  assert.equal(set.items.length, 1);
  set.add({ x: 0.5, z: 0, d: 2 }, 1100);
  assert.equal(set.items.length, 2);
});
