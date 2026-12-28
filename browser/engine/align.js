// Finds out how scans of one object fit together, wherever each of them lies.
// First every scan is boiled down to a few thousand points that each describe the
// shape around them. Points that look alike in two scans suggest how one would
// have to move, the best suggestions are tried out, and the winner is fitted
// closely against the surface itself.
import { finder } from './hollow.js';
import { Edges, bounds, dot, next } from './mesh.js';

const dice = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// A move is a turn R, three rows of three, and then a shift t.
export const STAY = { R: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] };
const mul = (A, B) => { const C = []; for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) C.push(A[3 * r] * B[c] + A[3 * r + 1] * B[c + 3] + A[3 * r + 2] * B[c + 6]); return C; };
const spin = (R, p) => [R[0] * p[0] + R[1] * p[1] + R[2] * p[2], R[3] * p[0] + R[4] * p[1] + R[5] * p[2], R[6] * p[0] + R[7] * p[1] + R[8] * p[2]];
export const follow = (b, a) => { const s = spin(b.R, a.t); return { R: mul(b.R, a.R), t: s.map((x, k) => x + b.t[k]) }; }; // a first, then b
export const back = ({ R, t }) => { const Q = [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]]; return { R: Q, t: spin(Q, t).map((x) => -x) }; };
/** The points after a move. */
export function carry(v, { R, t }) {
  const out = new Float64Array(v.length);
  for (let i = 0; i < v.length; i += 3) for (let k = 0; k < 3; k++) out[i + k] = R[3 * k] * v[i] + R[3 * k + 1] * v[i + 1] + R[3 * k + 2] * v[i + 2] + t[k];
  return out;
}

/** Points by the box they are in, for finding the ones nearby. */
class Boxes {
  constructor(p, cell) {
    this.p = p;
    this.cell = cell;
    this.map = new Map();
    for (let i = 0; i < p.length / 3; i++) { const k = this.key(...[0, 1, 2].map((c) => Math.floor(p[3 * i + c] / cell))); const l = this.map.get(k); if (l) l.push(i); else this.map.set(k, [i]); }
  }

  key(x, y, z) { return (x + 32768) * 4294967296 + (y + 32768) * 65536 + (z + 32768); }

  /** Calls visit(i, d²) for every point within r, which can't be more than a box. */
  near(x, y, z, r, visit) {
    const [a, b, c] = [Math.floor(x / this.cell), Math.floor(y / this.cell), Math.floor(z / this.cell)];
    for (let i = a - 1; i <= a + 1; i++) for (let j = b - 1; j <= b + 1; j++) for (let k = c - 1; k <= c + 1; k++) {
      const l = this.map.get(this.key(i, j, k));
      if (l) for (const q of l) { const d = (this.p[3 * q] - x) ** 2 + (this.p[3 * q + 1] - y) ** 2 + (this.p[3 * q + 2] - z) ** 2; if (d <= r * r) visit(q, d); }
    }
  }
}

/** The nearest of some points to any place, looked up in a grid that was filled in
 * beforehand. It's off by a little, and very fast. -1 is nothing within `reach` boxes. */
class Nearest {
  constructor(p, cell, reach = 4) {
    const [lo, hi] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
    for (let i = 0; i < p.length; i++) { lo[i % 3] = Math.min(lo[i % 3], p[i]); hi[i % 3] = Math.max(hi[i % 3], p[i]); }
    this.cell = cell;
    this.from = lo.map((x) => x - (reach + 1) * cell);
    this.dim = hi.map((x, k) => Math.ceil((x - this.from[k]) / cell) + reach + 2);
    const [X, Y, Z] = this.dim;
    this.id = new Int32Array(X * Y * Z).fill(-1);
    const far = new Float32Array(X * Y * Z).fill((reach + 0.5) ** 2);
    for (let i = 0; i < p.length / 3; i++) {
      const [x, y, z] = [0, 1, 2].map((k) => (p[3 * i + k] - this.from[k]) / cell);
      const [a, b, c] = [Math.floor(x), Math.floor(y), Math.floor(z)];
      for (let w = c - reach; w <= c + reach; w++) for (let q = b - reach; q <= b + reach; q++) for (let r = a - reach; r <= a + reach; r++) {
        const d = (r + 0.5 - x) ** 2 + (q + 0.5 - y) ** 2 + (w + 0.5 - z) ** 2;
        const at = (w * Y + q) * X + r;
        if (d < far[at]) { far[at] = d; this.id[at] = i; }
      }
    }
  }

  of(x, y, z) {
    const [a, b, c] = [Math.floor((x - this.from[0]) / this.cell), Math.floor((y - this.from[1]) / this.cell), Math.floor((z - this.from[2]) / this.cell)];
    return a < 0 || b < 0 || c < 0 || a >= this.dim[0] || b >= this.dim[1] || c >= this.dim[2] ? -1 : this.id[(c * this.dim[1] + b) * this.dim[0] + a];
  }
}

function area(v, f) {
  let s = 0;
  for (let t = 0; t < f.length; t += 3) { const [a, b, c] = [3 * f[t], 3 * f[t + 1], 3 * f[t + 2]]; s += Math.hypot(...cross([v[b] - v[a], v[b + 1] - v[a + 1], v[b + 2] - v[a + 2]], [v[c] - v[a], v[c + 1] - v[a + 1], v[c + 2] - v[a + 2]])) / 2; }
  return s;
}

