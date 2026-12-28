// The marks scanners leave, one by one: each is made on a shape whose real surface
// is known, taken out again, and measured.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clean } from '../engine/clean.js';
import { countCrossings } from '../engine/cross.js';
import { joinDots } from '../engine/dots.js';
import { surface } from '../engine/field.js';
import { bounds, measure } from '../engine/mesh.js';
import { calm } from '../engine/ripples.js';
import { suit } from '../engine/smooth.js';
import { tidy } from '../engine/thin.js';
import { apart, scatter } from './real/apart.js';
import { bell, dice, known } from './score/shapes.mjs';

const file = (m) => ({ v: m.v, f: m.f, soup: false, kind: 'obj', unit: 'mm', notes: [], name: 'made' });
const far = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
const point = (m, a) => [m.v[3 * a], m.v[3 * a + 1], m.v[3 * a + 2]];
const middle = (m, t) => [0, 1, 2].map((k) => (m.v[3 * m.f[3 * t] + k] + m.v[3 * m.f[3 * t + 1] + k] + m.v[3 * m.f[3 * t + 2] + k]) / 3);
const without = (m, gone) => ({ v: m.v, f: m.f.filter((_, h) => !gone(middle(m, (h / 3) | 0))) });
const moved = (m, by) => ({ v: Float64Array.from(m.v, (x, i) => x + by[i % 3]), f: m.f });
const both = (a, b) => { const v = new Float64Array(a.v.length + b.v.length); v.set(a.v); v.set(b.v, a.v.length); return { v, f: Uint32Array.from([...a.f, ...Array.from(b.f, (x) => x + a.v.length / 3)]) }; };
const spots = (m, yes) => { const out = []; for (let t = 0; t < m.f.length / 3; t++) if (yes(middle(m, t))) for (let k = 0; k < 3; k++) out.push(...point(m, m.f[3 * t + k])); return out; };
const say = (r, title) => r.steps.find((s) => s.title === title)?.text || '';
/** How far nearly all of a surface is from the real one. */
const off = (m, real, share = 0.99) => { const e = Float64Array.from(apart(scatter(m.v, m.f, 15000, 3), real.v, real.f)).sort(); return e[Math.floor(share * (e.length - 1))]; };
function facings(m) {
  const N = new Float64Array(m.v.length);
  for (let t = 0; t < m.f.length; t += 3) {
    const [a, b, c] = [m.f[t], m.f[t + 1], m.f[t + 2]].map((x) => point(m, x));
    const [u, w] = [b, c].map((p) => p.map((x, k) => x - a[k]));
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) N[3 * m.f[t + j] + k] += n[k];
  }
  for (let i = 0; i < N.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; for (let k = 0; k < 3; k++) N[i + k] /= l; }
  return N;
}
/** Pushes each point out along the way it faces. */
const push = (m, by) => { const N = facings(m); return { v: Float64Array.from(m.v, (x, i) => x + by((i / 3) | 0) * N[i]), f: m.f }; };
/** A solid from a rule that says how far a place is from its surface, below zero inside. */
function made(rule, lo, size, cell) {
  const dim = size.map((s) => Math.ceil(s / cell) + 1);
  const d = new Float32Array(dim[0] * dim[1] * dim[2]);
  for (let z = 0; z < dim[2]; z++) for (let y = 0; y < dim[1]; y++) for (let x = 0; x < dim[0]; x++) d[x + dim[0] * (y + dim[1] * z)] = rule(lo[0] + x * cell, lo[1] + y * cell, lo[2] + z * cell);
  return surface({ d, dim, from: lo, cell }, 0);
}
const [box, ball, steps] = await Promise.all(['box', 'ball', 'steps'].map(known));

test('a hole across an edge or a corner gets the edge back', async () => {
  const b = bounds(box.v, box.f);
  const [x, y, z] = b.lo;
  for (const at of [[x + b.size[0] / 2, y, z + b.size[2]], [x + b.size[0], y, z + b.size[2]]]) {
    const r = await clean(file(without(box, (p) => far(p, at) < 9)), { holes: Infinity, mirror: false });
    assert.ok(r.ready);
    assert.match(say(r, 'Holes'), /Carried sharp edges across it/);
    assert.ok(off(r.mesh, box, 1) < 0.02, `${off(r.mesh, box, 1)} mm off`);
  }
});

