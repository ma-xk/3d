// Damages a shape whose real surface is known, repairs it, and measures how far
// the repair is from the real thing.
import { clean } from '../../engine/clean.js';
import { bounds, keepFaces, shellVolumes, shells } from '../../engine/mesh.js';
import { apart, scatter } from '../real/apart.js';
import { asFile, bell, dice, known } from './shapes.mjs';

export const kinds = ['bites', 'moths', 'tears', 'oneside', 'noise', 'doubled', 'shredded'];

const middle = (v, f, t) => [0, 1, 2].map((k) => (v[3 * f[3 * t] + k] + v[3 * f[3 * t + 1] + k] + v[3 * f[3 * t + 2] + k]) / 3);
function normals(v, f) {
  const N = new Float64Array(v.length);
  for (let t = 0; t < f.length; t += 3) {
    const [a, b, c] = [3 * f[t], 3 * f[t + 1], 3 * f[t + 2]];
    const [ux, uy, uz, wx, wy, wz] = [v[b] - v[a], v[b + 1] - v[a + 1], v[b + 2] - v[a + 2], v[c] - v[a], v[c + 1] - v[a + 1], v[c + 2] - v[a + 2]];
    const n = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
    for (const p of [a, b, c]) for (let k = 0; k < 3; k++) N[p + k] += n[k];
  }
  for (let i = 0; i < N.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; for (let k = 0; k < 3; k++) N[i + k] /= l; }
  return N;
}
/** Takes out everything within `r` of some points on the surface, with a ragged edge. */
function bite({ v, f }, random, spots) {
  const n = f.length / 3;
  const at = spots.map((r) => ({ c: middle(v, f, Math.floor(random() * n)), r, a: 6 * random() }));
  return keepFaces(f, (t) => { const m = middle(v, f, t); return !at.some(({ c, r, a }) => { const d = Math.hypot(m[0] - c[0], m[1] - c[1], m[2] - c[2]); return d < 1.3 * r && d < r * (1 + 0.2 * Math.sin(a + 5 * Math.atan2(m[1] - c[1], m[0] - c[0])) + 0.1 * Math.sin(3 * a + 11 * Math.atan2(m[2] - c[2], m[0] - c[0]))); }); });
}

