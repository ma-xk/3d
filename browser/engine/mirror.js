// Finds out whether a scan is the same on both sides, and if so fills what is
// missing on one side with a copy of the other.
import { finder } from './hollow.js';
import { Edges, bounds, dot, keepFaces, len, next, normal, shells } from './mesh.js';
import { spread } from './repair.js';

const MISS = 0.006; // how badly the two sides may match on average, as a share of its length

const dice = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

/** Points spread evenly over the surface, each with the way the surface faces. */
function sprinkle(v, f, N, area, count, seed = 7) {
  const random = dice(seed);
  const nt = f.length / 3;
  const sum = new Float64Array(nt + 1);
  for (let t = 0; t < nt; t++) sum[t + 1] = sum[t] + area[t];
  return Array.from({ length: count }, () => {
    const x = random() * sum[nt];
    let [lo, hi] = [0, nt - 1];
    while (lo < hi) { const m = (lo + hi) >> 1; if (sum[m + 1] < x) lo = m + 1; else hi = m; }
    let [p, q] = [random(), random()];
    if (p + q > 1) [p, q] = [1 - p, 1 - q];
    const [a, b, c] = [3 * f[3 * lo], 3 * f[3 * lo + 1], 3 * f[3 * lo + 2]];
    return { p: [0, 1, 2].map((k) => v[a + k] + p * (v[b + k] - v[a + k]) + q * (v[c + k] - v[a + k])), n: [N[3 * lo], N[3 * lo + 1], N[3 * lo + 2]] };
  });
}

const flip = (p, m, c) => { const s = 2 * (dot(p, m) - c); return [p[0] - s * m[0], p[1] - s * m[1], p[2] - s * m[2]]; };
const turn = (n, m) => flip(n, m, 0);
const unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((x) => x / l); };

/** Three equations in three unknowns. */
function solve(A, b) {
  const M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < 3; i++) {
    let p = i;
    for (let r = i + 1; r < 3; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    [M[i], M[p]] = [M[p], M[i]];
    if (Math.abs(M[i][i]) < 1e-12) return null;
    for (let r = 0; r < 3; r++) if (r !== i) { const s = M[r][i] / M[i][i]; for (let k = i; k < 4; k++) M[r][k] -= s * M[i][k]; }
  }
  return M.map((r, i) => r[3] / r[i]);
}

/** The plane the scan is mirrored in that would fill the most of its holes, or
 * null. `rim` holds the points around the holes to fill. */