/** One point for every box of the surface, h across, with the way it faces. */
function thinOut(v, f, h) {
  const at = new Map();
  const sum = [];
  const add = (x, y, z, n, w) => {
    const k = (Math.floor(x / h) + 32768) * 4294967296 + (Math.floor(y / h) + 32768) * 65536 + Math.floor(z / h) + 32768;
    let i = at.get(k);
    if (i === undefined) { i = sum.length; at.set(k, i); sum.push([0, 0, 0, 0, 0, 0, 0]); }
    const s = sum[i];
    s[0] += w * x; s[1] += w * y; s[2] += w * z; s[3] += n[0]; s[4] += n[1]; s[5] += n[2]; s[6] += w;
  };
  for (let t = 0; t < f.length; t += 3) {
    const P = [0, 1, 2].map((k) => [v[3 * f[t + k]], v[3 * f[t + k] + 1], v[3 * f[t + k] + 2]]);
    const [u, w] = [P[1].map((x, k) => x - P[0][k]), P[2].map((x, k) => x - P[0][k])];
    const n = cross(u, w);
    const s = Math.hypot(...n);
    if (!s) continue;
    const parts = Math.min(60, Math.ceil(Math.max(Math.hypot(...u), Math.hypot(...w), Math.hypot(...u.map((x, k) => x - w[k]))) / (0.7 * h))); // a big triangle covers many boxes
    const each = parts * parts;
    for (let i = 0; i < parts; i++) for (let j = 0; j < parts - i; j++) for (const s2 of j < parts - i - 1 ? [1, 2] : [1]) {
      const [a, b] = [(i + s2 / 3) / parts, (j + s2 / 3) / parts];
      add(P[0][0] + a * u[0] + b * w[0], P[0][1] + a * u[1] + b * w[1], P[0][2] + a * u[2] + b * w[2], n.map((x) => x / each), s / each);
    }
  }
  const p = [];
  const N = [];
  for (const s of sum) { const l = Math.hypot(s[3], s[4], s[5]); if (l < 0.3 * s[6]) continue; p.push(s[0] / s[6], s[1] / s[6], s[2] / s[6]); N.push(s[3] / l, s[4] / l, s[5] / l); }
  return { p: Float64Array.from(p), n: Float64Array.from(N) };
}

const BINS = 11;
/** What the surface is like around each point: how its neighbours face, seen from
 * the point. (Rusu's fast point feature histograms.) */
function describe({ p, n }, r) {
  const count = p.length / 3;
  const boxes = new Boxes(p, r);
  const own = new Float32Array(3 * BINS * count);
  const beside = [];
  for (let i = 0; i < count; i++) {
    const l = [];
    boxes.near(p[3 * i], p[3 * i + 1], p[3 * i + 2], r, (j, d) => { if (j !== i && d > 0) l.push([j, Math.sqrt(d)]); });
    beside.push(l);
    const u = [n[3 * i], n[3 * i + 1], n[3 * i + 2]];
    for (const [j, d] of l) {
      const e = [(p[3 * j] - p[3 * i]) / d, (p[3 * j + 1] - p[3 * i + 1]) / d, (p[3 * j + 2] - p[3 * i + 2]) / d];
      const m = [n[3 * j], n[3 * j + 1], n[3 * j + 2]];
      let w = cross(u, e);
      const s = Math.hypot(...w);
      if (s < 1e-9) continue;
      w = w.map((x) => x / s);
      const o = cross(u, w);
      const three = [(dot(w, m) + 1) / 2, (dot(u, e) + 1) / 2, (Math.atan2(dot(o, m), dot(u, m)) + Math.PI) / (2 * Math.PI)];
      for (let q = 0; q < 3; q++) own[3 * BINS * i + q * BINS + Math.min(BINS - 1, Math.max(0, Math.floor(BINS * three[q])))] += 1 / l.length;
    }
  }
  const all = new Float32Array(own.length);
  const W = 3 * BINS;
  for (let i = 0; i < count; i++) {
    for (const [j, d] of beside[i]) for (let b = 0; b < W; b++) all[W * i + b] += (own[W * j + b] * r) / (d + 0.3 * r) / beside[i].length;
    for (let q = 0; q < 3; q++) { let s = 0; for (let b = 0; b < BINS; b++) { all[W * i + q * BINS + b] = 0.5 * all[W * i + q * BINS + b] + own[W * i + q * BINS + b]; s += all[W * i + q * BINS + b]; } for (let b = 0; b < BINS; b++) all[W * i + q * BINS + b] = Math.sqrt(all[W * i + q * BINS + b] / (s || 1)); }
  }
  return all;
}

function ready({ v, f }, h, alone = true) { // without `alone`, someone has said where it goes
  const few = thinOut(v, f, h);
  const rim = new Set();
  for (const e of new Edges(f, v.length / 3).rims()) { rim.add(f[e]); rim.add(f[next(e)]); }
  const m = { v, f, few, looks: alone ? describe(few, 6 * h) : null, near: new Nearest(few.p, h), rim };
  // Which of the few points are along an open edge.
  const at = [];
  for (const i of rim) at.push(v[3 * i], v[3 * i + 1], v[3 * i + 2]);
  const edge = new Boxes(Float64Array.from(at), 2 * h);
  m.brink = Uint8Array.from({ length: few.p.length / 3 }, (_, i) => { let yes = 0; edge.near(few.p[3 * i], few.p[3 * i + 1], few.p[3 * i + 2], 1.5 * h, () => { yes = 1; }); return yes; });
  return m;
}

/** Pairs of points that look alike. */
function alike(a, b, random, most = 1800, each = 3) {
  const W = 3 * BINS;
  const [na, nb] = [a.looks.length / W, b.looks.length / W];
  const some = Array.from({ length: nb }, (_, i) => i);
  for (let i = nb - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [some[i], some[j]] = [some[j], some[i]]; }
  const out = [];
  for (const i of some.slice(0, most)) {
    const best = Array.from({ length: each }, () => [Infinity, -1]);
    for (let j = 0; j < na; j++) {
      let d = 0;
      for (let k = 0; k < W && d < best[each - 1][0]; k += 3) d += (a.looks[W * j + k] - b.looks[W * i + k]) ** 2 + (a.looks[W * j + k + 1] - b.looks[W * i + k + 1]) ** 2 + (a.looks[W * j + k + 2] - b.looks[W * i + k + 2]) ** 2;
      if (d < best[each - 1][0]) { best[each - 1] = [d, j]; for (let q = each - 1; q > 0 && best[q][0] < best[q - 1][0]; q--) [best[q], best[q - 1]] = [best[q - 1], best[q]]; }
    }
    for (const [d, j] of best) if (j >= 0) out.push([j, i, d]);
  }
  return out;
}