test('flat neighbors don’t count as cutting through each other', () => {
  const v = Float64Array.from([-0.2089316, 0.80952173, -1.9193, -0.20962496, 0.9095217, -1.8193, -0.20891504, 0.80952173, -1.8193, -0.2096084, 0.9095217, -1.7193, -0.20889848, 0.80952173, -1.7193]);
  assert.equal(countCrossings(v, Uint32Array.from([0, 1, 2, 2, 3, 4])).count, 0);
  const cut = Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 0.2, 0.2, -1, 0.2, 0.2, 1, 0.3, 0.2, 1]);
  assert.equal(countCrossings(cut, Uint32Array.from([0, 1, 2, 3, 4, 5])).count, 2);
});

test('spikes are laid flat, and can be left', async () => {
  const chance = dice(3);
  const tips = new Set(Array.from({ length: 12 }, () => Math.floor(chance() * (ball.v.length / 3))));
  const m = push(ball, (a) => (tips.has(a) ? 6 : 0));
  const r = await clean(file(m), {});
  assert.ok(r.ready);
  assert.ok(off(r.mesh, ball, 1) < 1, `${off(r.mesh, ball, 1)} mm still stands out`);
  const left = await clean(file(m), { spikes: false });
  assert.ok(off(left.mesh, ball, 1) > 2);
});

test('a second pass that is a little off is moved back', async () => {
  const r = await clean(file(both(steps, without(moved(steps, [0.7, -0.5, 0.5]), (p) => p[2] > 25))), {});
  assert.ok(r.ready);
  assert.equal(r.after.shells, 1);
  assert.ok(off(r.mesh, steps) < 0.05);
});

test('what is hidden inside goes, and solids that run into each other become one', async () => {
  const small = { v: ball.v.map((x) => x * 0.3), f: ball.f };
  const r = await clean(file(both(ball, small)), {});
  assert.equal(r.after.shells, 1);
  assert.match(say(r, 'Inside parts'), /1 solid/);
  assert.equal((await clean(file(both(ball, small)), { inner: false })).after.shells, 2);
  const two = await clean(file(both(ball, moved(small, [50, 0, 0]))), {});
  assert.ok(two.ready);
  assert.equal(two.after.shells, 1);
  assert.equal(two.after.crossings, 0);
});

test('stray dots around a point cloud are left out', () => {
  const chance = dice(8);
  const v = Array.from(scatter(ball.v, ball.f, 40000, 3)).slice(0, 120000);
  for (let i = 0; i < 400; i++) for (let k = 0; k < 3; k++) v.push(-80 + 160 * chance());
  const s = joinDots({ v: Float64Array.from(v) });
  assert.ok(s.strays > 300, `${s.strays} strays`);
  assert.ok(off(s, ball) < 0.6);
});

test('a crumpled part gets a new surface, and the rest stays as it was', async () => {
  const at = point(ball, Math.floor(ball.v.length / 7));
  const chance = dice(9);
  const m = push(ball, (a) => (far(point(ball, a), at) < 12 ? 2.5 * bell(chance) : 0));
  const r = await clean(file(m), { spikes: false, edits: [{ kind: 'rebuild', spots: spots(m, (p) => far(p, at) < 15) }] });
  assert.ok(r.ready, JSON.stringify(r.checks));
  assert.match(say(r, 'Rebuilt part'), /new surface/);
  assert.equal(r.after.crossings, 0);
  assert.equal(r.after.shells, 1);
  const still = without(r.mesh, (p) => far(p, at) < 20);
  assert.ok(off(still, ball, 1) < 1e-3);
});

test('things that grew together are split where one side was marked', async () => {
  const neck = made((x, y, z) => Math.min(Math.hypot(x + 14, y, z) - 12, Math.hypot(x - 14, y, z) - 12, Math.max(Math.hypot(y, z) - 4, Math.abs(x) - 8)), [-28, -14, -14], [56, 28, 28], 0.8);
  const was = measure(neck.v, neck.f).volume;
  const r = await clean(file(neck), { edits: [{ kind: 'part', spots: spots(neck, (p) => Math.abs(p[0]) < 1.6 && p[1] < -2) }] });
  assert.ok(r.ready, JSON.stringify(r.checks));
  assert.equal(r.after.shells, 2);
  assert.equal(r.after.crossings, 0);
  assert.ok(Math.abs(r.after.volume / was - 1) < 0.01);
  const no = await clean(file(neck), { edits: [{ kind: 'part', spots: spots(neck, (p) => p[0] > 20) }] }); // no band
  assert.equal(no.after.shells, 1);
  assert.match(no.left.join(' '), /couldn’t split/);
});