export function findMirror(v, f, rim) {
  const nt = f.length / 3;
  const { lo, size } = bounds(v, f);
  const long = Math.max(...size);
  const mid = size.map((s, k) => lo[k] + s / 2);
  const N = new Float64Array(3 * nt);
  const area = new Float64Array(nt);
  for (let t = 0; t < nt; t++) {
    const [a, b, c] = [3 * f[3 * t], 3 * f[3 * t + 1], 3 * f[3 * t + 2]];
    const [ux, uy, uz, wx, wy, wz] = [v[b] - v[a], v[b + 1] - v[a + 1], v[b + 2] - v[a + 2], v[c] - v[a], v[c + 1] - v[a + 1], v[c + 2] - v[a + 2]];
    const n = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
    const l = Math.hypot(...n) || 1;
    area[t] = l / 2;
    for (let k = 0; k < 3; k++) N[3 * t + k] = n[k] / l;
  }
  const pts = sprinkle(v, f, N, area, 700);
  for (const x of pts) x.p = x.p.map((y, k) => y - mid[k]);
  // Any two points that could be each other's image vote for the plane between them.
  const votes = new Map();
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
    const d = pts[j].p.map((x, k) => x - pts[i].p[k]);
    const l = Math.hypot(...d);
    if (l < 0.12 * long) continue;
    let m = d.map((x) => x / l);
    if (dot(turn(pts[i].n, m), pts[j].n) < 0.97) continue;
    let c = (dot(m, pts[i].p) + dot(m, pts[j].p)) / 2;
    if (m[2] < -1e-9 || (Math.abs(m[2]) <= 1e-9 && m[1] < 0)) { m = m.map((x) => -x); c = -c; }
    const k = `${Math.round(9 * m[0])},${Math.round(9 * m[1])},${Math.round(9 * m[2])},${Math.round((c / long) * 40)}`;
    const w = votes.get(k) || { n: 0, m: [0, 0, 0], c: 0 };
    w.n++;
    for (let q = 0; q < 3; q++) w.m[q] += m[q];
    w.c += c;
    votes.set(k, w);
  }
  const top = [...votes.values()].sort((a, b) => b.n - a.n).slice(0, 300).map((w) => ({ m: unit(w.m), c: w.c / w.n }));
  const find = finder(v, f);
  const look = (list, m, c, reach) => list.map((x) => {
    const p = flip(x.p, m, c);
    const [a, b, d] = turn(x.n, m);
    // Only what faces the same way counts: the back of a thin wall is no match for its front.
    const q = find(p[0] + mid[0], p[1] + mid[1], p[2] + mid[2], reach, (t) => N[3 * t] * a + N[3 * t + 1] * b + N[3 * t + 2] * d > 0.3);
    if (!q) return { p, far: true };
    const edge = [0, 1, 2].filter((k) => rim.has(f[3 * q.t + k])).length > 1;
    return { p, q: [q.x - mid[0], q.y - mid[1], q.z - mid[2]], d: q.d, n: [N[3 * q.t], N[3 * q.t + 1], N[3 * q.t + 2]], same: dot(turn(x.n, m), [N[3 * q.t], N[3 * q.t + 1], N[3 * q.t + 2]]), edge, x };
  });
  const grade = (list, m, c) => {
    let [match, gap, wrong, off] = [0, 0, 0, 0];
    for (const r of look(list, m, c, 0.5 * long)) if (!r.far && r.edge && r.d > 0.004 * long) gap++; else if (!r.far && r.d < 0.012 * long && r.same > 0.7) match++; else { wrong++; off += r.far ? 0.05 : Math.min(0.05, r.d / long); }
    return { match: match / list.length, gap: gap / list.length, wrong: wrong / list.length, off: off / (list.length * (1 - gap / list.length) || 1) };
  };
  const few = pts.slice(0, 120);
  const good = [];
  const better = [];
  for (const { m, c } of top) {
    const g = grade(few, m, c);
    if (g.match > 0.25 && g.wrong < 0.4) better.push({ m, c, g, s: g.match + 3 * g.gap - 2 * g.wrong });
  }
  better.sort((a, b) => b.s - a.s);
  for (let { m, c } of better.slice(0, 14)) {
    for (let round = 0; round < 10; round++) { // slide the plane to where the two sides meet best
      const reach = (round < 4 ? 0.04 : 0.015) * long;
      const [u, w] = Math.abs(m[2]) < 0.9 ? [unit([-m[1], m[0], 0])] : [[1, 0, 0]].map((a) => unit(a.map((x, k) => x - dot(a, m) * m[k])));
      const e = w || [m[1] * u[2] - m[2] * u[1], m[2] * u[0] - m[0] * u[2], m[0] * u[1] - m[1] * u[0]];
      const A = [[1e-9, 0, 0], [0, 1e-9, 0], [0, 0, 1e-9]];
      const b = [0, 0, 0];
      for (const r of look(pts.slice(0, 400), m, c, reach)) {
        if (r.far || r.edge || r.same < 0.6) continue;
        const off = (dot(r.n, r.p) - dot(r.n, r.q)) / long; // in lengths of the model, so that its units don't matter
        const h = (dot(r.x.p, m) - c) / long;
        const [pu, pe] = [dot(r.x.p, u) / long, dot(r.x.p, e) / long];
        const nm = dot(r.n, m);
        const J = [-2 * (pu * nm + h * dot(r.n, u)), -2 * (pe * nm + h * dot(r.n, e)), 2 * nm];
        for (let i = 0; i < 3; i++) { b[i] -= J[i] * off; for (let k = 0; k < 3; k++) A[i][k] += J[i] * J[k]; }
      }
      const s = solve(A, b);
      if (!s) break;
      const most = 0.1;
      const by = Math.min(1, most / (Math.hypot(s[0], s[1]) || 1));
      const M = m.map((x, k) => x + by * (s[0] * u[k] + s[1] * e[k]));
      const l = Math.hypot(...M);
      m = M.map((x) => x / l);
      c = (c + by * s[2] * long) / l;
      if (Math.hypot(s[0], s[1]) < 1e-5 && Math.abs(s[2]) < 1e-5) break;
    }
    const g = grade(pts, m, c);
    // A plane that throws most of the copy off into empty space proves nothing.
    if (g.match < 0.4 || g.match < 1.5 * g.gap || g.off > MISS || g.gap < 0.02) continue;
    good.push({ m, c, ...g });
  }
  // Of the planes that match about as well as any, the one that fills the most.
  const least = Math.min(...good.map((g) => g.off));
  const best = good.filter((g) => g.off <= 1.3 * least + 0.0007).sort((a, b) => b.gap - a.gap)[0];
  return best && { m: best.m, c: best.c + dot(best.m, mid), match: best.match, gap: best.gap, wrong: best.wrong };
}