const at = (p, i) => [p[3 * i], p[3 * i + 1], p[3 * i + 2]];
/** The three directions that a pair of points and the way they face make. */
function frame(p, q, n, m) {
  const e = q.map((x, k) => x - p[k]);
  const l = Math.hypot(...e);
  const u = e.map((x) => x / l);
  const s = n.map((x, k) => x + m[k]);
  const w = cross(u, s);
  const lw = Math.hypot(...w);
  if (lw < 0.2) return null;
  const y = w.map((x) => x / lw);
  return [u, y, cross(u, y)];
}

/** How well b fits on a after a move. Points that lie on a surface that faces the
 * same way count for it; points that hover over one, or are sunk in it, count
 * against, because two scans of the same place can't both be right. */
function fit(a, b, { R, t }, h, step = 1) {
  let [on, off, n] = [0, 0, 0];
  const { p, n: N } = b.few;
  const { p: P, n: M } = a.few;
  for (let i = 0; i < p.length / 3; i += step) {
    n++;
    const [x, y, z] = [p[3 * i], p[3 * i + 1], p[3 * i + 2]];
    const u = R[0] * x + R[1] * y + R[2] * z + t[0], v = R[3] * x + R[4] * y + R[5] * z + t[1], w = R[6] * x + R[7] * y + R[8] * z + t[2];
    const j = a.near.of(u, v, w);
    if (j < 0) continue;
    const [e, f, g] = [N[3 * i], N[3 * i + 1], N[3 * i + 2]];
    const nx = M[3 * j], ny = M[3 * j + 1], nz = M[3 * j + 2];
    const same = (R[0] * e + R[1] * f + R[2] * g) * nx + (R[3] * e + R[4] * f + R[5] * g) * ny + (R[6] * e + R[7] * f + R[8] * g) * nz;
    const dx = u - P[3 * j], dy = v - P[3 * j + 1], dz = w - P[3 * j + 2];
    const high = Math.abs(dx * nx + dy * ny + dz * nz);
    if (high < 0.75 * h && dx * dx + dy * dy + dz * dz < 2.5 * h * h && same > 0.8) on++;
    else if (!a.brink[j] && !b.brink[i] && (high > 1.2 * h || same < 0.3)) off++;
  }
  return { on: on / n, off: off / n, score: (on - 0.7 * off) / n };
}

/** Six equations in six unknowns, for the small turn and shift. */
function solve(M) {
  const n = 6;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    [M[i], M[p]] = [M[p], M[i]];
    if (Math.abs(M[i][i]) < 1e-14) return null;
    for (let r = 0; r < n; r++) if (r !== i) { const s = M[r][i] / M[i][i]; for (let k = i; k <= n; k++) M[r][k] -= s * M[i][k]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}

/** A turn by so much around a direction. */
function around([i, j, k], a) {
  const [c, s] = [Math.cos(a), Math.sin(a)];
  return [c + i * i * (1 - c), i * j * (1 - c) - k * s, i * k * (1 - c) + j * s, i * j * (1 - c) + k * s, c + j * j * (1 - c), j * k * (1 - c) - i * s, i * k * (1 - c) - j * s, j * k * (1 - c) + i * s, c + k * k * (1 - c)];
}

/** One better move, from pairs of a place and where it should be: each {p, q, n, w}
 * pulls p toward the plane through q that faces n. */
export function nudge(pairs, mid, long) {
  const M = Array.from({ length: 6 }, () => new Float64Array(7));
  let all = 0;
  for (const { p, q, n, w } of pairs) {
    const r = p.map((x, k) => (x - mid[k]) / long);
    const J = [...cross(r, n), n[0], n[1], n[2]];
    const e = (q[0] - p[0]) * n[0] + (q[1] - p[1]) * n[1] + (q[2] - p[2]) * n[2];
    all += w;
    for (let i = 0; i < 6; i++) { for (let j = 0; j < 6; j++) M[i][j] += w * J[i] * J[j]; M[i][6] += w * J[i] * e; }
  }
  for (let i = 0; i < 6; i++) M[i][i] += 1e-5 * all; // stays put where nothing holds it
  const x = solve(M);
  if (!x) return null;
  const turn = [x[0] / long, x[1] / long, x[2] / long];
  const a = Math.hypot(...turn);
  const R = a > 1e-12 ? around(turn.map((y) => y / a), a) : STAY.R;
  const s = spin(R, mid);
  return { R, t: mid.map((y, k) => y - s[k] + x[3 + k]), by: a * long + Math.hypot(x[3], x[4], x[5]) };
}

const middle = (p) => { const s = [0, 0, 0]; for (let i = 0; i < p.length; i++) s[i % 3] += p[i]; return s.map((x) => (3 * x) / p.length); };

/** Fits b to a using only the few points, for a rough start. */
function settle(a, b, m, h, long, rounds = 12) {
  const { p, n: N } = b.few;
  const step = Math.max(1, Math.floor(p.length / 3 / 900));
  for (let r = 0; r < rounds; r++) {
    const pairs = [];
    const reach = r < 4 ? 4 * h : 2.5 * h;
    for (let i = r % step; i < p.length / 3; i += step) {
      const q = spin(m.R, at(p, i)).map((x, k) => x + m.t[k]);
      const j = a.near.of(...q);
      if (j < 0) continue;
      const n = at(a.few.n, j);
      if (dot(spin(m.R, at(N, i)), n) < 0.6) continue;
      const d = q.map((x, k) => x - a.few.p[3 * j + k]);
      if (Math.hypot(...d) > reach) continue;
      pairs.push({ p: q, q: at(a.few.p, j), n, w: 1 / (1 + (dot(d, n) / (0.5 * h)) ** 2) });
    }
    if (pairs.length < 20) return m;
    const s = nudge(pairs, middle(pairs.flatMap((x) => x.p)), long);
    if (!s) return m;
    m = follow(s, m);
    if (s.by < 0.01 * h) break;
  }
  return m;
}

/** How far apart two moves take a scan, at most. */
function gap(b, x, y) {
  const n = b.few.p.length / 3;
  let most = 0;
  for (let i = 0; i < 6; i++) { const p = at(b.few.p, Math.floor((i * (n - 1)) / 5)); const [q, r] = [spin(x.R, p), spin(y.R, p)]; most = Math.max(most, Math.hypot(...q.map((z, k) => z + x.t[k] - r[k] - y.t[k]))); }
  return most;
}
/** The best few moves for b that are really different from each other. */
function pickOut(b, list, far, most) {
  const out = [];
  for (const m of [...list].sort((x, y) => y.score - x.score)) { if (out.length === most) break; if (out.every((o) => gap(b, o, m) > far)) out.push(m); }
  return out;
}
/** Tries moves of b onto a: settles each and grades it again. */
const tryOut = (a, b, list, h, long, most) => pickOut(b, list.map((m) => { const s = settle(a, b, m, h, long); return { R: s.R, t: s.t, ...fit(a, b, s, h) }; }), 0.08 * long, most);

/** The best few ways to lay b on a. */
function pair(a, b, h, long, random) {
  const likes = alike(a, b, random);
  if (likes.length < 10) return [];
  const tries = [];
  for (let k = 0; k < 400000 && tries.length < 6000; k++) {
    const [i, j] = [likes[Math.floor(random() * likes.length)], likes[Math.floor(random() * likes.length)]];
    const [p, q] = [at(a.few.p, i[0]), at(a.few.p, j[0])];
    const [r, s] = [at(b.few.p, i[1]), at(b.few.p, j[1])];
    const [d, e] = [Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), Math.hypot(r[0] - s[0], r[1] - s[1], r[2] - s[2])];
    if (d < 8 * h || Math.abs(d - e) > 1.2 * h) continue;
    const [np, nq, nr, ns] = [at(a.few.n, i[0]), at(a.few.n, j[0]), at(b.few.n, i[1]), at(b.few.n, j[1])];
    if (Math.abs(dot(np, nq) - dot(nr, ns)) > 0.2) continue;
    const [u, w] = [q.map((x, c) => (x - p[c]) / d), s.map((x, c) => (x - r[c]) / e)];
    if (Math.abs(dot(np, u) - dot(nr, w)) > 0.2 || Math.abs(dot(nq, u) - dot(ns, w)) > 0.2) continue;
    const [A, B] = [frame(p, q, np, nq), frame(r, s, nr, ns)];
    if (!A || !B) continue;
    const R = [];
    for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) R.push(A[0][x] * B[0][y] + A[1][x] * B[1][y] + A[2][x] * B[2][y]);
    if (dot(spin(R, nr), np) < 0.85 || dot(spin(R, ns), nq) < 0.85) continue;
    const c = spin(R, r.map((x, y) => (x + s[y]) / 2));
    tries.push({ R, t: p.map((x, y) => (x + q[y]) / 2 - c[y]) });
  }
  const few = Math.max(1, Math.floor(b.few.p.length / 3 / 300));
  for (const m of tries) m.score = fit(a, b, m, h, few).score;
  return tryOut(a, b, pickOut(b, tries, 0.08 * long, 30), h, long, 6);
}

