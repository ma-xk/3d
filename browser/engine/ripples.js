// Finds waves that run evenly across a scan and takes them out. Scanners that
// project stripes leave these when the exposure or the calibration is a little off.
import { Edges, bounds, dist, next } from './mesh.js';

const TURN = 2 * Math.PI;

/** The way each point faces. */
function facings(v, f) {
  const N = new Float64Array(v.length);
  for (let t = 0; t < f.length; t += 3) {
    const a = 3 * f[t], b = 3 * f[t + 1], c = 3 * f[t + 2];
    const ux = v[b] - v[a], uy = v[b + 1] - v[a + 1], uz = v[b + 2] - v[a + 2], wx = v[c] - v[a], wy = v[c + 1] - v[a + 1], wz = v[c + 2] - v[a + 2];
    const x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx;
    for (const p of [a, b, c]) { N[p] += x; N[p + 1] += y; N[p + 2] += z; }
  }
  for (let i = 0; i < N.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; N[i] /= l; N[i + 1] /= l; N[i + 2] /= l; }
  return N;
}

/** Evens the points out, `turns` times over, wherever that takes them. */
function flat(v, f, turns, fixed) {
  const nv = v.length / 3;
  const count = new Uint32Array(nv);
  for (const a of f) count[a] += 2;
  let now = v;
  for (let k = 0; k < turns; k++) {
    const s = new Float64Array(v.length);
    for (let t = 0; t < f.length; t += 3) {
      const a = 3 * f[t], b = 3 * f[t + 1], c = 3 * f[t + 2];
      for (let j = 0; j < 3; j++) { const x = now[a + j], y = now[b + j], z = now[c + j]; s[a + j] += y + z; s[b + j] += x + z; s[c + j] += x + y; }
    }
    for (let i = 0; i < nv; i++) for (let j = 0; j < 3; j++) { const q = 3 * i + j; s[q] = fixed[i] || !count[i] ? now[q] : 0.4 * now[q] + (0.6 * s[q]) / count[i]; }
    now = s;
  }
  return now;
}

/** Takes a gently curved sheet out of some heights, so that only what is quicker is left. */
function level(P, h) {
  const n = h.length;
  const w = 6;
  const T = P.map(([x, y]) => [1, x, y, x * x, x * y, y * y]);
  const M = Array.from({ length: w }, (_, i) => [...Array.from({ length: w }, (_, j) => T.reduce((s, t) => s + t[i] * t[j], 0) + (i === j ? 1e-9 * n : 0)), T.reduce((s, t, k) => s + t[i] * h[k], 0)]);
  for (let i = 0; i < w; i++) for (let r = 0; r < w; r++) if (r !== i) { const s = M[r][i] / M[i][i]; for (let k = i; k <= w; k++) M[r][k] -= s * M[i][k]; }
  return h.map((x, k) => x - T[k].reduce((s, t, i) => s + (t * M[i][w]) / M[i][i], 0));
}

/** The wave that explains the most of what is left over in many small places, for
 * waves `short` to twice as long. Returns how much of it, and the wave. */