/** The way each triangle faces, or each point. */
function facings(v, f, points = false) {
  const N = new Float64Array(points ? v.length : f.length);
  for (let t = 0; t < f.length; t += 3) {
    const [a, b, c] = [3 * f[t], 3 * f[t + 1], 3 * f[t + 2]];
    const [ux, uy, uz, wx, wy, wz] = [v[b] - v[a], v[b + 1] - v[a + 1], v[b + 2] - v[a + 2], v[c] - v[a], v[c + 1] - v[a + 1], v[c + 2] - v[a + 2]];
    const n = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
    for (const p of points ? [a, b, c] : [t]) for (let k = 0; k < 3; k++) N[p + k] += n[k];
  }
  for (let i = 0; i < N.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; for (let k = 0; k < 3; k++) N[i + k] /= l; }
  return N;
}

/** Adds what the holes are missing, copied from the other side. `loops` holds the
 * points around each hole. */
export function mirrorPatch(v, f, loops) {
  const rim = new Set(loops.flat());
  const nv = v.length / 3;
  const long = Math.max(...bounds(v, f).size);
  const plane = findMirror(v, f, rim);
  if (!plane) return null;
  const { m, c } = plane;
  const w = new Float64Array(v.length);
  for (let i = 0; i < v.length; i += 3) { const p = flip([v[i], v[i + 1], v[i + 2]], m, c); for (let k = 0; k < 3; k++) w[i + k] = Math.fround(p[k]); }
  const g = new Uint32Array(f.length);
  for (let t = 0; t < f.length; t += 3) { g[t] = f[t]; g[t + 1] = f[t + 2]; g[t + 2] = f[t + 1]; }
  const find = finder(v, f);
  const loop = new Map(); // which hole each rim point is on
  loops.forEach((ids, l) => ids.forEach((a) => loop.set(a, l)));
  const nt = f.length / 3;
  const N = facings(v, f);
  const M = facings(w, g, true);
  const drop = new Uint8Array(nt);
  // Only what lies past the edge of a hole is missing. Everything else is there already.
  const at = new Map();
  const beside = new Map(); // the hole each copied point falls into
  const to = new Map(); // from each copied point to the scan itself
  const past = (a) => {
    if (at.has(a)) return at.get(a);
    const q = find(w[3 * a], w[3 * a + 1], w[3 * a + 2], 0.5 * long, (t) => N[3 * t] * M[3 * a] + N[3 * t + 1] * M[3 * a + 1] + N[3 * t + 2] * M[3 * a + 2] > 0.3);
    if (q) to.set(a, [q.x - w[3 * a], q.y - w[3 * a + 1], q.z - w[3 * a + 2], q.d]);
    const yes = q && q.d > 0.002 * long && [0, 1, 2].filter((k) => rim.has(f[3 * q.t + k])).length > 1;
    if (yes) beside.set(a, loop.get([f[3 * q.t], f[3 * q.t + 1], f[3 * q.t + 2]].find((x) => loop.has(x))));
    at.set(a, yes);
    return yes;
  };
  for (let t = 0; t < nt; t++) if (![0, 1, 2].every((k) => past(g[3 * t + k]))) drop[t] = 1;
  const near = spread(g, nv, drop); // leave a little room to stitch
  let add = keepFaces(g, (t) => !near[t]);
  if (!add.length) return null;
  const parts = shells(add, nv);
  const box = Array.from({ length: parts.n }, () => [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
  for (let h = 0; h < add.length; h++) { const b = box[parts.of[(h / 3) | 0]]; for (let k = 0; k < 3; k++) { const x = w[3 * add[h] + k]; b[k] = Math.min(b[k], x); b[k + 3] = Math.max(b[k + 3], x); } }
  const big = box.map((b) => Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) > 0.08 * long); // the usual patches do well on small holes
  add = keepFaces(add, (t) => big[parts.of[t]]);
  // A copy that covers little of its hole isn't what is missing. The open underside
  // of a ragged scan of the ground mirrors onto itself, give or take some crumbs.
  const into = new Float64Array(loops.length);
  for (let t = 0; t < add.length; t += 3) into[beside.get(add[t])] += len(normal(w, add[t], add[t + 1], add[t + 2])) / 2;
  const wide = loops.map((ids) => { const s = [0, 0, 0]; for (let i = 1; i + 1 < ids.length; i++) { const n = normal(v, ids[0], ids[i], ids[i + 1]); for (let k = 0; k < 3; k++) s[k] += n[k] / 2; } return len(s); });
  add = keepFaces(add, (t) => into[beside.get(add[3 * t])] > 0.25 * wide[beside.get(add[3 * t])]);
  if (!add.length) return null;
  // The two sides are never quite the same. Ease the copy over so that its edge
  // meets the scan, and less and less further in.
  const mine = new Set(add);
  let seam = [];
  let ring = mine;
  for (let k = 0; k < 3; k++) {
    const more = new Set();
    for (let t = 0; t < g.length; t += 3) if (ring.has(g[t]) || ring.has(g[t + 1]) || ring.has(g[t + 2])) for (let q = 0; q < 3; q++) if (!ring.has(g[t + q])) more.add(g[t + q]);
    for (const a of more) if (at.get(a) === false && to.has(a) && to.get(a)[3] < 0.05 * long) seam.push(a);
    ring = new Set([...ring, ...more]);
  }
  if (seam.length > 500) { const s = seam.length / 500; seam = Array.from({ length: 500 }, (_, i) => seam[Math.floor(i * s)]); }
  const moved = new Map();
  for (const a of seam.length ? mine : []) {
    let [all, x, y, z, least] = [0, 0, 0, 0, Infinity];
    for (const s of seam) {
      const d = (w[3 * a] - w[3 * s]) ** 2 + (w[3 * a + 1] - w[3 * s + 1]) ** 2 + (w[3 * a + 2] - w[3 * s + 2]) ** 2;
      const k = 1 / (d + 1e-6 * long * long);
      const q = to.get(s);
      all += k; x += k * q[0]; y += k * q[1]; z += k * q[2];
      if (d < least) least = d;
    }
    const fade = Math.exp(-least / (0.12 * long) ** 2) / all;
    moved.set(a, [x * fade, y * fade, z * fade]);
  }
  for (const [a, d] of moved) for (let k = 0; k < 3; k++) w[3 * a + k] = Math.fround(w[3 * a + k] + d[k]);
  const V = new Float64Array(2 * v.length);
  V.set(v);
  V.set(w, v.length);
  const F = new Uint32Array(f.length + add.length);
  F.set(f);
  F.set(add.map((a) => a + nv), f.length);
  const edges = new Edges(F, 2 * nv);
  const extra = new Set();
  for (const h of edges.rims()) if (h >= f.length) extra.add(F[h]).add(F[next(h)]);
  return { v: V, f: F, rim: extra, from: f.length / 3, plane };
}