/** Points spread over a scan, and a way to find the nearest place on it. */
function close(m, count, random) {
  const { v, f } = m;
  const sum = new Float64Array(f.length / 3 + 1);
  for (let t = 0; t < f.length / 3; t++) { const [a, b, c] = [3 * f[3 * t], 3 * f[3 * t + 1], 3 * f[3 * t + 2]]; sum[t + 1] = sum[t] + Math.hypot(...cross([v[b] - v[a], v[b + 1] - v[a + 1], v[b + 2] - v[a + 2]], [v[c] - v[a], v[c + 1] - v[a + 1], v[c + 2] - v[a + 2]])); }
  const face = (t) => { const [a, b, c] = [3 * f[3 * t], 3 * f[3 * t + 1], 3 * f[3 * t + 2]]; const n = cross([v[b] - v[a], v[b + 1] - v[a + 1], v[b + 2] - v[a + 2]], [v[c] - v[a], v[c + 1] - v[a + 1], v[c + 2] - v[a + 2]]); const l = Math.hypot(...n) || 1; return n.map((x) => x / l); };
  const pts = [];
  for (let i = 0; i < count; i++) {
    const x = random() * sum[sum.length - 1];
    let [lo, hi] = [0, sum.length - 2];
    while (lo < hi) { const k = (lo + hi) >> 1; if (sum[k + 1] < x) lo = k + 1; else hi = k; }
    let [p, q] = [random(), random()];
    if (p + q > 1) [p, q] = [1 - p, 1 - q];
    const [a, b, c] = [3 * f[3 * lo], 3 * f[3 * lo + 1], 3 * f[3 * lo + 2]];
    pts.push({ p: [0, 1, 2].map((k) => v[a + k] + p * (v[b + k] - v[a + k]) + q * (v[c + k] - v[a + k])), n: face(lo) });
  }
  return { ...m, pts, face, find: finder(v, f), edge: (t) => [0, 1, 2].some((k) => m.rim.has(f[3 * t + k])) };
}

/** Where some points of one scan land on the others: pairs for `nudge`. */
function touch(all, moves, i, m, others, reach, pts = all[i].pts) {
  const pairs = [];
  for (const j of others) {
    const [to, from] = [follow(back(moves[j]), m), moves[j]];
    for (let c = 0; c < pts.length; c++) {
      const { p, n } = pts[c];
      const x = spin(to.R, p).map((y, k) => y + to.t[k]);
      const hit = all[j].find(...x, reach);
      if (!hit || all[j].edge(hit.t)) continue;
      const f = all[j].face(hit.t);
      if (dot(spin(to.R, n), f) < 0.75) continue;
      pairs.push({ p: spin(from.R, x).map((y, k) => y + from.t[k]), q: spin(from.R, [hit.x, hit.y, hit.z]).map((y, k) => y + from.t[k]), n: spin(from.R, f), d: hit.d, c });
    }
  }
  return pairs;
}
/** The next move after `m`, given those pairs, or null. */
function step(pairs, m, long) {
  if (pairs.length < 30) return null;
  const d = pairs.map((x) => x.d).sort((x, y) => x - y);
  const usual = Math.max(2.5 * d[d.length >> 1], 1e-6 * long);
  for (const x of pairs) x.w = 1 / (1 + (x.d / usual) ** 2);
  const s = nudge(pairs, middle(pairs.flatMap((x) => x.p)), long);
  return s && { ...follow(s, m), by: s.by };
}