function wave(v, N, h, short, spots, cells) {
  const reach = 5 * short;
  const X = [], H = [], per = [];
  let total = 0;
  for (const s of spots) {
    let ids = cells(s, reach).filter((a) => N[3 * a] * N[3 * s] + N[3 * a + 1] * N[3 * s + 1] + N[3 * a + 2] * N[3 * s + 2] > 0.6);
    if (ids.length < 60) continue;
    if (ids.length > 260) { const k = ids.length / 260; ids = Array.from({ length: 260 }, (_, i) => ids[Math.floor(i * k)]); }
    const n = [N[3 * s], N[3 * s + 1], N[3 * s + 2]];
    const a = Math.abs(n[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0];
    let U = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]];
    const l = Math.hypot(...U);
    U = U.map((x) => x / l);
    const V = [n[1] * U[2] - n[2] * U[1], n[2] * U[0] - n[0] * U[2], n[0] * U[1] - n[1] * U[0]];
    const at = ids.map((i) => [v[3 * i] - v[3 * s], v[3 * i + 1] - v[3 * s + 1], v[3 * i + 2] - v[3 * s + 2]]);
    const lift = level(at.map((d) => [(d[0] * U[0] + d[1] * U[1] + d[2] * U[2]) / reach, (d[0] * V[0] + d[1] * V[1] + d[2] * V[2]) / reach]), ids.map((i) => h[i]));
    per.push(ids.length);
    for (const d of at) X.push(d);
    for (const x of lift) { H.push(x); total += x * x; }
  }
  if (per.length < 4 || !total) return null;
  const power = (K, step, count) => { // along a line of waves, each turned a little from the last
    const out = new Float64Array(count);
    let from = 0;
    for (const n of per) {
      const re = new Float64Array(count), im = new Float64Array(count);
      for (let i = from; i < from + n; i++) {
        const p = TURN * (K[0] * X[i][0] + K[1] * X[i][1] + K[2] * X[i][2]);
        const d = TURN * step * X[i][0];
        let c = H[i] * Math.cos(p), s = H[i] * Math.sin(p);
        const cd = Math.cos(d), sd = Math.sin(d);
        for (let q = 0; q < count; q++) { re[q] += c; im[q] += s; const t = c * cd - s * sd; s = c * sd + s * cd; c = t; }
      }
      for (let q = 0; q < count; q++) out[q] += (2 * (re[q] * re[q] + im[q] * im[q])) / n;
      from += n;
    }
    return out;
  };
  const [lo, hi] = [0.5 / short, 1 / short];
  let step = 0.045 / short;
  const side = Math.ceil(hi / step);
  const row = 2 * side + 1;
  const map = new Float32Array(row * row * (side + 1)); // half of all directions, as the other half says the same
  const rings = Array.from({ length: 12 }, () => []); // what is usual for waves this long
  const ring = (r) => Math.max(0, Math.min(11, Math.floor((12 * (r - lo)) / (hi - lo))));
  for (let z = 0; z <= side; z++) for (let y = -side; y <= side; y++) {
    const r2 = (y * y + z * z) * step * step;
    if (r2 > 1.2 * hi * hi) continue;
    const got = power([-side * step, y * step, z * step], step, row);
    for (let x = -side; x <= side; x++) { const s = got[x + side] / total; map[x + side + row * (y + side + row * z)] = s; const r = Math.sqrt(r2 + (x * step) ** 2); if (r >= lo && r <= hi) rings[ring(r)].push(s); }
  }
  const usual = rings.map((l) => l.sort((a, b) => a - b)[l.length >> 1] || 1);
  const at = (x, y, z) => { if (z < 0) { x = -x; y = -y; z = -z; } return Math.abs(x) > side || Math.abs(y) > side || z > side ? 0 : map[x + side + row * (y + side + row * z)]; };
  let best = { clear: 0 };
  for (let z = 0; z <= side; z++) for (let y = -side; y <= side; y++) for (let x = -side; x <= side; x++) {
    const r = step * Math.hypot(x, y, z);
    if (r < 1.05 * lo || r > 0.97 * hi) continue;
    const s = at(x, y, z);
    const clear = s / usual[ring(r)];
    if (clear <= best.clear) continue;
    let top = true; // a wave is a peak of its own, not the foot of something longer
    for (let a = -1; top && a < 2; a++) for (let b = -1; top && b < 2; b++) for (let c = -1; c < 2; c++) if (at(x + a, y + b, z + c) > s) { top = false; break; }
    if (top) best = { clear, share: s, K: [x * step, y * step, z * step] };
  }
  if (!best.K) return null;
  for (; step > 0.002 / short; step /= 2) for (const d of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) { const K = best.K.map((x, k) => x + (d[k] * step) / 2); const s = power(K, 0, 1)[0] / total; if (s > best.share) best = { ...best, share: s, K }; }
  return best;
}

