// Several scans of one object, fitted together and blended into one.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { back, carry, follow } from '../engine/align.js';
import { clean } from '../engine/clean.js';
import { combine } from '../engine/combine.js';
import { join } from '../engine/join.js';
import { bounds, measure, normal } from '../engine/mesh.js';
import { bell, box, dice } from './score/shapes.mjs';
import { scanIt } from './score/together.mjs';

const file = (m, name, paint = null) => ({ ...m, paint, unit: 'mm', soup: false, notes: [], kind: 'obj', name });
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what || ''} ${a}, not ${b}`);
const one = (rgb, m) => ({ rgb: Uint8Array.from({ length: 3 * m.f.length }, (_, i) => rgb[i % 3]), uv: null, image: null, images: [] });
/** A lump with bumps all over, about 100 mm long, that fits onto itself in only one way. */
function lump(seed, size = [50, 36, 30]) {
  const random = dice(seed);
  const bumps = Array.from({ length: 14 }, () => { const d = [bell(random), bell(random), bell(random)]; const l = Math.hypot(...d); return { d: d.map((x) => x / l), high: 0.35 * random() - 0.08, wide: 6 + 30 * random() }; });
  const m = box([2, 2, 2], 60);
  const { lo } = bounds(m.v, m.f);
  for (let i = 0; i < m.v.length; i += 3) {
    const p = [0, 1, 2].map((k) => m.v[i + k] - lo[k] - 1);
    const l = Math.hypot(...p);
    let far = 1;
    for (const { d, high, wide } of bumps) far += high * Math.exp(wide * ((p[0] * d[0] + p[1] * d[1] + p[2] * d[2]) / l - 1));
    size.forEach((x, k) => { m.v[i + k] = (x * far * p[k]) / l; });
  }
  return m;
}
const whole = lump(5);
const { scans } = scanIt(whole, 'flipped', 1);

test('a move and the one back cancel out', () => {
  const m = { R: [0, -1, 0, 1, 0, 0, 0, 0, 1], t: [3, 4, 5] };
  const p = carry(Float64Array.from([1, 2, 3]), follow(back(m), m));
  [1, 2, 3].forEach((x, k) => near(p[k], x, 1e-12));
});

test('two scans of one thing, lying differently, become one closed model with both their colors', async () => {
  const [a, b] = scans;
  const r = combine([file(a, 'up', one([200, 40, 40], a)), file(b, 'down', one([40, 40, 200], b))]);
  assert.deepEqual(r.placed.map((p) => [p.name, p.used, p.sure]), [['up', true, true], ['down', true, true]]);
  assert.equal(r.stack.f.length, a.f.length + b.f.length);
  assert.equal(r.paint.rgb.length, 3 * r.f.length);
  let [red, blue] = [0, 0];
  for (let i = 0; i < r.paint.rgb.length; i += 3) if (r.paint.rgb[i] > 190) red++; else if (r.paint.rgb[i + 2] > 190) blue++;
  assert.ok(red && blue, 'each scan gives its color where only it saw');
  const c = await clean({ ...r, name: 'x' }, { holes: Infinity });
  assert.ok(c.ready);
  near(measure(c.mesh.v, c.mesh.f).volume / measure(whole.v, whole.f).volume, 1, 0.02, 'volume');
});

test('the first scan stays the way it was', () => {
  const r = combine(scans.map((s, i) => file(s, `${i}`)));
  const n = scans[0].v.length;
  let far = 0;
  for (let i = 0; i < n; i++) far = Math.max(far, Math.abs(r.stack.v[i] - scans[0].v[i]));
  near(far, 0, 1e-3);
});

test('scans of different things are refused, and a stranger is left out of a pair that fits', () => {
  const other = scanIt(lump(77, [50, 22, 15]), 'flipped', 2).scans[0];
  const two = combine([file(scans[0], 'a'), file(other, 'b')]);
  assert.match(two.trouble, /couldn’t find where these two scans fit/);
  assert.deepEqual(two.placed.map((p) => p.used), [true, false]);
  assert.equal(two.f, scans[0].f, 'the first one stays as it was');
  const r = combine([file(scans[0], 'a'), file(other, 'stranger'), file(scans[1], 'b')]);
  assert.deepEqual(r.placed.map((p) => p.used), [true, false, true]);
});

test('scans that nothing covers leave a hole, and are not made up', () => {
  const m = box([40, 40, 20], 40);
  const { lo, size } = bounds(m.v, m.f);
  const open = { v: m.v, f: m.f.filter((_, h) => { const t = 3 * Math.floor(h / 3); return ![0, 1, 2].every((k) => m.v[3 * m.f[t + k] + 2] < lo[2] + 1e-6); }) };
  const r = join([open, open]);
  let low = 0; // how much of the open side was covered
  for (let t = 0; t < r.f.length; t += 3) { const c = [0, 1, 2].map((k) => (r.v[3 * r.f[t] + k] + r.v[3 * r.f[t + 1] + k] + r.v[3 * r.f[t + 2] + k]) / 3); if (c[2] < lo[2] + 0.3 && Math.abs(c[0] - lo[0] - size[0] / 2) < 15 && Math.abs(c[1] - lo[1] - size[1] / 2) < 15) low++; }
  assert.equal(low, 0);
  near(bounds(r.v, r.f).size[0], 40, 0.2, 'width');
});

test('a table under each scan is taken off before they are matched', () => {
  const b = bounds(whole.v, whole.f);
  const stood = [0, 1].map((up) => {
    const z = up ? b.lo[2] + b.size[2] : b.lo[2];
    const v = [...whole.v];
    const f = [];
    for (let t = 0; t < whole.f.length; t += 3) if ([0, 1, 2].every((k) => (up ? z - whole.v[3 * whole.f[t + k] + 2] : whole.v[3 * whole.f[t + k] + 2] - z) > 1)) f.push(whole.f[t], whole.f[t + 1], whole.f[t + 2]);
    const [n, w, o] = [60, 90, v.length / 3];
    for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) v.push(b.lo[0] + b.size[0] / 2 + w * ((2 * x) / n - 1), b.lo[1] + b.size[1] / 2 + w * ((2 * y) / n - 1), z + (up ? -1 : 1) * 0.8 + 0.1 * Math.sin(1.7 * x + 2.3 * y));
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const a = o + y * (n + 1) + x; const q = [a, a + 1, a + n + 2, a, a + n + 2, a + n + 1]; f.push(...(up ? q.reverse() : q)); }
    return { v: carry(Float64Array.from(v), up ? { R: [1, 0, 0, 0, -0.6, -0.8, 0, 0.8, -0.6], t: [40, 9, 3] } : { R: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] }), f: Uint32Array.from(f) };
  });
  const r = combine(stood.map((s, i) => file(s, `${i}`)));
  assert.match(r.notes.join(' '), /off 2 of the scans/);
  near(Math.max(...bounds(r.v, r.f).size), Math.max(...b.size), 2, 'length');
});

test('either scan can come first', () => {
  const [a, b] = [scans, [...scans].reverse()].map((s) => combine(s.map((x, i) => file(x, `${i}`))));
  const skin = ({ v, f }) => { let s = 0; for (let t = 0; t < f.length / 3; t++) s += Math.hypot(...normal(v, f[3 * t], f[3 * t + 1], f[3 * t + 2])); return s; };
  near(skin(a) / skin(b), 1, 0.01, 'surface');
});