/** Puts scan b in one place and fits it to the surfaces there, then says how
 * closely they agree. Places that look alike from afar rarely do up close. */
function inspect(all, moves, b, m, others, h, long, rounds = 14, count = 500) {
  const pts = all[b].pts.slice(0, count);
  let reach = 1.5 * h;
  for (let r = 0; r < rounds; r++) {
    const s = step(touch(all, moves, b, m, others, reach, pts), m, long);
    if (!s) break;
    m = s;
    reach = Math.max(0.35 * h, 0.75 * reach);
    if (s.by < 1e-5 * long && r > 5) break;
  }
  const s = 0.08 * h;
  const near = new Map();
  for (const x of touch(all, moves, b, m, others, 1.5 * h, pts)) near.set(x.c, Math.min(near.get(x.c) ?? Infinity, x.d));
  let fine = 0;
  for (const d of near.values()) fine += Math.exp(-0.5 * (d / s) ** 2);
  return { R: m.R, t: m.t, fine: fine / pts.length, gaps: [...near.values()].sort((x, y) => x - y), of: pts.length };
}

/** The easiest ways for scan b to slide along the others without lifting off them: a
 * piece of a pot goes around its axis, and up it too if it's straight. `loose` is
 * how much it would lift, 0 being not at all, and `by(a)` slides it about a mm. */
function slides(pairs, long) {
  const mid = middle(pairs.flatMap((x) => x.p));
  const J = pairs.map(({ p, n }) => [...cross(p.map((x, k) => (x - mid[k]) / long), n), ...n]);
  const hold = Array.from({ length: 6 }, () => new Float64Array(6));
  for (const j of J) for (let r = 0; r < 6; r++) for (let c = 0; c < 6; c++) hold[r][c] += (j[r] * j[c]) / J.length;
  const out = [];
  for (let n = 0; n < 2; n++) {
    let x = [0.6, 0.5, 0.4, 0.3, 0.25, 0.2];
    let loose = 0;
    for (let round = 0; round < 60; round++) { // whichever way is held the least comes out on top
      const M = hold.map((row, i) => Float64Array.from([...row, x[i]]));
      for (let i = 0; i < 6; i++) M[i][i] += 1e-9;
      const y = solve(M);
      if (!y) return out;
      const l = Math.hypot(...y);
      x = y.map((a) => a / l);
      loose = 1 / l;
    }
    for (let r = 0; r < 6; r++) for (let c = 0; c < 6; c++) hold[r][c] += x[r] * x[c]; // so the next one is another way
    const turn = x.slice(0, 3).map((a) => a / long);
    const shift = x.slice(3);
    const w = Math.hypot(...turn);
    const each = Math.sqrt(pairs.reduce((s, { p }) => s + cross(turn, p.map((a, k) => a - mid[k])).reduce((q, a, k) => q + (a + shift[k]) ** 2, 0), 0) / pairs.length);
    if (w * long < 1e-3) { out.push({ loose, by: (a) => ({ R: STAY.R, t: shift.map((q) => (q * a) / each) }) }); continue; }
    const axis = turn.map((a) => a / w);
    const hub = cross(turn, shift).map((a, k) => mid[k] + a / (w * w)); // it turns around a line through here
    const along = dot(turn, shift) / (w * w);
    out.push({ loose, by: (a) => { const angle = (a / each) * w; const R = around(axis, angle); const s = spin(R, hub); return { R, t: hub.map((q, k) => q - s[k] + axis[k] * along * angle) }; } });
  }
  return out;
}

/** If some other place along a slide does this well, there's no telling which is
 * right. The right one leaves the rest at 0.3 or less, a wrong one hardly ever. */
const RIVAL = 0.35;
/** Under this, a scan can slide along the others while still seeming to fit. */
const LOOSE = 0.004;
const middling = ({ gaps }) => gaps[gaps.length >> 1] ?? Infinity;
/** The ones that lie on enough of the others. Hanging on by a corner is no fit. */
const full = (some) => { const most = Math.max(...some.map((x) => x.gaps.length / x.of)); return some.filter((x) => x.gaps.length / x.of > 0.4 * most); };
/** If scan b could slide from where it fits best, tries places all along the way,
 * and from the next best `ways` too. Only the finest detail tells them apart, so
 * they are graded by how tightly the surfaces lie on each other. Returns the best
 * place, or with `stay` the one it had. If it could slide, `rival` says how nearly some other place does as well,
 * 1 being just as well. */