/** Returns the points without the waves, and how long and how high they were. Null if there are none. */
export function calm(v, f) {
  const nv = v.length / 3;
  if (nv < 1500) return null;
  const { size, lo } = bounds(v, f);
  const long = Math.max(...size);
  const l = [];
  for (let h = 0; h < f.length; h += Math.max(1, Math.floor(f.length / 6000))) l.push(dist(v, f[h], f[next(h)]));
  const edge = l.sort((a, b) => a - b)[l.length >> 1];
  const fixed = new Uint8Array(nv);
  for (const h of new Edges(f, nv).rims()) fixed[f[h]] = fixed[f[next(h)]] = 1;
  const used = new Uint8Array(nv);
  for (const a of f) used[a] = 1;
  const live = [];
  for (let a = 0; a < nv; a++) if (used[a] && !fixed[a]) live.push(a);
  const spots = Array.from({ length: 40 }, (_, i) => live[Math.floor(((i + 0.5) * live.length) / 40)]);

  /** Finds the points near a point. */
  const near = (v, cell) => {
    const at = new Map();
    const key = (x, y, z) => x + 4096 * (y + 4096 * z);
    const c = (a, k) => Math.floor((v[3 * a + k] - lo[k]) / cell) + 2;
    for (const a of live) { const q = key(c(a, 0), c(a, 1), c(a, 2)); if (at.has(q)) at.get(q).push(a); else at.set(q, [a]); }
    return (s, most) => { const out = []; for (let x = -1; x < 2; x++) for (let y = -1; y < 2; y++) for (let z = -1; z < 2; z++) for (const a of at.get(key(c(s, 0) + x, c(s, 1) + y, c(s, 2) + z)) || []) if (dist(v, a, s) < most) out.push(a); return out; };
  };

  /** One wave taken out, as far as it is there: how high it is changes from place to place. */
  const take = (now, N, h, K, span) => {
    const cell = 0.5 * span;
    const dim = size.map((x) => Math.ceil(x / cell) + 8);
    const many = dim[0] * dim[1] * dim[2];
    if (many > 4e6) return null;
    const G = Array.from({ length: 6 }, () => [new Float64Array(many), new Float64Array(many), new Float64Array(many)]);
    const spread = (a, each) => {
      const p = [0, 1, 2].map((k) => (now[3 * a + k] - lo[k]) / cell + 3.5);
      const i = p.map(Math.floor);
      const t = p.map((x, k) => x - i[k]);
      for (let way = 0; way < 6; way++) {
        const m = way < 3 ? N[3 * a + way] : -N[3 * a + way - 3];
        if (m <= 0) continue;
        for (let c = 0; c < 8; c++) { const w = m * m * (c & 1 ? t[0] : 1 - t[0]) * (c & 2 ? t[1] : 1 - t[1]) * (c & 4 ? t[2] : 1 - t[2]); each(G[way], i[0] + (c & 1) + dim[0] * (i[1] + ((c >> 1) & 1) + dim[1] * (i[2] + (c >> 2))), w); }
      }
    };
    const phase = (a) => TURN * (K[0] * (now[3 * a] - lo[0]) + K[1] * (now[3 * a + 1] - lo[1]) + K[2] * (now[3 * a + 2] - lo[2]));
    for (const a of live) { const p = phase(a); const [c, s] = [2 * h[a] * Math.cos(p), 2 * h[a] * Math.sin(p)]; spread(a, (g, i, w) => { g[0][i] += w; g[1][i] += w * c; g[2][i] += w * s; }); }
    const jump = [1, dim[0], dim[0] * dim[1]];
    for (const g of G) for (let q = 0; q < 3; q++) for (let turn = 0; turn < 12; turn++) for (const j of jump) { const s = g[q]; const o = new Float64Array(many); for (let i = j; i < many - j; i++) o[i] = 0.25 * s[i - j] + 0.5 * s[i] + 0.25 * s[i + j]; g[q] = o; }
    const wet = new Float64Array(2 * nv);
    const tall = [];
    for (const a of live) { let [w, c, s] = [0, 0, 0]; spread(a, (g, i, x) => { w += x * g[0][i]; c += x * g[1][i]; s += x * g[2][i]; }); if (w > 0) { wet[2 * a] = c / w; wet[2 * a + 1] = s / w; tall.push(Math.hypot(c, s) / w); } }
    tall.sort((a, b) => a - b);
    const usual = tall[tall.length >> 1] || 0;
    const out = Float64Array.from(now);
    for (const a of live) {
      const p = phase(a);
      const m = Math.hypot(wet[2 * a], wet[2 * a + 1]);
      if (!m) continue;
      const across = Math.sqrt(Math.max(0, 1 - ((N[3 * a] * K[0] + N[3 * a + 1] * K[1] + N[3 * a + 2] * K[2]) * span) ** 2)); // where it lies flat along the wave there is none to see
      const by = Math.max(0, Math.min(1, (across - 0.35) / 0.3)) * Math.min(1, (1.8 * usual) / m) * (wet[2 * a] * Math.cos(p) + wet[2 * a + 1] * Math.sin(p)); // much more than usual is part of the shape
      for (let k = 0; k < 3; k++) out[3 * a + k] -= by * N[3 * a + k];
    }
    return { out, usual };
  };

  let now = v;
  const found = [];
  for (let round = 0; round < 3; round++) { // some scanners leave more than one
    let best = null;
    let base = now;
    let done = 0;
    for (let short = 2.2 * edge; short < Math.min(0.06 * long, 24 * edge); short *= 1.6) { // from the finest it could show
      const turns = Math.min(400, Math.ceil(0.7 * (short / edge) ** 2));
      base = flat(base, f, turns - done, fixed);
      done = turns;
      const N = facings(base, f);
      const h = new Float64Array(nv);
      for (const a of live) h[a] = (now[3 * a] - base[3 * a]) * N[3 * a] + (now[3 * a + 1] - base[3 * a + 1]) * N[3 * a + 1] + (now[3 * a + 2] - base[3 * a + 2]) * N[3 * a + 2];
      const w = wave(now, N, h, short, spots, near(now, 5 * short));
      if (w && w.clear > 7 && w.clear * w.share > 1.3 && (!best || w.clear * w.share > best.clear * best.share)) best = w;
    }
    if (!best) break;
    const span = 1 / Math.hypot(...best.K);
    let high = 0;
    for (let k = 0; k < 2; k++) {
      const b = flat(now, f, Math.min(400, Math.ceil(0.4 * (span / edge) ** 2)), fixed); // evens out waves this long and leaves the shape
      const N = facings(b, f);
      const h = new Float64Array(nv);
      for (const a of live) h[a] = (now[3 * a] - b[3 * a]) * N[3 * a] + (now[3 * a + 1] - b[3 * a + 1]) * N[3 * a + 1] + (now[3 * a + 2] - b[3 * a + 2]) * N[3 * a + 2];
      const r = take(now, N, h, best.K, span);
      if (!r) break;
      now = r.out;
      high += r.usual;
    }
    if (high < 0.004 * edge) break; // nobody could see that
    found.push({ long: span, high });
  }
  return found.length ? { v: now, found } : null;
}
