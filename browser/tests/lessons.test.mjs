// Things real scans got wrong, in miniature, so that they stay fixed.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clean, prepare } from '../engine/clean.js';
import { findFloor } from '../engine/cut.js';
import { measure } from '../engine/mesh.js';

const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
const block = (at, size) => Array.from({ length: 8 }, (_, i) => at.map((x, k) => x + ((i >> k) & 1) * size[k]));

function mesh(parts) {
  const v = [];
  const f = [];
  const name = new Map();
  for (const p of parts) {
    const ids = p.map((c) => { const key = c.join(); if (!name.has(key)) { name.set(key, name.size); v.push(...c); } return name.get(key); });
    for (const [a, b, c, d] of quads) f.push(ids[a], ids[b], ids[c], ids[a], ids[c], ids[d]);
  }
  return { v: Float64Array.from(v), f: Uint32Array.from(f), unit: 'mm', soup: false, notes: [], kind: 'obj', name: 'test' };
}

/** A dome standing on a bumpy, ragged sheet of ground with nothing under it. */
function ground() {
  const n = 60;
  const v = [];
  const f = [];
  const bump = (i, j) => 1.6 * Math.sin(i * 1.3) * Math.cos(j * 0.9) + Math.sin(i * 0.31 + j * 0.47);
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
    const [x, y] = [2 * i - n, 2 * j - n];
    const r = Math.hypot(x, y);
    v.push(x, y, r < 22 ? 45 * Math.sqrt(1 - (r / 22) ** 2) : bump(i, j));
  }
  const at = (i, j) => i * (n + 1) + j;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if (Math.hypot(2 * i + 1 - n, 2 * j + 1 - n) > 52 + 5 * Math.sin(5 * Math.atan2(j - n / 2, i - n / 2))) continue;
    f.push(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j), at(i + 1, j + 1), at(i, j + 1));
  }
  return { v: Float64Array.from(v), f: Uint32Array.from(f), unit: 'mm', soup: false, notes: [], kind: 'obj', name: 'test' };
}

test('blocks that touch along an edge are parted, not torn', async () => {
  const r = await clean(mesh([block([0, 0, 0], [10, 10, 10]), block([10, 10, 0], [10, 10, 10])]), { holes: 0 });
  assert.equal(r.before.crowdedEdges, 1);
  assert.equal(r.ready, true);
  assert.ok(Math.abs(r.after.volume - 2000) < 1e-3, `volume ${r.after.volume}`);
});

test('an open underside gets a flat base when a patch would cut through', async () => {
  const r = await clean(ground(), { holes: Infinity });
  assert.equal(r.ready, true, JSON.stringify(r.checks.filter((c) => !c.ok)));
  assert.equal(r.after.crossings, 0);
  assert.match(r.steps.find((s) => s.title === 'Holes').text, /flat base/);
});

test('rough ground is found, and a thing with a flat back isn’t ground', () => {
  const g = ground();
  const found = findFloor(g.v, g.f, measure(g.v, g.f).rims);
  assert.equal(found?.sure, true);
  assert.ok(found.up[2] > 0.99);
  const b = mesh([block([0, 0, 0], [60, 40, 8]), block([20, 10, 8], [20, 20, 6])]);
  assert.notEqual(findFloor(b.v, b.f, measure(b.v, b.f).rims)?.sure, true);
});

test('a chosen piece goes, and the rest stays exactly as it was', async () => {
  const three = mesh([block([0, 0, 0], [20, 20, 20]), block([40, 0, 0], [6, 6, 6]), block([0, 40, 0], [5, 5, 5])]);
  const r = await clean(three, { drops: [[46, 6, 6]] });
  assert.equal(r.after.shells, 2);
  assert.ok(Math.abs(r.after.volume - 8125) < 1e-3, `volume ${r.after.volume}`);
  await assert.rejects(clean(three, { drops: [[0, 0, 0], [40, 0, 0], [0, 40, 0]] }), /removes the whole scan/);
});

test('"small" depends on how big the thing is', async () => {
  const lid = (k) => { const m = mesh([block([0, 0, 0], [100 * k, 100 * k, 100 * k]), block([20 * k, 20 * k, 20 * k], [5 * k, 5 * k, 5 * k])]); m.f = m.f.filter((_, h) => h < 36 || h >= 42); return m; };
  for (const k of [0.3, 1, 200]) assert.equal((await clean(lid(k))).ready, true, `at ${k}`);
  assert.equal(prepare(lid(1)).f.length, 66);
});

test('a scan of the wrong size can be scaled, and comes out the same shape', async () => {
  const file = ground();
  const a = await clean(file, { holes: Infinity });
  const b = await clean(file, { holes: Infinity, scale: 0.0125 });
  assert.equal(b.ready, a.ready);
  assert.equal(b.mesh.f.length, a.mesh.f.length);
  a.before.size.forEach((x, k) => assert.ok(Math.abs(b.before.size[k] / x - 0.0125) < 1e-9));
  a.after.size.forEach((x, k) => assert.ok(Math.abs(b.after.size[k] / x - 0.0125) < 1e-6));
  assert.match(b.steps[0].text, /0\.0125/);
});