function slip(all, moves, b, ways, others, h, long, stay = false) {
  const lay = (m, by, rounds = 12, count = 200) => inspect(all, moves, b, by ? follow(by, m) : m, others, h, long, rounds, count);
  const hold = (m) => { const held = touch(all, moves, b, m, others, 1.5 * h, all[b].pts.slice(0, 700)); return held.length > 60 ? { held, two: slides(held, long) } : null; };
  const tight = (some, n) => { // the best few that are really different
    const out = [];
    for (const x of full(some).sort((x, y) => middling(x) - middling(y))) { if (out.length === n) break; if (out.every((o) => gap(all[b], o, x) > 0.02 * long)) out.push(x); }
    return out;
  };
  const start = hold(ways[0]);
  if (!(start?.two[0]?.loose < LOOSE)) return ways[0];
  if (stay) return { ...ways[0], loose: start.two[0].loose, rival: 1 };
  const every = Math.max(1.2 * h, 0.02 * long);
  const list = [];
  for (const m of ways.slice(0, 2)) {
    const { held } = hold(m) || {};
    if (!held) continue;
    list.push(m);
    // A piece of a pot looks much the same turned half round.
    const n = held.reduce((q, x) => q.map((y, k) => y + x.n[k] / held.length), [0, 0, 0]);
    const l = Math.hypot(...n);
    if (l < 0.5) continue;
    const mid = middle(held.flatMap((x) => x.p));
    const R = around(n.map((x) => x / l), Math.PI);
    const s = spin(R, mid);
    list.push(lay(m, { R, t: mid.map((x, k) => x - s[k]) }));
  }
  // All over the surface first, with places near enough together that one of them is
  // close to the right one.
  const steps = (far) => { const out = [0]; for (let a = 0.1; a < far; a += 0.1) out.push(a * long, -a * long); return out; };
  for (const m of [...list]) {
    const [one, two] = hold(m)?.two || [];
    if (!(one?.loose < LOOSE)) continue;
    for (const a of steps(0.55)) for (const c of steps(two?.loose < 2 * LOOSE ? 0.35 : 0)) if (a || c) list.push(lay(m, follow(one.by(a), c ? two.by(c) : STAY)));
  }
  // From there it goes a little further one way and the other, for as long as that helps.
  let best = Infinity;
  const been = new Set();
  for (let round = 0; round < 8; round++) {
    const from = tight(list, round ? 5 : 10);
    if (round > 1 && middling(from[0]) > 0.85 * best) break;
    best = middling(from[0]);
    for (const m of from) {
      if (been.has(m)) continue;
      been.add(m);
      for (const way of hold(m)?.two || []) if (way.loose < 2 * LOOSE) for (const a of round ? [0.4, 1, 2, 4] : [1, 2.5]) list.push(lay(m, way.by(a * every)), lay(m, way.by(-a * every)));
    }
  }
  const good = [ways[0], ...tight(list, 6)].map((x) => lay(x, null, 40, 1000));
  const s = Math.max(2 * Math.min(...full(good).map(middling)), 0.004 * h);
  const snug = (x) => x.gaps.reduce((q, d) => q + Math.exp(-0.5 * (d / s) ** 2), 0) / x.of;
  for (const x of good) x.snug = snug(x);
  const first = good[0];
  const [one, ...rest] = good.sort((x, y) => y.snug - x.snug);
  const far = rest.find((x) => gap(all[b], one, x) > 0.03 * long);
  // Wandering off is only worth it for a place that's clearly better.
  if (first.snug > 0.6 * one.snug && gap(all[b], one, first) > 0.03 * long) return { ...ways[0], loose: start.two[0].loose, rival: 1 };
  return { ...one, score: fit(gather(all, moves, others, h), all[b], one, h).score, loose: start.two[0].loose, rival: far ? far.snug / (one.snug || 1) : 0 };
}

/** Fits every scan closely to all the others at once. */
function tighten(all, moves, fixed, h, long, tell, rounds = 30) {
  let reach = h;
  for (let r = 0; r < rounds; r++) {
    tell(r / rounds);
    let most = 0;
    for (let i = 0; i < all.length; i++) {
      if (!moves[i] || fixed.has(i)) continue;
      const s = step(touch(all, moves, i, moves[i], moves.flatMap((m, j) => (m && j !== i ? [j] : [])), reach), moves[i], long);
      if (!s) continue;
      moves[i] = { R: s.R, t: s.t };
      most = Math.max(most, s.by);
    }
    reach = Math.max(0.35 * h, 0.8 * reach);
    if (most < 1e-5 * long && r > 6) break;
  }
  return moves;
}

/** The few points of every scan that has a place, together. */
function gather(all, moves, placed, h) {
  const [p, n, brink] = [[], [], []];
  for (const i of placed) {
    const { few } = all[i];
    for (let q = 0; q < few.p.length / 3; q++) { p.push(...spin(moves[i].R, at(few.p, q)).map((x, k) => x + moves[i].t[k])); n.push(...spin(moves[i].R, at(few.n, q))); brink.push(all[i].brink[q]); }
  }
  return { few: { p, n }, brink, near: new Nearest(p, h) };
}

/** How much of a scan has to agree, and how closely, before it counts as a match.
 * Scans of different things stay under this. */
const ENOUGH = 0.05;
/** The share of it that has to agree closely to be sure. A look-alike gets to 0.28. */
const CLOSELY = 0.32;

/** Places every scan, one at a time: whichever fits best on everything that has been
 * placed so far, which says more than any one pair does. */
function arrange({ all, near, links, h, long }, n, start, first, known = null, stay = false) {
  const moves = known ? known.slice() : Array(n).fill(null);
  const sure = Array(n).fill(false);
  if (start) first = start.l.i;
  if (!known) moves[first] = STAY;
  sure[first] = true;
  const notes = [];
  let adrift = false; // whether something in place could be elsewhere, so that what's put on it could be too
  const weigh = (b, good, placed) => { // where it goes, or null if it doesn't fit
    const ways = good.filter((m) => m.score > 0.5 * good[0].score).map((m) => ({ ...inspect(near, moves, b, m, placed, h, long), score: m.score })).sort((x, y) => y.fine * y.score - x.fine * x.score);
    const [, two] = ways;
    const one = slip(near, moves, b, ways, placed, h, long, stay);
    const lead = two ? (two.fine * two.score) / (one.fine * one.score || 1) : 0;
    if (one.fine * one.score < (lead > 0.9 ? 2 : 1) * ENOUGH) return null; // twice that if it could as well go elsewhere
    return { ...one, b, lead, slips: one.rival >= RIVAL };
  };
  const put = (one) => {
    if (!one) return false;
    const { b, lead } = one;
    moves[b] = { R: one.R, t: one.t };
    sure[b] = one.score > 0.15 && one.fine > CLOSELY && (one.rival === undefined ? lead < 0.45 : !one.slips && !adrift);
    if (one.slips) adrift = true;
    notes.push({ scan: b, score: one.score, fine: one.fine, lead, rival: one.rival });
    return true;
  };
  if (start) {
    if (!put(weigh(start.l.j, [start.m], [first]))) return { moves, sure, first, notes, laid: [] };
    sure[start.l.j] = start.lead > 0.25 && notes[0].fine > CLOSELY && (notes[0].rival ?? 0) < RIVAL;
  }
  for (;;) {
    const placed = moves.flatMap((m, i) => (m ? [i] : []));
    if (placed.length === n) break;
    const whole = gather(all, moves, placed, h);
    const next = [];
    for (let b = 0; b < n; b++) {
      if (moves[b]) continue;
      const list = links.flatMap(({ i, j, ways }) => (i === b && moves[j] ? ways.map((m) => follow(moves[j], back(m))) : j === b && moves[i] ? ways.map((m) => follow(moves[i], m)) : []));
      const good = tryOut(whole, all[b], list, h, long, 6);
      if (good.length && good[0].score > 0.08) next.push({ b, good, lead: good[0].score - 0.5 * (good[1]?.score ?? 0) });
    }
    // Whatever locks in place goes first, and what could slide waits until there's more
    // to hold it. Finding that out is slow, so it only looks at the two best.
    let one = null;
    let slow = 0;
    for (const { b, good } of next.sort((x, y) => y.lead - x.lead)) {
      if (one && slow > 1) break;
      slow++;
      const o = weigh(b, good, placed);
      if (o && (!one || !o.slips)) one = o;
      if (one && !one.slips) break;
    }
    if (!put(one)) break;
  }
  // How each one lies on all the others, now that everything is there.
  const laid = [];
  const placed = moves.flatMap((m, i) => (m ? [i] : []));
  for (const b of placed) {
    const rest = placed.filter((i) => i !== b);
    if (!rest.length) break;
    laid.push({ ...fit(gather(all, moves, rest, h), all[b], moves[b], h), ...inspect(near, moves, b, moves[b], rest, h, long, 2) });
  }
  return { moves, sure, first, notes, laid };
}

