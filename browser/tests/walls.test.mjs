// Hollowing, drain holes and thicker walls, on shapes with a known answer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clean } from '../engine/clean.js';
import { countCrossings } from '../engine/cross.js';
import { distances } from '../engine/field.js';
import { hollow } from '../engine/hollow.js';
import { bounds, measure } from '../engine/mesh.js';
import { bands, thickness } from '../engine/thick.js';
import { thicken } from '../engine/thicken.js';
import { box } from './score/shapes.mjs';

const R = 25;
function ball() {
  const { v, f } = box([2, 2, 2], 40);
  const mid = bounds(v, f).lo.map((x) => x + 1);
  for (let i = 0; i < v.length; i += 3) { const d = mid.map((m, k) => v[i + k] - m); const l = Math.hypot(...d); for (let k = 0; k < 3; k++) v[i + k] = (d[k] * R) / l; }
  return { v, f };
}
const file = (m) => ({ ...m, unit: 'mm', soup: false, notes: [], kind: 'obj', name: 'test' });
const volume = (r) => (4 / 3) * Math.PI * r ** 3;
const sound = (v, f) => { const m = measure(v, f); assert.equal(m.closed, true); assert.equal(m.crowdedEdges + m.pinchedVertices, 0); assert.equal(countCrossings(v, f).count, 0); return m; };
const loops = (f) => 1 - (new Set(f).size - f.length / 6) / 2; // how many handles one closed piece has

test('distances to a ball are right, inside and out', () => {
  const { v, f } = ball();
  const g = distances(v, f, 1);
  for (let i = 0; i < g.d.length; i += 97) {
    const at = [i % g.dim[0], Math.floor(i / g.dim[0]) % g.dim[1], Math.floor(i / (g.dim[0] * g.dim[1]))].map((x, k) => g.from[k] + x * g.cell);
    const want = Math.hypot(...at) - R;
    const over = Math.abs(g.d[i]) - Math.abs(want); // a ball of flat triangles is itself up to 0.03 mm off
    assert.ok(Math.sign(g.d[i]) === Math.sign(want) || Math.abs(want) < 0.03);
    assert.ok(over > -0.03 && over < (Math.abs(want) < 1 ? 0.03 : 0.28), `${at}: ${g.d[i]}, not ${want}`);
  }
});

test('a ball is hollowed to an even wall, with as many drain holes as asked', () => {
  const { v, f } = ball();
  for (const holes of [0, 1, 2]) {
    const h = hollow(v, f, { wall: 2, holes, wide: 4 });
    assert.equal(h.holes, holes);
    assert.equal(h.rooms, 1);
    const m = sound(h.v, h.f);
    const drained = holes * Math.PI * 2 ** 2 * 2; // what the holes themselves take out
    const [least, most] = [2, 2.1].map((w) => volume(R) - volume(R - w)); // never thinner than asked, and hardly thicker
    assert.ok(m.volume > 0.995 * least - drained && m.volume < most, `${m.volume}, not ${least} to ${most}`);
    assert.equal(m.shells, holes ? 1 : 2);
    if (holes) assert.equal(loops(h.f), holes - 1); // one way in joins the two skins, and each one more is a tunnel
  }
});

test('hollowing goes through the whole repair, or says why not', async () => {
  const m = ball();
  const r = await clean(file(m), { hollow: 3, drains: 2, bed: true });
  assert.equal(r.ready, true, JSON.stringify(r.checks));
  assert.match(r.steps.find((s) => s.title === 'Hollow').text, /at least 3 mm thick.*2 drain holes/);
  const small = await clean(file(m), { hollow: 24 });
  assert.equal(small.ready, true);
  assert.ok(small.left.some((t) => /isn’t thick enough/.test(t)));
  const gap = await clean(file({ v: m.v, f: m.f.slice(0, -300) }), { hollow: 3, holes: 0 });
  assert.ok(gap.left.some((t) => /until every hole is closed/.test(t)));
});

test('thin walls are thickened, and thick parts don’t move', async () => {
  const sheet = box([40, 40, 0.6], 30);
  const r = thicken(sheet.v, sheet.f, 1.2);
  sound(r.v, r.f);
  assert.ok(bands(r.f, r.v.length / 3, thickness(r.v, r.f, 3), 1.2).thin < 0.01);
  const size = bounds(r.v, r.f).size[2];
  assert.ok(size > 1.19 && size < 1.4, `${size} mm`);
  const solid = ball();
  assert.deepEqual(thicken(solid.v, solid.f, 1.2).v, solid.v);
  const whole = await clean(file(sheet), { thicken: 1.2 });
  assert.equal(whole.ready, true, JSON.stringify(whole.checks));
  assert.match(whole.steps.find((s) => s.title === 'Thin walls').text, /was thinner than 1.2 mm/);
});
