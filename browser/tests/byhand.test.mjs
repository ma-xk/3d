// Lining up a scan from matching points that someone clicked.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { STAY, back, carry, follow, meet, misses } from '../engine/align.js';
import { beside, byHand, combine } from '../engine/combine.js';
import { finder } from '../engine/hollow.js';
import { scatter } from './real/apart.js';
import { bell, dice, known } from './score/shapes.mjs';
import { scanIt } from './score/together.mjs';

const file = (m, name) => ({ ...m, paint: null, unit: 'mm', soup: false, notes: [], kind: 'obj', name });
const far = (v, a, b) => { const [p, q] = [carry(v, a), carry(v, b)]; let s = 0; for (let i = 0; i < p.length; i++) s += (p[i] - q[i]) ** 2; return Math.sqrt((3 * s) / p.length); };
const turned = { R: [0.36, 0.48, -0.8, -0.8, 0.6, 0, 0.48, 0.64, 0.6], t: [30, -20, 7] };

// Two views of a rat from different sides, which share a fifth of their surface and don't fit by themselves.
const { scans, put } = scanIt(await known('rat'), 'few', 1);
const files = [file(scans[1], 'front'), file(scans[2], 'side')];
const right = follow(put[1], back(put[2]));
/** The same few spots on both, each up to a few mm off. */
function clicks(count, by, seed = 3) {
  const random = dice(seed);
  const find = files.map((m) => finder(m.v, m.f));
  const p = scatter(files[1].v, files[1].f, 2000);
  const q = carry(p, right);
  const both = [];
  for (let i = 0; i < p.length; i += 3) { const x = find[0](q[i], q[i + 1], q[i + 2], 0.5); if (x) both.push([[x.x, x.y, x.z], [p[i], p[i + 1], p[i + 2]]]); }
  const got = [both[0]];
  while (got.length < count) got.push(both.reduce((x, y) => { const off = (z) => Math.min(...got.map((c) => Math.hypot(...c[0].map((e, k) => e - z[0][k])))); return off(x) > off(y) ? x : y; }));
  return got.map((pair) => pair.map((p, k) => { const x = find[k](...p.map((e) => e + by * bell(random))); return [x.x, x.y, x.z]; }));
}
const alone = { unit: null, moves: [STAY, null], sure: [true, false], hand: ['', ''], typical: 0, off: 0 };

test('matching points give back the move exactly, and never a mirror image', () => {
  const p = [[0, 0, 0], [40, 0, 0], [0, 30, 0], [5, 5, 20]];
  for (const some of [p, p.slice(0, 3)]) {
    const pairs = some.map((x) => [Array.from(carry(Float64Array.from(x), turned)), x]);
    const m = meet(pairs);
    assert.ok(Math.max(...misses(pairs, m)) < 1e-9);
    m.R.forEach((x, i) => assert.ok(Math.abs(x - turned.R[i]) < 1e-9));
  }
  const mirror = meet(p.map((x) => [[-x[0], x[1], x[2]], x]));
  const [a, b, c, d, e, f, g, h, i] = mirror.R;
  assert.ok(a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g) > 0.999);
});

test('points in a line, or all in one place, are not enough', () => {
  assert.equal(meet([[[0, 0, 0], [0, 0, 0]], [[10, 0, 0], [10, 0, 0]], [[20, 0.1, 0], [20, 0.1, 0]]]), null);
  assert.equal(meet(Array(3).fill([[1, 1, 1], [2, 2, 2]])), null);
  assert.throws(() => byHand(files, alone, 1, [[[0, 0, 0], [0, 0, 0]], [[10, 0, 0], [10, 0, 0]], [[20, 0, 0], [20, 0, 0]]]), /nearly in a line/);
});

test('rough clicks are enough, and the surfaces do the rest', () => {
  const r = combine(files);
  assert.deepEqual(r.placed.map((p) => p.used), [true, false]);
  assert.match(r.trouble, /couldn’t find where these two scans fit/);
  for (const count of [3, 5]) {
    const pairs = clicks(count, 1);
    assert.ok(far(files[1].v, meet(pairs), right) > 0.5, 'the clicks alone are off');
    const r = byHand(files, alone, 1, pairs);
    assert.ok(far(files[1].v, r.laid.moves[1], right) < 0.3, `${far(files[1].v, r.laid.moves[1], right)} mm off`);
    assert.deepEqual(r.placed.map((p) => [p.used, p.sure, p.hand]), [[true, true, ''], [true, true, 'fitted']]);
    assert.ok(r.notes.some((x) => x.includes('Lined up side')));
  }
});

test('one bad point is named, and nothing is moved', () => {
  const pairs = clicks(5, 0.3);
  pairs[3] = [pairs[3][0], pairs[0][1]];
  assert.throws(() => byHand(files, alone, 1, pairs), /don’t match up\. Point 4 looks furthest off/);
});

test('scans that hardly overlap go where the points say', () => {
  const m = scans[1];
  const half = (way) => { const f = []; for (let t = 0; t < m.f.length; t += 3) if (Math.sign(m.v[3 * m.f[t] + 2]) === way) f.push(m.f[t], m.f[t + 1], m.f[t + 2]); return { v: m.v, f: Uint32Array.from(f) }; };
  const mid = [...m.f].map((i) => m.v[3 * i + 2]).sort((a, b) => a - b)[m.f.length >> 1];
  for (let i = 2; i < m.v.length; i += 3) m.v[i] -= mid;
  const [top, low] = [half(1), half(-1)];
  const at = [0, 1, 2, 3].map((k) => { const i = top.f[Math.floor((k * (top.f.length - 1)) / 3)]; return [m.v[3 * i], m.v[3 * i + 1], m.v[3 * i + 2]]; });
  const r = byHand([file(top, 'top'), file(low, 'low')], alone, 1, at.map((p) => [p, p]));
  assert.ok(far(low.v, r.laid.moves[1], STAY) < 0.3);
  for (let i = 2; i < m.v.length; i += 3) m.v[i] += mid;
});

test('what was placed by hand stays there when another scan is added or left out', () => {
  const r = byHand(files, alone, 1, clicks(5, 0.5));
  const three = [...files, file(scans[3], 'back')];
  const more = combine(three, () => {}, r.laid);
  assert.deepEqual(more.laid.moves.slice(0, 2), r.laid.moves);
  assert.equal(more.placed[1].hand, 'fitted');
  const again = combine(files, () => {}, { ...r.laid, whole: true });
  assert.deepEqual(again.f, r.f);
  assert.deepEqual(again.v, r.v);
});

test('the pictures to click on hold that scan, and the others where they are', () => {
  const r = byHand(files, alone, 1, clicks(5, 0.5));
  const [one, rest] = beside(files, r.laid, 1);
  assert.equal(one.f.length, files[1].f.length);
  assert.equal(rest.f.length, files[0].f.length);
  assert.notDeepEqual([...one.rgb.slice(0, 3)], [...rest.rgb.slice(0, 3)]);
});