export function wreck(m, kind, seed) {
  const random = dice(seed);
  const { v } = m;
  let { f } = m;
  const n = f.length / 3;
  if (kind === 'bites') f = bite(m, random, [16, 11, 8, 6]);
  if (kind === 'moths') f = bite(m, random, Array.from({ length: 90 }, () => 0.8 + 2.2 * random() ** 2));
  if (kind === 'tears') { // long thin gaps, where the scanner lost its place
    const cuts = Array.from({ length: 4 }, () => { const a = [bell(random), bell(random), bell(random)]; const l = Math.hypot(...a); const c = middle(v, f, Math.floor(random() * n)); return { a: a.map((x) => x / l), c, w: 0.5 + 0.8 * random(), r: 25 + 25 * random(), s: 6 * random() }; });
    f = keepFaces(f, (t) => { const p = middle(v, f, t); return !cuts.some(({ a, c, w, r, s }) => { const q = p.map((x, k) => x - c[k]); return Math.hypot(...q) < r && Math.abs(q[0] * a[0] + q[1] * a[1] + q[2] * a[2] + 0.8 * Math.sin(s + (q[0] + q[1] + q[2]) / 6)) < w; }); });
  }
  if (kind === 'oneside') { // whatever faces away from the scanner is missing
    const N = normals(v, f);
    const a = 2 * Math.PI * random();
    const d = [0.9 * Math.cos(a), 0.9 * Math.sin(a), -0.436];
    f = keepFaces(f, (t) => [0, 1, 2].reduce((s, k) => s + d[0] * N[3 * f[3 * t + k]] + d[1] * N[3 * f[3 * t + k] + 1] + d[2] * N[3 * f[3 * t + k] + 2], 0) / 3 < 0.62);
  }
  if (kind === 'noise') { // a jittery scanner, and a few small holes
    const N = normals(v, f);
    const w = Float64Array.from(v);
    for (let i = 0; i < v.length; i += 3) { const x = 0.12 * bell(random); for (let k = 0; k < 3; k++) w[i + k] += x * N[i + k] + 0.03 * bell(random); }
    return { v: w, f: bite({ v, f }, random, [5, 4, 3, 2, 2]) };
  }
  if (kind === 'doubled') { // two passes that don't quite line up, over part of the shape
    const N = normals(v, f);
    const c = middle(v, f, Math.floor(random() * n));
    const w = new Float64Array(2 * v.length);
    w.set(v);
    for (let i = 0; i < v.length; i++) w[v.length + i] = v[i] + 0.35 * N[i] + [0.3, -0.2, 0.25][i % 3];
    const second = keepFaces(f, (t) => { const m1 = middle(v, f, t); return Math.hypot(m1[0] - c[0], m1[1] - c[1], m1[2] - c[2]) < 28; }).map((a) => a + v.length / 3);
    const first = bite({ v, f }, random, [9]);
    const g = new Uint32Array(first.length + second.length);
    g.set(first); g.set(second, first.length);
    return { v: w, f: g };
  }
  if (kind === 'shredded') { // triangles missing, flipped, doubled, and dust around it
    const g = [];
    for (let t = 0; t < n; t++) { const x = random(); const [a, b, c] = [f[3 * t], f[3 * t + 1], f[3 * t + 2]]; if (x < 0.04) continue; if (x < 0.07) g.push(a, c, b); else g.push(a, b, c); if (x > 0.985) g.push(a, b, c); }
    const w = Array.from(v);
    for (let i = 0; i < 60; i++) { const c = [0, 1, 2].map((k) => m.v[3 * Math.floor((random() * m.v.length) / 3) + k] + 6 * bell(random)); const q = w.length / 3; for (let k = 0; k < 9; k++) w.push(c[k % 3] + bell(random) * 0.4); g.push(q, q + 1, q + 2); }
    return { v: Float64Array.from(w), f: Uint32Array.from(g) };
  }
  return { v, f };
}

export const volume = ({ v, f }) => { const x = shellVolumes(v, f, shells(f, v.length / 3)); return Array.from(x.volume || x).reduce((s, y) => s + y, 0); };

export async function damage(name, options = {}, only = kinds, seed = 0) {
  const truth = await known(name);
  const out = [];
  for (const kind of only) {
    const hurt = wreck(truth, kind, 101 + 7 * kinds.indexOf(kind) + name.length + 1000 * seed);
    const start = performance.now();
    const row = { part: 'damage', name: `${name} ${kind}` };
    try {
      const r = await clean(asFile(hurt), { holes: Infinity, ...options });
      const seconds = (performance.now() - start) / 1000;
      const points = 6000;
      const a = apart(scatter(r.mesh.v, r.mesh.f, points, 5 + kinds.indexOf(kind)), truth.v, truth.f);
      const b = apart(scatter(truth.v, truth.f, points, 9 + kinds.indexOf(kind)), r.mesh.v, r.mesh.f);
      const both = Float64Array.from([...a, ...b]).sort();
      const real = volume(truth);
      // Shares of the shape's length, in percent, since every shape is 100 mm long.
      out.push({ ...row, unready: r.ready ? 0 : 1, off: both.reduce((s, x) => s + x, 0) / both.length, far: both[Math.floor(0.98 * both.length)], volume: (100 * Math.abs(volume(r.mesh) - real)) / real, seconds, why: r.checks.filter((c) => !c.ok).map((c) => c.text).join('; ') || undefined });
    } catch (e) { out.push({ ...row, unready: 1, off: 10, far: 30, volume: 100, why: e.message }); }
  }
  return out;
}
