// Sealed spaces inside a model, and whether it fits on a printer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULTS, clean } from '../engine/clean.js';
import { countCrossings } from '../engine/cross.js';
import { pockets } from '../engine/pockets.js';
import { PROCESSES, fits } from '../engine/printer.js';
import { box } from './score/shapes.mjs';

const near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a} is not within ${by} of ${b}`);
const file = (m) => ({ ...m, unit: 'mm', soup: false, notes: [], kind: 'obj', name: 'test' });
const loops = (f) => 1 - (new Set(f).size - f.length / 6) / 2; // how many handles one closed piece has
/** A block, moved and maybe turned inside out. */
const block = (size, to = [0, 0, 0], n = 6, out = true) => {
  const { v, f } = box(size, n);
  const g = f.slice();
  if (!out) for (let t = 0; t < g.length; t += 3) [g[t + 1], g[t + 2]] = [g[t + 2], g[t + 1]];
  return { v: v.map((x, i) => x + to[i % 3]), f: g };
};
const all = (...list) => {
  const [v, f] = [[], []];
  for (const m of list) { const at = v.length / 3; for (const x of m.v) v.push(x); for (const a of m.f) f.push(a + at); }
  return { v: Float64Array.from(v), f: Uint32Array.from(f) };
};
const middle = (size, low = [0, 0, 0]) => size.map((s, k) => low[k] + s / 2);
const crate = (extra = []) => all(block([60, 50, 40], [0, 0, 0], 20), block([20, 20, 20], [10, 15, 5], 8, false), ...extra);

test('finds sealed spaces, with how much they hold and where they are', () => {
  const m = crate([block([10, 10, 10], [42, 20, 15], 5, false)]);
  const { list } = pockets(m.v, m.f);
  assert.equal(list.length, 2);
  near(list[0].volume, 8000, 1e-6);
  near(list[1].volume, 1000, 1e-6);
  middle([20, 20, 20], [10, 15, 5]).forEach((x, k) => near(list[0].at[k], x, 1e-9));
});

test('a piece floating in a space takes room, and goes when the space is filled in', async () => {
  const m = crate([block([6, 6, 6], [17, 22, 12], 3)]);
  near(pockets(m.v, m.f).list[0].volume, 8000 - 216, 1e-6);
  const r = await clean(file(m), { specks: 0, pockets: 'fill' });
  assert.equal(r.ready, true);
  assert.equal(r.after.shells, 1);
  near(r.after.volume, 120000, 1);
});

test('separate pieces, and spaces in an open model, are not sealed spaces', () => {
  const two = all(block([10, 10, 10]), block([10, 10, 10], [20, 0, 0]));
  assert.equal(pockets(two.v, two.f).list.length, 0);
  const m = crate();
  assert.equal(pockets(m.v, m.f.slice(3)).list.length, 0);
});

test('says there is one, and leaves it alone until asked', async () => {
  const r = await clean(file(crate()));
  assert.equal(r.ready, true);
  assert.equal(r.pockets.length, 1);
  assert.ok(r.left.some((x) => x.includes('sealed space inside') && x.includes('8.0 mL') && x.includes('drain')));
  const p = await clean(file(crate()), { process: 'filament' });
  assert.ok(p.left.some((x) => x.includes('fine for filament')));
});

test('a space with few triangles is not a speck, but a bubble is', async () => {
  const outside = block([60, 50, 40], [0, 0, 0], 40);
  const kept = await clean(file(all(outside, block([20, 20, 20], [10, 15, 5], 1, false))));
  assert.equal(kept.pockets.length, 1);
  const gone = await clean(file(all(outside, block([2, 2, 2], [10, 15, 5], 1, false))));
  assert.equal(gone.after.shells, 1);
});

test('fills one in, or drains it through a wall of any thickness', async () => {
  const filled = await clean(file(crate()), { pockets: 'fill' });
  assert.equal(filled.ready, true);
  near(filled.after.volume, 120000, 1);
  assert.equal(filled.pockets.length, 0);
  const m = crate();
  for (const drains of [1, 2]) {
    const r = await clean(file(m), { pockets: 'drain', drains, drainWide: 4 });
    assert.equal(r.ready, true);
    assert.equal(r.after.shells, 1);
    assert.equal(r.after.cavities, 0);
    assert.equal(r.pockets.length, 0);
    assert.equal(r.sealed, 1);
    assert.equal(countCrossings(r.mesh.v, r.mesh.f).count, 0);
    assert.equal(loops(r.mesh.f), drains - 1); // each hole after the first makes a handle
    const drilled = 112000 - r.after.volume;
    assert.ok(drilled > drains * 5 * 11 && drilled < drains * 16 * 13, `${drilled} mm³ drilled`);
  }
});

test('keeps a space sealed when no hole that wide fits, and says so', async () => {
  const r = await clean(file(all(block([30, 30, 30], [0, 0, 0], 12), block([3, 3, 3], [13, 13, 13], 4, false))), { pockets: 'drain', drainWide: 6 });
  assert.equal(r.ready, true);
  assert.equal(r.pockets.length, 1);
  assert.ok(r.left.some((x) => x.includes('No 6 mm drain hole fits')));
});

test('knows how a model goes on a printer', () => {
  assert.equal(fits([100, 50, 80], [180, 180, 180]).how, 'straight');
  assert.equal(fits([180, 180, 180], [180, 180, 180]).how, 'straight');
  assert.equal(fits([50, 200, 10], [220, 100, 100]).how, 'straight'); // a quarter turn
  assert.equal(fits([230, 10, 10], [180, 180, 180]).how, 'turned');
  assert.equal(fits([250, 10, 10], [180, 180, 180]).how, ''); // corner to corner is 254.6, but it has a width
  assert.equal(fits([100, 100, 200], [220, 120, 100]).how, 'tipped');
  const big = fits([300, 100, 100], [180, 180, 180]);
  assert.deepEqual([big.how, big.by], ['', 0.6]);
  for (const s of [[333, 71, 90], [90, 310, 500], [181, 181, 20]]) { const r = fits(s, [180, 170, 160]); assert.equal(r.how, ''); assert.ok(fits(s.map((x) => x * r.by), [180, 170, 160]).how); }
});

test('the repair says when it doesn’t fit, and what size would', async () => {
  const m = block([200, 100, 50]);
  const said = async (plate) => (await clean(file(m), { plate })).left.join(' ');
  assert.equal(await said([256, 256, 256]), '');
  assert.match(await said([100, 100, 100]), /too big for your printer.*At 50% of its size/);
  assert.match(await said([110, 60, 210]), /lying on another side/);
  assert.equal(await said([0, 0, 0]), '');
});

test('each way of printing has every number the page fills in', () => {
  for (const p of Object.values(PROCESSES)) { assert.deepEqual(Object.keys(p).sort(), ['drains', 'drainwide', 'thickto', 'thin', 'wall']); assert.ok(p.thickto >= p.thin && p.wall >= p.thickto); }
  assert.equal(DEFAULTS.pockets, '');
});
