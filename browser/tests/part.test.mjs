// How far the model is from the scan, and changes to just one part of it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clean } from '../engine/clean.js';
import { compare } from '../engine/compare.js';
import { turnUp } from '../engine/cut.js';
import { measure } from '../engine/mesh.js';
import { removeSpots, smoothSpots, spotPoints } from '../engine/pick.js';
import { box } from './score/shapes.mjs';

const file = (m) => ({ ...m, unit: 'mm', soup: false, notes: [], kind: 'obj', name: 'test' });
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what || ''} ${a}, not ${b}`);
/** The triangles inside a box, as the corners a selection is kept as. */
const spots = ({ v, f }, inside) => { const out = []; for (let t = 0; t < f.length; t += 3) { const m = [0, 1, 2].map((k) => (v[3 * f[t] + k] + v[3 * f[t + 1] + k] + v[3 * f[t + 2] + k]) / 3); if (inside(m)) for (let k = 0; k < 3; k++) out.push(v[3 * f[t + k]], v[3 * f[t + k] + 1], v[3 * f[t + k] + 2]); } return Float32Array.from(out); };
const top = (m) => Math.max(...Array.from({ length: m.v.length / 3 }, (_, i) => m.v[3 * i + 2]));
const mid = (m) => { const lo = [0, 1].map((k) => Math.min(...Array.from({ length: m.v.length / 3 }, (_, i) => m.v[3 * i + k]))); return lo.map((x) => x + 20); };

/** A block 40 mm across with a rough patch in the middle of its top. */
function rough() {
  const m = box([40, 40, 20], 20);
  const [x0, y0] = mid(m);
  const z = top(m);
  let s = 7;
  const chance = () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5; };
  const flat = Float64Array.from(m.v);
  for (let i = 0; i < m.v.length; i += 3) if (m.v[i + 2] === z && Math.hypot(m.v[i] - x0, m.v[i + 1] - y0) < 9) m.v[i + 2] += 1.2 * chance();
  return { m, flat, z, x0, y0 };
}

test('the distance from the scan is right, outside, inside and where there is no scan', () => {
  const m = box([40, 40, 20], 20);
  const same = compare(m.v, m.f, m);
  assert.equal(same.top, 0);
  assert.equal(same.still, 1);
  near(same.seen, 1, 1e-9);
  const z = top(m);
  const moved = Float64Array.from(m.v);
  const [x0, y0] = mid(m);
  for (let i = 0; i < moved.length; i += 3) if (m.v[i + 2] === z && Math.abs(m.v[i] - x0) < 10 && Math.abs(m.v[i + 1] - y0) < 10) moved[i + 2] += m.v[i] < x0 ? 0.5 : -0.5;
  const off = compare(moved, m.f, m).off;
  for (let i = 0; i < off.length; i++) near(off[i], moved[3 * i + 2] - m.v[3 * i + 2], 1e-5, 'moved by');
  // Without the top, the scan says nothing about the middle of it.
  const open = m.f.filter((_, h) => { const t = h - (h % 3); return ![0, 1, 2].every((k) => m.v[3 * m.f[t + k] + 2] === z); });
  const gap = compare(m.v, m.f, { v: m.v, f: open });
  for (let i = 0; i < gap.off.length; i++) if (m.v[3 * i + 2] === z && Math.abs(m.v[3 * i] - x0) < 15 && Math.abs(m.v[3 * i + 1] - y0) < 15) assert.ok(Number.isNaN(gap.off[i]) || gap.off[i] === 0);
  assert.ok(gap.seen < 1);
  // Nor about a back that was made up for a scan of only the front.
  const front = m.f.filter((_, h) => { const t = h - (h % 3); return [0, 1, 2].every((k) => m.v[3 * m.f[t + k] + 2] === z); });
  const back = compare(m.v, m.f, { v: m.v, f: front });
  for (let i = 0; i < back.off.length; i++) if (m.v[3 * i + 2] < z) assert.ok(Number.isNaN(back.off[i]));
});

test('smoothing a part takes its bumps out and leaves the rest alone', () => {
  const { m, flat, z, x0, y0 } = rough();
  const part = spots(m, (p) => p[2] > z - 1 && Math.hypot(p[0] - x0, p[1] - y0) < 13);
  const yes = spotPoints(m.v, m.f, part, 40);
  const out = smoothSpots(m.v, m.f, yes, 40);
  let [was, now] = [0, 0];
  for (let i = 0; i < out.length; i++) {
    if (!yes[(i / 3) | 0]) assert.equal(out[i], m.v[i]);
    was += (m.v[i] - flat[i]) ** 2; now += (out[i] - flat[i]) ** 2;
  }
  assert.ok(Math.sqrt(now / was) < 0.3, `still ${Math.sqrt(now / was).toFixed(2)} of the bumps`);
});

test('deleting a part leaves a hole that the repair closes, in any position and size', async () => {
  const { m, z, x0, y0 } = rough();
  const part = spots(m, (p) => p[2] > z - 1 && Math.hypot(p[0] - x0, p[1] - y0) < 11);
  const left = removeSpots(m.v, m.f, part, 40);
  assert.equal(m.f.length - left.length, part.length / 3);
  for (const o of [{}, { up: [1, 0.4, 0.2], scale: 2.5 }, { bed: true }]) {
    const r = await clean(file(m), { ...o, edits: [{ kind: 'delete', spots: part }] });
    assert.equal(r.ready, true, JSON.stringify(r.checks));
    assert.equal(r.holes.length, 1);
    const flatter = measure(r.mesh.v, r.mesh.f).volume / (o.scale || 1) ** 3;
    near(flatter, 40 * 40 * 20, 60, 'volume');
    assert.match(r.steps.find((s) => s.title === 'Deleted').text, new RegExp(`${part.length / 9} triangles`));
  }
  await assert.rejects(clean(file(m), { edits: [{ kind: 'delete', spots: spots(m, () => true) }] }), /deletes the whole scan/);
});

test('smoothing a part goes through the whole repair, and is still on the same place when turned', async () => {
  const { m, z, x0, y0 } = rough();
  const part = spots(m, (p) => p[2] > z - 1 && Math.hypot(p[0] - x0, p[1] - y0) < 13);
  for (const o of [{}, { up: [1, 0.4, 0.2], scale: 2.5, bed: true }]) {
    const r = await clean(file(m), { ...o, edits: [{ kind: 'smooth', spots: part }] });
    assert.equal(r.ready, true, JSON.stringify(r.checks));
    assert.match(r.steps.find((s) => s.title === 'Smoothed parts').text, /Evened out/);
    const d = compare(r.mesh.v, r.mesh.f, { v: r.scan.v.map((x, i) => (i % 3 === 2 ? x - r.lowered : x)), f: r.scan.f });
    assert.ok(d.top > 0.2 && d.top < 1 * (o.scale || 1), `moved ${d.top}`);
    assert.ok(d.still > 0.5 || o.scale); // turning rounds the numbers a little
  }
});

test('turning a model back puts it where it was', () => {
  const m = box([4, 5, 6], 1);
  for (const up of [[1, 0.4, 0.2], [0, 0, -1], [0, 0, 1]]) turnUp(turnUp(m.v, up), up, true).forEach((x, i) => near(x, m.v[i], 1e-9));
});