/** The arrangement in which everything agrees best. If some of it can slide, only
 * the tightest one is right, so that decides how close counts as close. */
function winner(tries, h) {
  const s = tries.some((x) => x.notes.some((n) => n.rival !== undefined)) ? Math.min(0.08 * h, Math.max(0.004 * h, 2 * Math.min(...tries.map((x) => middling({ gaps: x.laid.flatMap((l) => l.gaps).sort((p, q) => p - q) }))))) : 0.08 * h;
  const total = (x) => x.laid.reduce((t, l) => t + (l.on - 2 * l.off) * (0.2 + l.gaps.reduce((q, d) => q + Math.exp(-0.5 * (d / s) ** 2), 0) / l.of), 0);
  return tries.reduce((x, y) => (total(y) > total(x) ? y : x));
}

/** Where each scan goes so that they fit together. One of them
 * stays where it is. `moves` is null for a scan that fits nowhere, and `sure`
 * says which ones had only one good place to go. `known` has moves for scans whose
 * place is settled, so only the others are fitted, to them. */
export function align(scans, tell = () => {}, known = null) {
  const random = dice(11);
  const long = Math.max(...scans.map(({ v, f }) => Math.max(...bounds(v, f).size)));
  const sizes = scans.map((m) => area(m.v, m.f)).sort((a, b) => a - b);
  const h = Math.sqrt(sizes[sizes.length >> 1] / 2500);
  const n = scans.length;
  const all = scans.map((m, i) => { tell(0.15 * (i / n)); return ready(m, h); });
  const links = [];
  const many = (n * (n - 1)) / 2;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (known?.[i] && known[j]) continue;
    tell(0.15 + 0.55 * (links.length / many));
    const ways = pair(all[i], all[j], h, long, random);
    links.push({ i, j, ways, good: ways[0]?.score ?? 0, next: ways[1]?.score ?? 0 });
  }
  const near = all.map((m) => close(m, 2500, random));
  const some = { all, near, links, h, long };
  // An early mistake spoils everything after it, so several beginnings get a try,
  // and the arrangement in which everything agrees best wins.
  const starts = links.flatMap((l) => l.ways.slice(0, 2).filter((m) => m.score > 0.08).map((m, k) => ({ l, m, lead: m.score - (k ? 0.5 * l.good : 0.5 * l.next) }))).sort((a, b) => b.lead - a.lead);
  let best = null;
  const tries = [];
  const turns = n === 2 ? 1 : 5;
  const slid = new Set(); // pairs that can slide, which end up in the same place however they begin
  if (known) best = arrange(some, n, null, known.findIndex(Boolean), known);
  else for (let k = 0; k < Math.min(turns, starts.length); k++) {
    tell(0.7 + (0.2 * k) / turns);
    if (slid.size > 1 || slid.has(starts[k].l)) continue;
    const one = arrange(some, n, n === 2 ? null : starts[k], starts[0]?.l.i ?? 0);
    if (one.notes[0]?.rival !== undefined) slid.add(starts[k].l);
    tries.push(one);
    if (one.sure.every(Boolean)) break; // it can't get better than this
  }
  // Sliding can lead astray too, so staying where the shapes match best gets a say.
  if (n > 2 && slid.size) for (const s of starts.slice(0, turns)) tries.push(arrange(some, n, s, 0, null, true));
  if (tries.length) best = winner(tries, h);
  const { moves, sure, first, notes } = best || { moves: scans.map((_, i) => (i ? null : STAY)), sure: scans.map((_, i) => !i), first: 0, notes: [] };
  tighten(near, moves, known ? new Set(known.flatMap((m, i) => (m ? [i] : []))) : new Set([first]), h, long, (x) => tell(0.9 + 0.1 * x));
  // How much they still disagree where they lie over each other.
  const d = [];
  moves.forEach((m, i) => { if (m) for (const x of touch(near, moves, i, m, moves.flatMap((o, j) => (o && j !== i ? [j] : [])), h)) d.push(x.d); });
  d.sort((x, y) => x - y);
  return { moves, sure, first, notes, typical: d[d.length >> 1] ?? 0, off: d[Math.floor(0.8 * d.length)] ?? 0 };
}

/** The turn and shift that bring points closest to where they should be. `pairs`
 * holds [where, point]. Null if they are nearly in a line, since a scan could then
 * still spin around it. (Horn's method.) */
