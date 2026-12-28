// Rounder patches, smoothing and wall thickness, on shapes with a known answer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clean } from '../engine/clean.js';
import { fillHoles } from '../engine/fill.js';
import { keepFaces } from '../engine/mesh.js';
import { STRENGTHS, smooth } from '../engine/smooth.js';
import { bands, thickness } from '../engine/thick.js';

let seed = 3;
const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };

/** A box of even squares, from the origin to `size`, `n` along each side. */
function box(size, n = 30) {
  const v = [];
  const f = [];
  const id = new Map();
  const point = (c) => { const k = c.join(); if (!id.has(k)) { id.set(k, v.length / 3); v.push(...c.map((x, i) => (x * size[i]) / n)); } return id.get(k); };
  for (let o = 0; o < 3; o++) for (const s of [0, n]) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const at = (x, y) => { const c = [0, 0, 0]; c[o] = s; c[(o + 1) % 3] = x; c[(o + 2) % 3] = y; return point(c); };
    const q = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
    if (!s) q.reverse();
    f.push(q[0], q[1], q[2], q[0], q[2], q[3]);
  }
  return { v: Float64Array.from(v), f: Uint32Array.from(f) };
}
const R = 30;
function ball(rough = 0) {
  const { v, f } = box([2, 2, 2], 40);
  for (let i = 0; i < v.length; i += 3) { const l = Math.hypot(v[i] - 1, v[i + 1] - 1, v[i + 2] - 1); const r = R + rough * random(); for (let k = 0; k < 3; k++) v[i + k] = ((v[i + k] - 1) * r) / l; }
  return { v, f };
}
/** Opens the top of a ball down to `angle` degrees, with a wavy rim. */
const open = ({ v, f }, angle) => keepFaces(f, (t) => ![0, 1, 2].every((k) => { const a = 3 * f[3 * t + k]; return Math.acos(v[a + 2] / Math.hypot(v[a], v[a + 1], v[a + 2])) < (angle * (1 + 0.1 * Math.sin(3 * Math.atan2(v[a + 1], v[a]))) * Math.PI) / 180; }));
const file = (m) => ({ ...m, unit: 'mm', soup: false, notes: [], kind: 'obj', name: 'test' });

test('a hole in a ball is closed round, not flat', () => {
  for (const [rough, angle] of [[0, 15], [0, 40], [0.1, 40]]) {
    const b = ball(rough);
    const g = open(b, angle);
    const off = (round) => { const r = fillHoles(b.v, g, () => true, null, () => round); assert.equal(r.filled, 1); let worst = 0; for (let i = b.v.length; i < r.v.length; i += 3) worst = Math.max(worst, Math.abs(Math.hypot(r.v[i], r.v[i + 1], r.v[i + 2]) - R)); return worst; };
    const [flat, round] = [off(false), off(true)];
    assert.ok(round < 0.35 * flat, `${angle} degrees: ${flat} flat, ${round} round`);
  }
});

test('the side a thing stood on stays flat, and so does a hole in something flat', () => {
  const cup = box([40, 40, 40]);
  const under = keepFaces(cup.f, (t) => ![0, 1, 2].every((k) => cup.v[3 * cup.f[3 * t + k] + 2] === 0));
  const base = fillHoles(cup.v, under, () => true);
  assert.equal(base.rounded, 0);
  for (let i = cup.v.length; i < base.v.length; i += 3) assert.ok(Math.abs(base.v[i + 2]) < 1e-6);
  const top = keepFaces(cup.f, (t) => ![0, 1, 2].every((k) => { const a = 3 * cup.f[3 * t + k]; return cup.v[a + 2] === 40 && Math.hypot(cup.v[a] - 20, cup.v[a + 1] - 20) < 8; }));
  const lid = fillHoles(cup.v, top, () => true);
  assert.equal(lid.filled, 1);
  for (let i = cup.v.length; i < lid.v.length; i += 3) assert.ok(Math.abs(lid.v[i + 2] - 40) < 1e-6);
});

test('a rounded top may make the model taller, and is still ready', async () => {
  const b = ball(0.05);
  const r = await clean(file({ v: b.v, f: open(b, 35) }), { holes: Infinity });
  assert.equal(r.ready, true, JSON.stringify(r.checks));
  assert.ok(r.after.size[2] > r.before.size[2] + 3);
  const flat = await clean(file({ v: b.v, f: open(b, 35) }), { holes: Infinity, round: false });
  assert.ok(flat.after.size[2] < r.after.size[2] - 3);
});

test('smoothing takes off bumps, keeps edges, and stays within its limit', () => {
  const clear = box([60, 60, 60], 60);
  const v = clear.v.map((x) => x + 0.4 * random());
  const off = (w) => { let s = 0; for (let i = 0; i < w.length; i += 3) s += Math.min(...[0, 1, 2].flatMap((k) => [Math.abs(w[i + k]), Math.abs(60 - w[i + k])])) ** 2; return Math.sqrt(s / (w.length / 3)); };
  for (const [name, share] of [['light', 0.55], ['strong', 0.3]]) {
    const w = smooth(v, clear.f, STRENGTHS[name], 60);
    assert.ok(off(w) < share * off(v), `${name}: ${off(v)} is now ${off(w)}`);
    let pulled = 0;
    let n = 0;
    for (let i = 0; i < w.length; i += 3) {
      assert.ok(Math.hypot(w[i] - v[i], w[i + 1] - v[i + 1], w[i + 2] - v[i + 2]) <= 60 * STRENGTHS[name].cap + 1e-9);
      const on = [0, 1, 2].filter((k) => clear.v[i + k] === 0 || clear.v[i + k] === 60);
      if (on.length === 2) for (const k of on) { pulled += clear.v[i + k] ? 60 - w[i + k] : w[i + k]; n++; }
    }
    assert.ok(Math.abs(pulled / n) < 0.03, `${name}: edges moved in by ${pulled / n}`);
  }
});

test('a smoothed scan is still ready, and we can still tell which part is ours', async () => {
  const b = ball(0.3);
  const g = open(b, 20);
  const r = await clean(file({ v: b.v, f: g }), { holes: Infinity, smooth: 'strong', bed: true });
  assert.equal(r.ready, true, JSON.stringify(r.checks));
  assert.match(r.steps.find((s) => s.title === 'Smoothing').text, /nothing moved more than/);
  const had = new Set();
  for (let i = 0; i < r.scan.v.length; i += 3) had.add([...r.scan.v.slice(i, i + 3)].join());
  let ours = 0;
  for (let i = 0; i < r.traced.v.length; i += 3) if (!had.has([...r.traced.v.slice(i, i + 3)].join())) ours++;
  assert.equal(r.traced.v.length, r.mesh.v.length);
  assert.ok(ours > 0 && ours < 0.2 * (r.traced.v.length / 3), `${ours} new points`);
});

test('walls are as thick as they are', () => {
  for (const [deep, share] of [[0.6, 0.97], [3, 0]]) {
    const m = box([40, 40, deep]);
    const w = thickness(m.v, m.f, 10);
    const { thin } = bands(m.f, m.v.length / 3, w, 1);
    assert.ok(Math.abs(thin - share) < 0.03, `${deep} mm: ${thin}`);
    for (let t = 0; t < w.wall.length; t++) assert.ok(w.wall[t] === Infinity || Math.abs(w.wall[t] - deep) < 1e-4);
  }
  const solid = box([20, 20, 20]); // edges and corners alone aren't thin
  assert.equal(bands(solid.f, solid.v.length / 3, thickness(solid.v, solid.f, 10), 1).thin, 0);
});
