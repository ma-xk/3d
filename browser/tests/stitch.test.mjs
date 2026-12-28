// Torn, doubled and one-sided scans of shapes with a known answer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clean } from '../engine/clean.js';
import { keepFaces, measure } from '../engine/mesh.js';
import { asFile, box, known } from './score/shapes.mjs';
import { volume, wreck } from './score/damage.mjs';

const middle = ({ v, f }, t, k) => (v[3 * f[3 * t] + k] + v[3 * f[3 * t + 1] + k] + v[3 * f[3 * t + 2] + k]) / 3;
const near = (a, b, share, what) => assert.ok(Math.abs(a - b) < share * b, `${what}: ${a}, not ${b}`);

test('a shape torn in two is joined, not capped twice', async () => {
  const ball = await known('ball');
  const torn = keepFaces(ball.f, (t) => Math.abs(middle(ball, t, 2) - 1.5 * Math.sin(middle(ball, t, 0) / 8)) > 1);
  const r = await clean(asFile({ v: ball.v, f: torn }), { holes: Infinity });
  assert.equal(r.ready, true, JSON.stringify(r.checks));
  assert.equal(r.after.shells, 1);
  near(volume(r.mesh), volume(ball), 0.002, 'volume');
  assert.match(r.steps.find((s) => s.title === 'Gaps').text, /1 pair/);
  const apart = await clean(asFile({ v: ball.v, f: torn }), { holes: 5 }); // both rims are wider than that
  assert.equal(apart.steps.some((s) => s.title === 'Gaps'), false);
});

test('small holes side by side stay two holes', async () => {
  const block = await known('box');
  const top = block.v.reduce((a, x, i) => (i % 3 === 2 ? Math.max(a, x) : a), 0);
  const holes = keepFaces(block.f, (t) => { const [x, y, z] = [0, 1, 2].map((k) => middle(block, t, k)); return z < top - 0.01 || Math.min(Math.hypot(x - 40, y - 30), Math.hypot(x - 50, y - 30)) > 4; });
  assert.ok(holes.length < block.f.length);
  const r = await clean(asFile({ v: block.v, f: holes }), { holes: Infinity });
  assert.equal(r.ready, true);
  assert.equal(r.steps.some((s) => s.title === 'Gaps'), false);
  near(volume(r.mesh), volume(block), 1e-3, 'volume');
});

test('a second pass that doesn’t line up is trimmed to the holes in the first', async () => {
  const steps = await known('steps');
  const r = await clean(asFile(wreck(steps, 'doubled', 148)), { holes: Infinity });
  assert.equal(r.ready, true, JSON.stringify(r.checks));
  assert.equal(r.after.shells, 1);
  near(volume(r.mesh), volume(steps), 0.002, 'volume');
  assert.match(r.steps.find((s) => s.title === 'Second passes').text, /1 layer/);
});

test('a missing side is copied from the other, but only when both sides match', async () => {
  const ball = await known('ball');
  const half = wreck(ball, 'oneside', 126);
  const r = await clean(asFile(half), { holes: Infinity });
  assert.equal(r.ready, true, JSON.stringify(r.checks));
  near(volume(r.mesh), volume(ball), 0.001, 'volume');
  assert.ok(r.steps.some((s) => s.title === 'Mirrored'));
  assert.ok(r.invented > 0.1, `${r.invented} of it is ours, and we say so`);
  const plain = await clean(asFile(half), { holes: Infinity, round: false });
  assert.equal(plain.steps.some((s) => s.title === 'Mirrored'), false);
  // Bend the ball out of shape, and there is nothing to copy.
  const lump = { v: ball.v.map((x, i) => { const p = [0, 1, 2].map((k) => ball.v[i - (i % 3) + k] / 100); return x + [14 * Math.sin(5 * p[1] + 1) * p[2], 11 * Math.sin(4 * p[2]) * p[0], 12 * Math.sin(6 * p[0] + 2) * p[1]][i % 3]; }), f: ball.f };
  const odd = await clean(asFile(wreck(lump, 'oneside', 126)), { holes: Infinity });
  assert.equal(odd.ready, true, JSON.stringify(odd.checks));
  assert.equal(odd.steps.some((s) => s.title === 'Mirrored'), false);
});

test('an open sheet of ground isn’t mirrored', async () => {
  const block = await known('box');
  const top = keepFaces(block.f, (t) => middle(block, t, 2) > 0.01);
  const r = await clean(asFile({ v: block.v, f: top }), { holes: Infinity });
  assert.equal(r.ready, true);
  assert.equal(measure(r.mesh.v, r.mesh.f).closed, true);
  near(volume(r.mesh), volume(block), 1e-3, 'volume');
});

test('a surface that cuts through itself can be wrapped in a new one', async () => {
  const a = box([60, 40, 30], 24);
  const v = new Float64Array(2 * a.v.length);
  v.set(a.v);
  v.set(a.v.map((x, i) => x + [35, 12, 9][i % 3]), a.v.length);
  const f = new Uint32Array(2 * a.f.length);
  f.set(a.f);
  f.set(a.f.map((x) => x + a.v.length / 3), a.f.length);
  const r = await clean(asFile({ v, f }), { holes: Infinity, rebuild: true });
  assert.equal(r.ready, true, JSON.stringify(r.checks));
  assert.equal(r.after.crossings, 0);
  assert.equal(r.after.shells, 1);
  near(volume(r.mesh), 2 * 60 * 40 * 30 - 25 * 28 * 21, 0.01, 'volume');
  assert.equal(r.traced, null); // nothing is exactly as scanned, and the page says so
});
