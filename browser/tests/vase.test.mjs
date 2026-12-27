// node --test: the slower tests, on the example scan
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clean } from '../engine/clean.js';
import { measure } from '../engine/mesh.js';
import { read } from '../engine/read.js';
import { partTwins, shareCorners } from '../engine/repair.js';
import { writeSTL } from '../engine/write.js';
import { MeshoptSimplifier } from '../vendor/meshopt_simplifier.js';
import { sample } from '../sample.js';

const open = async (name, data) => ({ ...(await read(name, data)), name });

test('the example: broken in every way, then whole', async () => {
  const file = await open('vase.stl', sample());
  const r = await clean(file, { holes: Infinity, target: 60000 }, () => {}, async (v, f, target) => { await MeshoptSimplifier.ready; return MeshoptSimplifier.simplify(f, Float32Array.from(v), 3, 3 * target, 1)[0]; });
  assert.ok(r.before.holes.length > 3 && r.before.shells > 5);
  assert.equal(r.ready, true, JSON.stringify(r.checks));
  assert.equal(r.after.shells, 1);
  assert.ok(r.after.triangles <= 62000);
  assert.ok(r.bytes.length < 2e6);
});

test('single holes follow what was chosen for them', async () => {
  const file = await open('vase.stl', sample());
  const all = await clean(file, { holes: Infinity });
  assert.ok(all.holes.length > 3 && all.holes.every((h) => h.close));
  // Surfaces touch in a few places here, and an STL must not join them.
  const stl = await open('back.stl', writeSTL(partTwins(all.mesh.v, all.mesh.f), all.mesh.f));
  const joined = shareCorners(stl.v, stl.f);
  assert.equal(measure(joined.v, joined.f).closed, true);
  const keep = all.holes[1];
  const one = await clean(file, { holes: Infinity, picks: [{ ...keep, close: false }] });
  assert.equal(one.ready, false);
  assert.equal(one.after.holes.length, 1);
  assert.ok(Math.abs(one.after.holes[0].span - keep.span) < 1e-3);
  assert.match(one.left[0], /You left 1 hole open/);
  const only = await clean(file, { holes: 0, picks: [{ ...keep, close: true }] });
  assert.equal(only.after.holes.length, all.holes.length - 1);
  const small = await clean(file, { holes: 10, picks: all.holes.filter((h) => h.span > 10).map((h) => ({ ...h, close: true })) });
  assert.equal(small.ready, true);
});
