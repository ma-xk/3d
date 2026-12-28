// How far one surface is from another: spread points over the first, and
// measure from each to the nearest triangle of the second.
import { cross, len } from '../../engine/mesh.js';

export function scatter(v, f, count, seed = 5) {
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const n = f.length / 3;
  const sum = new Float64Array(n + 1);
  for (let t = 0; t < n; t++) {
    const [a, b, c] = [3 * f[3 * t], 3 * f[3 * t + 1], 3 * f[3 * t + 2]];
    sum[t + 1] = sum[t] + len(cross([v[b] - v[a], v[b + 1] - v[a + 1], v[b + 2] - v[a + 2]], [v[c] - v[a], v[c + 1] - v[a + 1], v[c + 2] - v[a + 2]]));
  }
  const pts = new Float64Array(3 * count);
  for (let i = 0; i < count; i++) {
    const x = random() * sum[n];
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (sum[m + 1] < x) lo = m + 1; else hi = m; }
    let [p, q] = [random(), random()];
    if (p + q > 1) [p, q] = [1 - p, 1 - q];
    for (let k = 0; k < 3; k++) { const [a, b, c] = [v[3 * f[3 * lo] + k], v[3 * f[3 * lo + 1] + k], v[3 * f[3 * lo + 2] + k]]; pts[3 * i + k] = a + p * (b - a) + q * (c - a); }
  }
  return pts;
}

export function toTriangle(px, py, pz, v, a, b, c) { // squared distance (Ericson, Real-Time Collision Detection 5.1.5)
  const abx = v[b] - v[a], aby = v[b + 1] - v[a + 1], abz = v[b + 2] - v[a + 2];
  const acx = v[c] - v[a], acy = v[c + 1] - v[a + 1], acz = v[c + 2] - v[a + 2];
  const apx = px - v[a], apy = py - v[a + 1], apz = pz - v[a + 2];
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  const off = (s, t) => (apx - s * abx - t * acx) ** 2 + (apy - s * aby - t * acy) ** 2 + (apz - s * abz - t * acz) ** 2;
  if (d1 <= 0 && d2 <= 0) return off(0, 0);
  const bpx = px - v[b], bpy = py - v[b + 1], bpz = pz - v[b + 2];
  const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return off(1, 0);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return off(d1 / (d1 - d3 || 1), 0);
  const cpx = px - v[c], cpy = py - v[c + 1], cpz = pz - v[c + 2];
  const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return off(0, 1);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return off(0, d2 / (d2 - d6 || 1));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + (d5 - d6) || 1); return off(1 - w, w); }
  const s = va + vb + vc || 1;
  return off(vb / s, vc / s);
}

/** Distances from points to a surface, nearest first in the search but in the points' order. */
export function apart(pts, v, f) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < f.length; i++) for (let k = 0; k < 3; k++) { const x = v[3 * f[i] + k]; if (x < lo[k]) lo[k] = x; if (x > hi[k]) hi[k] = x; }
  const size = hi.map((x, k) => x - lo[k]);
  const cell = Math.max(Math.hypot(...size) / 400, Math.cbrt((size[0] * size[1] * size[2]) / 4e6), 1e-9);
  const dim = size.map((s) => Math.max(1, Math.ceil(s / cell) + 1));
  const at = (x, k) => Math.min(dim[k] - 1, Math.max(0, Math.floor((x - lo[k]) / cell)));
  const n = f.length / 3;
  const count = new Uint32Array(dim[0] * dim[1] * dim[2] + 1);
  const each = (t, visit) => {
    const c = [0, 1, 2].map((k) => { const [a, b, d] = [v[3 * f[3 * t] + k], v[3 * f[3 * t + 1] + k], v[3 * f[3 * t + 2] + k]]; return [at(Math.min(a, b, d), k), at(Math.max(a, b, d), k)]; });
    for (let x = c[0][0]; x <= c[0][1]; x++) for (let y = c[1][0]; y <= c[1][1]; y++) for (let z = c[2][0]; z <= c[2][1]; z++) visit(x + dim[0] * (y + dim[1] * z));
  };
  for (let t = 0; t < n; t++) each(t, (i) => { count[i + 1]++; });
  for (let i = 1; i < count.length; i++) count[i] += count[i - 1];
  const next = count.slice();
  const list = new Uint32Array(count[count.length - 1]);
  for (let t = 0; t < n; t++) each(t, (i) => { list[next[i]++] = t; });
  const out = new Float64Array(pts.length / 3);
  const most = Math.max(...dim);
  for (let i = 0; i < out.length; i++) {
    const p = [pts[3 * i], pts[3 * i + 1], pts[3 * i + 2]];
    const c = p.map(at);
    const outside = Math.hypot(...p.map((x, k) => Math.max(0, lo[k] - x, x - hi[k])));
    let best = Infinity;
    for (let r = 0; r <= most; r++) {
      if (best < Infinity && (r - 1) * cell - outside > Math.sqrt(best)) break;
      for (let z = Math.max(0, c[2] - r); z <= Math.min(dim[2] - 1, c[2] + r); z++) for (let y = Math.max(0, c[1] - r); y <= Math.min(dim[1] - 1, c[1] + r); y++) {
        const edge = Math.abs(z - c[2]) === r || Math.abs(y - c[1]) === r;
        for (let x = c[0] - r; x <= c[0] + r; x += edge ? 1 : 2 * r || 1) {
          if (x < 0 || x >= dim[0]) continue;
          const q = x + dim[0] * (y + dim[1] * z);
          for (let j = count[q]; j < count[q + 1]; j++) { const t = 3 * list[j]; const d = toTriangle(p[0], p[1], p[2], v, 3 * f[t], 3 * f[t + 1], 3 * f[t + 2]); if (d < best) best = d; }
        }
      }
    }
    out[i] = Math.sqrt(best);
  }
  return out;
}

/** The middle, the 99th in a hundred, and the worst. */
export function sum(d) { const s = Float64Array.from(d).sort(); return { middle: s[s.length >> 1], most: s[Math.floor(0.99 * s.length)], worst: s[s.length - 1] }; }