export function meet(pairs) {
  const mids = [0, 1].map((s) => middle(pairs.flatMap((x) => x[s])));
  const S = Array(9).fill(0);
  for (const [q, p] of pairs) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) S[3 * r + c] += (p[r] - mids[1][r]) * (q[c] - mids[0][c]);
  for (const s of [0, 1]) { // how far they reach to the side of the longest line between two of them
    const pts = pairs.map((x) => x[s]);
    let [long, u, o] = [0, null, null];
    for (const a of pts) for (const b of pts) { const d = a.map((x, k) => x - b[k]); const l = Math.hypot(...d); if (l > long) [long, u, o] = [l, d.map((x) => x / l), b]; }
    if (!long || Math.max(...pts.map((p) => Math.hypot(...cross(p.map((x, k) => x - o[k]), u)))) < 0.05 * long) return null;
  }
  const [xx, xy, xz, yx, yy, yz, zx, zy, zz] = S;
  let A = [[xx + yy + zz, yz - zy, zx - xz, xy - yx], [yz - zy, xx - yy - zz, xy + yx, zx + xz], [zx - xz, xy + yx, yy - xx - zz, yz + zy], [xy - yx, zx + xz, yz + zy, zz - xx - yy]];
  let V = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
  for (let round = 0; round < 50; round++) { // Jacobi: turn it until only the diagonal is left
    let most = 0;
    for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
      if (!A[i][j]) continue;
      most = Math.max(most, Math.abs(A[i][j]) / (Math.abs(A[i][i]) + Math.abs(A[j][j]) + 1e-300));
      const a = 0.5 * Math.atan2(2 * A[i][j], A[i][i] - A[j][j]);
      const [c, s] = [Math.cos(a), Math.sin(a)];
      const turn = (M) => M.map((row) => row.map((x, k) => (k === i ? c * x + s * row[j] : k === j ? c * row[j] - s * row[i] : x)));
      const flip = (M) => M[0].map((_, k) => M.map((row) => row[k]));
      A = flip(turn(flip(turn(A))));
      V = turn(V);
    }
    if (most < 1e-15) break;
  }
  const best = [0, 1, 2, 3].reduce((a, b) => (A[b][b] > A[a][a] ? b : a));
  const [w, x, y, z] = V.map((row) => row[best]);
  const R = [w * w + x * x - y * y - z * z, 2 * (x * y - w * z), 2 * (x * z + w * y), 2 * (x * y + w * z), w * w - x * x + y * y - z * z, 2 * (y * z - w * x), 2 * (x * z - w * y), 2 * (y * z + w * x), w * w - x * x - y * y + z * z];
  const s = spin(R, mids[1]);
  return { R, t: mids[0].map((a, k) => a - s[k]) };
}

/** How far each point is from where it should be, after a move. */
export const misses = (pairs, { R, t }) => pairs.map(([q, p]) => Math.hypot(...spin(R, p).map((x, k) => x + t[k] - q[k])));
const usual = (d) => Math.sqrt(d.reduce((s, x) => s + x * x, 0) / d.length);

/** Places scan b on the ones that have a move already, starting from pairs of
 * matching points: [a place among the others, a place on b]. The others stay where
 * they are. Null if the points are nearly in a line. `misses` says how far apart
 * each pair was at best, and `fitted` if the surfaces settled it from there. */
export function place(scans, moves, b, pairs) {
  const m = meet(pairs);
  if (!m) return null;
  const off = misses(pairs, m);
  const random = dice(11);
  const others = moves.flatMap((x, i) => (x && i !== b ? [i] : []));
  const sizes = scans.map((s) => area(s.v, s.f)).sort((x, y) => x - y);
  const h = Math.sqrt(sizes[sizes.length >> 1] / 2500);
  const all = scans.map((s, i) => (i === b || others.includes(i) ? ready(s, h, false) : null));
  const long = Math.max(...bounds(scans[b].v, scans[b].f).size);
  const whole = gather(all, moves, others, h);
  const near = all.map((s, i) => s && close(s, i === b ? 20000 : 1, random));
  // Clicks are a little off, so the surfaces have the last word, but they may only
  // slide as far as the clicks could have been wrong. They can stop too early in a
  // rut, so it starts from a few places around there too.
  const slack = 1.5 * usual(off) + 1.5 * h;
  const lap = new Set(touch(near, moves, b, m, others, 2 * h + usual(off)).map((x) => x.c));
  const spread = near[b].pts;
  near[b].pts = spread.filter((_, c) => lap.has(c)).slice(0, 1500);
  if (near[b].pts.length < 60) near[b].pts = spread.slice(0, 1500);
  const grade = (s) => ({ ...s, grade: s.fine - 0.5 * fit(whole, all[b], s, h).off });
  const hub = middle(pairs.flatMap((x) => x[0]));
  const wide = Math.max(...pairs.map(([q]) => Math.hypot(...q.map((x, k) => x - hub[k]))));
  const jog = () => {
    const by = 2 * (usual(off) + 0.5 * h);
    const some = [0, 1, 2].map(() => random() - 0.5);
    const l = Math.hypot(...some) || 1;
    const R = around(some.map((x) => x / l), ((random() - 0.5) * by) / wide);
    const o = spin(R, hub);
    return follow({ R, t: hub.map((x, k) => x - o[k] + (random() - 0.5) * by) }, m);
  };
  const tries = [m, settle(whole, all[b], m, h, long), ...Array.from({ length: 6 }, jog)]
    .map((from) => grade(inspect(near, moves, b, from, others, h, long, 20, 1500)))
    .map((s) => ({ ...s, miss: usual(misses(pairs, s)) })).filter((s) => s.fine > 0.1 && s.miss < slack);
  // Where the shape could slide, many places fit as well, and the clicks decide.
  const top = Math.max(...tries.map((s) => s.grade));
  const best = tries.filter((s) => s.grade > top - 0.1).sort((x, y) => x.miss - y.miss)[0] || m;
  near[b].pts = spread.slice(0, 2500);
  const d = touch(near, moves, b, best, others, h).map((x) => x.d).sort((x, y) => x - y);
  return { move: { R: best.R, t: best.t }, misses: off, fitted: best !== m, fine: best.fine ?? 0, typical: d[d.length >> 1] ?? 0, off: d[Math.floor(0.8 * d.length)] ?? 0 };
}
