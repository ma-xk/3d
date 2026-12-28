// Very big scans: read a piece at a time, reduced, and still the same shape. The
// limits are turned down here, so that this stays quick.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clean } from '../engine/clean.js';
import { hugeSTL, lighter } from '../engine/huge.js';
import { bounds, measure } from '../engine/mesh.js';
import { pack, unpack } from '../engine/project.js';
import { ReadError, read } from '../engine/read.js';
import { shareCorners } from '../engine/repair.js';
import { writeSTL } from '../engine/write.js';
import { MeshoptSimplifier } from '../vendor/meshopt_simplifier.js';
import { apart, scatter } from './real/apart.js';
import { known } from './score/shapes.mjs';

await MeshoptSimplifier.ready;
const simplify = async (v, f, target, flags) => MeshoptSimplifier.simplify(f, Float32Array.from(v), 3, 3 * target, 1, flags)[0];
const ball = await known('ball');
const bytes = writeSTL(ball.v, ball.f);
const count = ball.f.length / 3;
const shape = (m) => ({ v: Float64Array.from(m.v), f: Uint32Array.from(m.f) });

test('a big STL read in pieces is the same as one read whole', async () => {
  const whole = await read('a.stl', bytes);
  const { v, f } = shareCorners(whole.v, whole.f);
  for (const from of [bytes, new Blob([bytes])]) {
    const heard = [];
    const got = await hugeSTL(from, (x) => heard.push(x), 100, 777);
    assert.deepEqual(shape(got), shape({ v, f }));
    assert.equal(heard.at(-1), 1);
    assert.ok(heard.length > 3);
  }
});

test('a surface whose triangles share no corners still fits', async () => {
  const f = ball.f.slice(0, 9000);
  const v = Float64Array.from({ length: 27000 }, (_, i) => ball.v[3 * f[Math.floor(i / 9) * 3 + (Math.floor(i / 3) % 3)] + (i % 3)] + 200 * Math.floor(i / 9));
  const got = await hugeSTL(writeSTL(v, Uint32Array.from({ length: 9000 }, (_, i) => i)), undefined, 100, 1000);
  assert.equal(got.v.length, 27000);
  assert.equal(got.f.length, 9000);
});

test('impossible triangles are left out and counted, and -0 is 0', async () => {
  const bad = bytes.slice();
  const view = new DataView(bad.buffer, bad.byteOffset, bad.length);
  view.setFloat32(84 + 50 * 7 + 12, NaN, true);
  view.setFloat32(84 + 50 * 900 + 20, Infinity, true);
  const got = await hugeSTL(bad, undefined, 100, 500);
  assert.equal(got.f.length / 3, count - 2);
  assert.match(got.notes[0], /Skipped 2 triangles/);
  const flat = writeSTL(Float64Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0, -0, 0, 0, 0, 1, 0, -1, 0, 0), Uint32Array.of(0, 1, 2, 3, 4, 5));
  assert.equal((await hugeSTL(flat, undefined, 1)).v.length / 3, 4);
});

test('small, cut short and written-out files are left to the usual reader', async () => {
  assert.equal(await hugeSTL(bytes), null);
  assert.equal(await hugeSTL(bytes.subarray(0, bytes.length - 60), undefined, 100), null);
  const words = new TextEncoder().encode(`solid scan\n${'facet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\n'.repeat(200)}endsolid`);
  assert.equal(await hugeSTL(words, undefined, 10), null);
});

for (const slice of [1e9, 20000]) test(`reducing ${slice > 1e6 ? 'in one go' : 'in slices'} keeps the shape, keeps its holes open, and says what it did`, async () => {
  const top = Math.max(...ball.v.filter((_, i) => i % 3 === 2));
  const f = ball.f.filter((_, h) => { const t = h - (h % 3); return ball.v[3 * ball.f[t] + 2] < top - 3; });
  const got = await lighter({ v: ball.v, f, soup: false, notes: ['first'], paint: null, kind: 'stl', name: 'a' }, simplify, undefined, 8000, 6000, slice);
  assert.ok(got.f.length / 3 <= 6000);
  const m = measure(got.v, got.f);
  assert.equal(m.holes.length, 1);
  assert.equal(m.shells, 1);
  assert.equal(m.crowdedEdges, 0);
  assert.equal(got.name, 'a');
  assert.deepEqual(got.notes, ['first']);
  assert.match(got.lightened, /had [\d,]+ triangles.*reduced it to/);
  const r = await clean({ ...got, unit: 'mm' }, { holes: Infinity }); // and the repair passes it on
  assert.ok(r.ready);
  assert.ok(r.left.includes(got.lightened));
  const e = Float64Array.from(apart(scatter(got.v, got.f, 5000, 3), ball.v, ball.f)).sort();
  assert.ok(e[4950] < 0.15, // flat triangles this big can't follow a ball any closer
    `${e[4950]} mm off`);
  bounds(got.v, got.f).size.forEach((x, k) => assert.ok(Math.abs(x - bounds(ball.v, f).size[k]) < 0.15));
});

test('a scan under the limit is not touched', async () => {
  const file = { v: ball.v, f: ball.f, soup: false, notes: [], paint: null };
  assert.equal(await lighter(file, simplify), file);
});

test('colors stay where they were', async () => {
  const rgb = new Float64Array(3 * ball.f.length);
  for (let h = 0; h < ball.f.length; h++) rgb.set(ball.v[3 * ball.f[h]] > 0 ? [255, 0, 0] : [0, 0, 255], 3 * h);
  const got = await lighter({ v: ball.v, f: ball.f, soup: false, notes: [], paint: { rgb, uv: null, image: null, images: [] } }, simplify, undefined, 2000, 1500);
  assert.equal(got.paint.rgb.length, 3 * got.f.length);
  for (let h = 0; h < got.f.length; h++) assert.equal(got.paint.rgb[3 * h], got.v[3 * got.f[h]] > 0 ? 255 : 0);
});

test('if it can’t be reduced, it says so', async () => {
  const file = { v: ball.v, f: ball.f, soup: false, notes: [], paint: null };
  for (const stuck of [async (v, f) => f, async () => { throw new Error('out of memory'); }]) await assert.rejects(lighter(file, stuck, undefined, 2000, 1500), (e) => e instanceof ReadError && /Reduce it to 2,000 or fewer/.test(e.message));
});

test('a project remembers that its scan was reduced', async () => {
  const scan = { name: 'a.stl', bytes, beside: [], full: { had: 21454848, by: 0.004 } };
  const one = async (full) => (await unpack(await pack({ name: 'a', scans: [{ ...scan, full }], choices: {} }))).scans[0].full;
  assert.deepEqual(await one(scan.full), scan.full);
  assert.equal(await one(undefined), undefined);
  assert.equal(await one({ had: '<b>', by: 1 }), undefined);
});