test('even waves are found and taken out, and a clean scan is left alone', () => {
  const wave = (a) => 0.15 * Math.sin((2 * Math.PI * ball.v[3 * a + 2]) / 5);
  const m = push(ball, wave);
  const r = calm(m.v, m.f);
  assert.ok(Math.abs(r.found[0].long - 5) < 0.2, `${r.found[0].long} mm`);
  const rough = (v) => Math.sqrt(v.reduce((s, x, i) => s + (x - ball.v[i]) ** 2, 0) / v.length);
  assert.ok(rough(r.v) < 0.5 * rough(m.v), `${rough(r.v)} of ${rough(m.v)}`);
  assert.equal(calm(ball.v, ball.f), null);
});

test('automatic smoothing works where it is rough and leaves the rest', () => {
  const chance = dice(4);
  const m = push(steps, (a) => (steps.v[3 * a] > 0 ? 0.12 * bell(chance) : 0));
  const r = suit(m.v, m.f, 100);
  const rough = (v, half) => { let [s, n] = [0, 0]; for (let i = 0; i < v.length; i += 3) if (half ? steps.v[i] > 1 : steps.v[i] < -3) { s += far(v.slice(i, i + 3), steps.v.slice(i, i + 3)) ** 2; n++; } return Math.sqrt(s / n); };
  assert.ok(rough(r.v, true) < 0.6 * rough(m.v, true));
  assert.ok(rough(r.v, false) < 0.003);
});

test('needles are tidied without moving the surface', () => {
  const [v, f] = [[...ball.v], [...ball.f]];
  for (let n = 0; n < 200; n++) { // a point right next to a corner makes two needles
    const t = 3 * (n * 11);
    const [a, b, c] = [f[t], f[t + 1], f[t + 2]];
    const id = v.length / 3;
    for (let k = 0; k < 3; k++) v.push(0.99 * v[3 * a + k] + 0.005 * v[3 * b + k] + 0.005 * v[3 * c + k]);
    f.splice(t, 3, id, b, c);
    f.push(a, b, id, a, id, c);
  }
  const m = { v: Float64Array.from(v), f: Uint32Array.from(f) };
  const r = tidy(m.v, m.f, 0.01);
  assert.ok(r.was - r.now >= 390, `${r.was} > ${r.now}`);
  assert.equal(measure(m.v, r.f).openEdges, 0);
  assert.ok(off({ v: m.v, f: r.f }, ball, 1) < 0.02);
});

test('a ragged edge is cut back to an even line', async () => {
  const m = without(ball, (p) => { const a = Math.atan2(p[1], p[0]); return p[2] > 25 + 2 * Math.sin(23 * a) + 1.5 * Math.sin(61 * a); });
  const [was, now] = [await clean(file(m), { holes: 0 }), await clean(file(m), { holes: 0, trim: true })];
  assert.match(say(now, 'Edges'), /1 ragged edge/);
  const long = (r) => r.after.holes.reduce((s, h) => s + h.length, 0);
  const tall = (r) => { const z = r.holes[0].ring.filter((_, i) => i % 3 === 2); return Math.max(...z) - Math.min(...z); };
  assert.ok(tall(now) < 0.4 * tall(was), `${tall(now)} of ${tall(was)}, ${long(now)}`);
  assert.ok((await clean(file(m), { holes: Infinity, trim: true })).ready);
});

test('cracks close as wide as they said, and the surface next to them stays', async () => {
  const [top, low] = [without(steps, (p) => p[2] < 20), without(steps, (p) => p[2] >= 20)];
  const m = both(moved(top, [0, 0, 0.6]), low);
  const r = await clean(file(m), { weld: 0.8, stitch: false, mirror: false });
  assert.ok(r.ready);
  assert.equal(r.after.shells, 1);
  assert.ok(off(r.mesh, steps, 1) < 0.65);
  assert.equal(r.after.triangles, steps.f.length / 3);
});
