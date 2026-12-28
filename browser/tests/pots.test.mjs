// Pieces of pottery: smooth and curved, so they can be slid around and still seem to
// fit, and the flattest part of one looks a little like a table.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { align, carry } from '../engine/align.js';
import { inspect, prepare } from '../engine/clean.js';
import { findFloor } from '../engine/cut.js';
import { dice } from './score/shapes.mjs';

const throws = [{ R: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] }, { R: [0, -1, 0, 0.6, 0, -0.8, 0.8, 0, 0.6], t: [40, -90, 15] }];
/** Part of the outside of a pot, `from` to `to` round it in radians. `worn` is how
 * deep the fine marks all over it are, in mm. */
function sherd(from, to, worn, step = 0.9) {
  const random = dice(11);
  const waves = Array.from({ length: 60 }, () => { const a = 2 * Math.PI * random(); const k = 0.25 + 0.9 * random(); return [k * Math.cos(a), k * Math.sin(a), 2 * Math.PI * random()]; });
  const wide = Math.round(((to - from) * 60) / step);
  const tall = Math.round(70 / step);
  const v = [];
  const f = [];
  for (let y = 0; y <= tall; y++) for (let x = 0; x <= wide; x++) {
    const turn = from + ((to - from) * x) / wide;
    const up = (70 * y) / tall;
    const r = 60 + 6 * Math.sin(up / 28) + (worn ? (worn * waves.reduce((s, [a, b, c]) => s + Math.sin(a * 60 * turn + b * up + c), 0)) / 8 : 0);
    v.push(r * Math.cos(turn), r * Math.sin(turn), up);
  }
  for (let y = 0; y < tall; y++) for (let x = 0; x < wide; x++) { const a = y * (wide + 1) + x; f.push(a, a + 1, a + wide + 2, a, a + wide + 2, a + wide + 1); }
  return { v: Float64Array.from(v), f: Uint32Array.from(f) };
}
const thrown = (worn) => [sherd(0, 1.5, worn), sherd(0.6, 2.1, worn, 0.83)].map((m, i) => ({ v: carry(m.v, throws[i]), f: m.f }));

test('the flattest part of a piece of a pot isn’t taken for a table', () => {
  for (const [from, to] of [[0, 0.8], [0, 1.5], [0, 2.4]]) {
    const m = prepare({ ...sherd(from, to, 0), unit: 'mm', notes: [], soup: false }, 'mm');
    assert.ok(!findFloor(m.v, m.f, inspect(m).rims)?.sure, `${from} to ${to}`);
  }
});

test('two pieces of a worn pot go together by the marks on them', () => {
  const pieces = thrown(0.25);
  const a = align(pieces);
  assert.deepEqual(a.sure.map(Boolean), [true, true]);
  // Both, put back the way they were thrown, should land on the same pot.
  const [one, two] = pieces.map((p, i) => carry(p.v, a.moves[i]));
  const home = [0, 1].map((i) => carry(sherd(0.6, 1.5, 0.25).v, throws[i]));
  const [x, y] = home.map((h, i) => carry(h, a.moves[i]));
  let far = 0;
  for (let i = 0; i < x.length; i += 3) far = Math.max(far, Math.hypot(x[i] - y[i], x[i + 1] - y[i + 1], x[i + 2] - y[i + 2]));
  assert.ok(one.length && two.length && far < 0.1, `${far} mm out`);
});

test('two pieces of a perfectly smooth pot could go anywhere, so it says it isn’t sure', () => {
  const a = align(thrown(0));
  assert.ok(!a.sure.every(Boolean) || a.moves.some((m) => !m));
});
