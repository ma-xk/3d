// Turning a scan upright, slicing off its floor and closing the slice flat.
import { Edges, cross, dot, len, next } from './mesh.js';
import { refine, rimLoops } from './fill.js';

export const ON = 0.002; // mm; how near the slice a point must be to count as on it

/** The points turned so that `up` points up, or turned back again. */
export function turnUp(v, up, back = false) {
  const l = len(up);
  const u = up.map((x) => x / l);
  if (u[2] === 1) return v;
  let R;
  if (u[2] < -0.999999) R = [[1, 0, 0], [0, -1, 0], [0, 0, -1]];
  else {
    const [x, y, z] = u;
    const k = 1 / (1 + z);
    R = [[1 - x * x * k, -x * y * k, -x], [-x * y * k, 1 - y * y * k, -y], [x, y, z]];
  }
  if (back) R = R.map((_, i) => R.map((row) => row[i]));
  const out = new Float64Array(v.length);
  for (let i = 0; i < v.length; i += 3) for (let k = 0; k < 3; k++) out[i + k] = R[k][0] * v[i] + R[k][1] * v[i + 1] + R[k][2] * v[i + 2];
  return out;
}

/** Keeps the part of a surface where the points' `high` is zero or more, cutting
 * triangles where it changes sign. The cut is left open. */
export function clip(v, f, high) {
  const extra = [];
  const made = new Map();
  const base = v.length / 3;
  const above = (a) => high[a] >= 0;
  const between = (a, b) => { // always worked out from the lower number, so neighbors get the same point
    if (a > b) [a, b] = [b, a];
    if (high[a] === 0) return a;
    if (high[b] === 0) return b;
    const key = a * 67108864 + b;
    if (!made.has(key)) {
      const s = -high[a] / (high[b] - high[a]);
      made.set(key, base + extra.length / 3);
      for (let k = 0; k < 3; k++) extra.push(v[3 * a + k] + s * (v[3 * b + k] - v[3 * a + k]));
    }
    return made.get(key);
  };
  const out = [];
  let removed = 0;
  const add = (a, b, c) => { if (a !== b && b !== c && c !== a) out.push(a, b, c); };
  for (let i = 0; i < f.length; i += 3) {
    const t = [f[i], f[i + 1], f[i + 2]];
    const n = t.filter(above).length;
    if (n === 3) { out.push(...t); continue; }
    removed++;
    if (!n) continue;
    const k = t.findIndex((a, j) => above(a) === (n === 1) && (n === 1 || !above(t[j])));
    const [a, b, c] = [t[k], t[(k + 1) % 3], t[(k + 2) % 3]];
    const [ab, ca] = [between(a, b), between(a, c)];
    if (n === 1) add(a, ab, ca); // the corner stays
    else { add(ab, b, c); add(ab, c, ca); } // the corner goes
  }
  const w = new Float64Array(v.length + extra.length);
  w.set(v);
  w.set(extra, v.length);
  return { v: w, f: Uint32Array.from(out), removed };
}

/** Keeps what is above z = h. The slice is left open. */
export function slice(v, f, h) {
  const r = clip(v, f, Float64Array.from({ length: v.length / 3 }, (_, a) => v[3 * a + 2] - h));
  for (let i = v.length + 2; i < r.v.length; i += 3) r.v[i] = h;
  return r;
}

const area2 = (P, r) => { let s = 0; for (let i = 0; i < r.length; i++) { const a = r[i]; const b = r[(i + 1) % r.length]; s += P[a][0] * P[b][1] - P[b][0] * P[a][1]; } return s; };
const side = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
function within(P, ring, p) {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = [P[ring[i]], P[ring[j]]];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) odd = !odd;
  }
  return odd;
}

/** Joins the holes in an outline to it, so that one loop remains. */
function bridge(P, outer, holes) {
  let ring = outer;
  const right = (r) => r.reduce((m, a, i) => (P[a][0] > P[r[m]][0] ? i : m), 0);
  for (const { r, k } of holes.map((r) => ({ r, k: right(r) })).sort((a, b) => P[b.r[b.k]][0] - P[a.r[a.k]][0])) {
    const from = P[r[k]];
    const clear = (a) => {
      const to = P[a];
      const hits = (q) => q.some((x, i) => {
        const y = q[(i + 1) % q.length];
        if (x === a || y === a || x === r[k] || y === r[k]) return false;
        return side(from, to, P[x]) > 0 !== side(from, to, P[y]) > 0 && side(P[x], P[y], from) > 0 !== side(P[x], P[y], to) > 0;
      });
      return !hits(ring) && !holes.some(hits);
    };
    const near = ring.map((a, i) => [Math.hypot(P[a][0] - from[0], P[a][1] - from[1]), i]).sort((a, b) => a[0] - b[0]);
    const to = near.slice(0, 400).find(([, i]) => {
      const [a, b, c] = [P[ring[(i + ring.length - 1) % ring.length]], P[ring[i]], P[ring[(i + 1) % ring.length]]];
      const [s, t] = [side(a, b, from) > 0, side(b, c, from) > 0];
      return (side(a, b, c) >= 0 ? s && t : s || t) && clear(ring[i]);
    });
    if (!to) return null;
    ring = [...ring.slice(0, to[1] + 1), ...r.slice(k), ...r.slice(0, k + 1), ...ring.slice(to[1])];
  }
  return ring;
}

/** Cuts a flat loop into triangles that use every one of its points. */
function ears(P, ring) {
  const n = ring.length;
  const before = Int32Array.from({ length: n }, (_, i) => (i + n - 1) % n);
  const after = Int32Array.from({ length: n }, (_, i) => (i + 1) % n);
  const at = (i) => P[ring[i]];
  const alive = new Uint8Array(n).fill(1);
  const score = new Float64Array(n);
  const rate = (i) => {
    const [a, b, c] = [at(before[i]), at(i), at(after[i])];
    const s = side(a, b, c);
    const long = Math.max((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2, (c[0] - b[0]) ** 2 + (c[1] - b[1]) ** 2, (a[0] - c[0]) ** 2 + (a[1] - c[1]) ** 2);
    if (!(s > 1e-9 * long)) return 0;
    const [ra, rc] = [ring[before[i]], ring[after[i]]];
    const e = -1e-12 * long;
    for (let j = after[after[i]]; j !== before[i]; j = after[j]) {
      if (ring[j] === ra || ring[j] === rc || ring[j] === ring[i]) continue;
      const p = at(j);
      if (side(a, b, p) >= e && side(b, c, p) >= e && side(c, a, p) >= e) return 0;
    }
    return s / long;
  };
  for (let i = 0; i < n; i++) score[i] = rate(i);
  const out = [];
  for (let left = n; left > 3; left--) {
    let best = -1;
    for (let i = 0; i < n; i++) if (alive[i] && score[i] > 0 && (best < 0 || score[i] > score[best])) best = i;
    if (best < 0) return null;
    const [a, c] = [before[best], after[best]];
    out.push([ring[a], ring[best], ring[c]]);
    alive[best] = 0;
    after[a] = c;
    before[c] = a;
    score[a] = rate(a);
    score[c] = rate(c);
  }
  const i = alive.indexOf(1);
  if (!(side(at(before[i]), at(i), at(after[i])) > 0)) return null;
  out.push([ring[before[i]], ring[i], ring[after[i]]]);
  return out;
}

/** Closes the slice at z = h with a flat base, going around anything hollow.
 * Where a hole in the wall reaches the slice, the base runs straight across. */
export function flatBase(v, f, h) {
  const edges = new Edges(f, v.length / 3);
  const flat = (a) => Math.abs(v[3 * a + 2] - h) <= ON;
  const ids = [];
  const P = [];
  let rings = [];
  for (const loop of rimLoops(f, edges.rims())) {
    const on = loop.map((q) => f[q]).filter(flat).reverse(); // the base runs against the rim
    if (on.length < 3 || !loop.some((q) => flat(f[q]) && flat(f[next(q)]))) continue;
    const r = on.map((a) => { ids.push(a); P.push([v[3 * a], -v[3 * a + 1]]); return P.length - 1; }); // seen from below
    const s = area2(P, r);
    if (Math.abs(s) > 1e-9) rings.push({ r, s });
  }
  if (!rings.length) return { v, f, added: 0, area: 0, open: false };
  rings = rings.sort((a, b) => Math.abs(b.s) - Math.abs(a.s));
  rings.forEach((x, i) => { x.over = rings.slice(0, i).filter((o) => within(P, o.r, P[x.r[0]])); x.depth = x.over.length; });
  const extra = [];
  const faces = [];
  let area = 0;
  let open = false;
  for (const outer of rings.filter((x) => x.depth % 2 === 0)) {
    const holes = rings.filter((x) => x.depth === outer.depth + 1 && x.over.includes(outer));
    const turned = outer.s < 0;
    const ring = bridge(P, turned ? [...outer.r].reverse() : outer.r, holes.map((x) => (x.s > 0 ? [...x.r].reverse() : x.r)));
    const tris = ring && ears(P, ring);
    if (!tris) { open = true; continue; }
    // Even the triangles out, as for any other patch.
    const own = [...new Set(ring)];
    const small = new Map(own.map((a, i) => [a, i]));
    const pts = new Float64Array(own.flatMap((a) => [v[3 * ids[a]], v[3 * ids[a] + 1], h]));
    const size = new Float64Array(own.length);
    for (const { r } of [outer, ...holes]) r.forEach((a, i) => { const gap = (b) => Math.hypot(P[a][0] - P[b][0], P[a][1] - P[b][1]); size[small.get(a)] = (gap(r[(i + 1) % r.length]) + gap(r[(i + r.length - 1) % r.length])) / 2; });
    const fine = refine(pts, own.length, tris.map((t) => t.map((a) => small.get(a))), (a, b) => edges.has(ids[own[a]], ids[own[b]]), size, false);
    const start = v.length / 3 + extra.length / 3 - own.length;
    for (let i = 3 * own.length; i < fine.pts.length; i++) extra.push(i % 3 === 2 ? h : fine.pts[i]);
    for (const t of fine.tris) {
      const q = turned ? [t[0], t[2], t[1]] : t;
      for (const a of q) faces.push(a < own.length ? ids[own[a]] : start + a);
      const [a, b, c] = t.map((x) => [fine.pts[3 * x], fine.pts[3 * x + 1], h]);
      area += len(cross([b[0] - a[0], b[1] - a[1], 0], [c[0] - a[0], c[1] - a[1], 0])) / 2;
    }
  }
  const w = new Float64Array(v.length + extra.length);
  w.set(v);
  w.set(extra, v.length);
  const g = new Uint32Array(f.length + faces.length);
  g.set(f);
  g.set(faces, f.length);
  return { v: w, f: g, added: faces.length / 3, area, open };
}

/** True if a flat loop crosses itself. */
function knotted(P) {
  const n = P.length;
  const order = P.map((_, i) => i);
  const [lo, hi] = [Math.min, Math.max].map((m) => P.map((p, i) => m(p[0], P[(i + 1) % n][0])));
  order.sort((a, b) => lo[a] - lo[b]);
  for (let x = 0; x < n; x++) {
    const i = order[x];
    const [a, b] = [P[i], P[(i + 1) % n]];
    for (let y = x + 1; y < n && lo[order[y]] <= hi[i]; y++) {
      const j = order[y];
      if ((i + 1) % n === j || (j + 1) % n === i) continue;
      const [c, d] = [P[j], P[(j + 1) % n]];
      if (side(a, b, c) > 0 !== side(a, b, d) > 0 && side(c, d, a) > 0 !== side(c, d, b) > 0) return true;
    }
  }
  return false;
}

/** Closes an open underside with walls straight down from its rim and a flat
 * base. `ring` runs the way the new surface should. Null if that can't be done.
 * With `rough` the base keeps the outline of a ragged rim, folds and all, for
 * someone who will wrap the result in a new surface anyway. */
export function box(v, ring, rough = false) {
  const n = ring.length;
  const at = (a) => [v[3 * a], v[3 * a + 1], v[3 * a + 2]];
  const N = [0, 0, 0];
  for (let i = 0; i < n; i++) { const [a, b] = [at(ring[i]), at(ring[(i + 1) % n])]; const c = cross(a, b); for (let k = 0; k < 3; k++) N[k] += c[k]; }
  const l = len(N);
  if (!l) return null;
  const down = N.map((x) => x / l);
  const c = cross(down, Math.abs(down[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0]);
  const u = c.map((x) => x / len(c));
  const w = cross(down, u);
  const deep = (p) => dot(p, down);
  let P = ring.map((a) => { const p = at(a); return [dot(p, u), dot(p, w)]; });
  const wide = Math.hypot(...[0, 1].map((k) => Math.max(...P.map((p) => p[k])) - Math.min(...P.map((p) => p[k]))));
  // A ragged rim can fold over itself. Evening it out undoes that, as long as it still covers the opening.
  const all = P.map((_, i) => i);
  const whole = area2(P, all);
  const real = P;
  for (let more = 1; knotted(P); more *= 2) {
    for (let k = 0; k < more; k++) P = P.map((p, i) => { const [a, b] = [P[(i + n - 1) % n], P[(i + 1) % n]]; return [p[0] / 2 + (a[0] + b[0]) / 4, p[1] / 2 + (a[1] + b[1]) / 4]; });
    if (area2(P, all) < (rough ? 0.5 : 0.85) * whole) return null;
  }
  // Go below everything that hangs over the base.
  let floor = Math.max(...ring.map((a) => deep(at(a))));
  const [x0, x1, y0, y1] = [[0, Math.min], [0, Math.max], [1, Math.min], [1, Math.max]].map(([k, m]) => m(...P.map((p) => p[k])));
  for (let a = 0; a < v.length / 3; a++) { const p = at(a); const d = deep(p); if (d <= floor) continue; const [x, y] = [dot(p, u), dot(p, w)]; if (x > x0 && x < x1 && y > y0 && y < y1 && within(P, all, [x, y])) floor = d; }
  floor += 0.01 * wide;
  const tris = ears(P, all);
  if (!tris) return null;
  if (rough) P = real;
  const flat = new Float64Array(P.flatMap(([x, y]) => [0, 1, 2].map((k) => x * u[k] + y * w[k] + floor * down[k])));
  const fine = refine(flat, n, tris, () => false, null, false);
  const pts = [...ring.flatMap(at), ...fine.pts];
  const out = fine.tris.map((t) => t.map((a) => a + n));
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; out.push([i, j, n + j], [i, n + j, n + i]); }
  return { pts, tris: out };
}

function hull(pts) {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (q) => { const o = []; for (const x of q) { while (o.length > 1 && side(o[o.length - 2], o[o.length - 1], x) <= 0) o.pop(); o.push(x); } o.pop(); return o; };
  return [...half(p), ...half(p.reverse())];
}

/** Looks for a floor or table: a wide flat area with everything else on one
 * side of it, reaching out past the object. Gives the way up and where to cut.
 * Rough ground is easy to mistake for the flat back of a thing, so that only
 * counts if the scan stops there: `rims` holds its open edges, as pairs of
 * points. The flattest part of something curved, like a piece of a pot, looks like
 * a table with the rest rising from it, but it rises gently and from the edge, and
 * that doesn't count either. `sure` says whether it's really a floor. */
export function findFloor(v, f, rims = []) {
  for (const rough of [0.006, 0.012, 0.02]) {
    const found = seek(v, f, rough);
    if (!found) continue;
    let [all, on] = [0, 0];
    for (let i = 0; i < rims.length; i += 6) {
      const l = Math.hypot(rims[i] - rims[i + 3], rims[i + 1] - rims[i + 4], rims[i + 2] - rims[i + 5]);
      all += l;
      if (dot(found.up, [rims[i], rims[i + 1], rims[i + 2]]) < found.height + found.near) on += l;
    }
    found.sure = !found.curved && on > 0.6 * all && on > found.around / 2;
    if (rough === 0.006 || found.sure) return found;
  }
  return null;
}

function seek(v, f, tolerance) {
  let seed = 11;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const n = f.length / 3;
  const sum = new Float64Array(n + 1);
  const face = (t) => { const [a, b, c] = [0, 1, 2].map((k) => 3 * f[3 * t + k]); return cross([v[b] - v[a], v[b + 1] - v[a + 1], v[b + 2] - v[a + 2]], [v[c] - v[a], v[c + 1] - v[a + 1], v[c + 2] - v[a + 2]]); };
  for (let t = 0; t < n; t++) sum[t + 1] = sum[t] + len(face(t));
  const total = sum[n];
  if (!total) return null;
  const pts = [];
  for (let i = 0; i < 6000; i++) { // evenly spread over the surface
    const x = random() * total;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (sum[m + 1] < x) lo = m + 1; else hi = m; }
    let [p, q] = [random(), random()];
    if (p + q > 1) [p, q] = [1 - p, 1 - q];
    const [a, b, c] = [0, 1, 2].map((k) => 3 * f[3 * lo + k]);
    const way = face(lo);
    const pt = [0, 1, 2].map((k) => v[a + k] + p * (v[b + k] - v[a + k]) + q * (v[c + k] - v[a + k]));
    pt.way = way.map((x) => x / len(way));
    pts.push(pt);
  }
  const lo = [0, 1, 2].map((k) => pts.reduce((m, p) => Math.min(m, p[k]), Infinity));
  const hi = [0, 1, 2].map((k) => pts.reduce((m, p) => Math.max(m, p[k]), -Infinity));
  const big = Math.hypot(...lo.map((x, k) => hi[k] - x));
  const near = tolerance * big;
  const pick = () => pts[Math.floor(random() * pts.length)];
  const plane = (a, b, c) => { const N = cross(b.map((x, k) => x - a[k]), c.map((x, k) => x - a[k])); const l = len(N); return l < 1e-3 * big * big ? null : { n: N.map((x) => x / l), d: dot(N, a) / l }; };
  const count = ({ n: N, d }, every) => { let [on, up, down] = [0, 0, 0]; for (let i = 0; i < pts.length; i += every) { const x = dot(N, pts[i]) - d; if (Math.abs(x) < near) on++; else if (x > 0) up++; else down++; } return { on, up, down }; };
  let best = null;
  for (let i = 0; i < 3000; i++) {
    const p = plane(pick(), pick(), pick());
    if (!p) continue;
    const c = count(p, 6);
    if (Math.min(c.up, c.down) > 0.05 * (c.up + c.down) || c.on < 60 || (best && c.on <= best.on)) continue;
    best = { ...p, on: c.on };
  }
  if (!best) return null;
  // Settle on the plane that fits its own points best.
  let { n: N, d } = best;
  for (let round = 0; round < 8; round++) {
    const on = pts.filter((p) => Math.abs(dot(N, p) - d) < near);
    const mid = [0, 1, 2].map((k) => on.reduce((s, p) => s + p[k], 0) / on.length);
    const u = cross(N, Math.abs(N[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0]).map((x, _, a) => x / len(a));
    const w = cross(N, u);
    let [aa, ab, bb, az, bz] = [0, 0, 0, 0, 0];
    for (const p of on) { const q = p.map((x, k) => x - mid[k]); const [x, y, z] = [dot(q, u), dot(q, w), dot(q, N)]; aa += x * x; ab += x * y; bb += y * y; az += x * z; bz += y * z; }
    const det = aa * bb - ab * ab;
    if (!det) return null;
    const [sx, sy] = [(az * bb - bz * ab) / det, (bz * aa - az * ab) / det];
    const M = N.map((x, k) => x - sx * u[k] - sy * w[k]);
    N = M.map((x) => x / len(M));
    d = dot(N, mid);
  }
  const c = count({ n: N, d }, 1);
  if (c.down > c.up) { N = N.map((x) => -x); d = -d; }
  if (Math.min(c.up, c.down) > 0.05 * (c.up + c.down) || c.on < 0.06 * pts.length || c.up + c.down < 100) return null;
  // Does it reach past the object? A flat side of the object itself doesn't.
  const u = cross(N, Math.abs(N[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0]).map((x, _, a) => x / len(a));
  const w = cross(N, u);
  const at = (p) => [dot(p, u), dot(p, w)];
  const on = [];
  const over = [];
  for (const p of pts) { const x = dot(N, p) - d; if (Math.abs(x) < near) on.push(p); else if (x > 3 * near) over.push(at(p)); }
  if (over.length < 50) return null;
  const shape = hull(over);
  const past = on.filter((p) => { const q = at(p); return shape.some((a, i) => side(a, shape[(i + 1) % shape.length], q) < 0); }).length;
  if (past < 0.15 * on.length) return null;
  const rough = Math.sqrt(on.reduce((s, p) => s + (dot(N, p) - d) ** 2, 0) / on.length);
  const edge = hull(on.map(at));
  const around = edge.reduce((s, a, i) => { const b = edge[(i + 1) % edge.length]; return s + Math.hypot(a[0] - b[0], a[1] - b[1]); }, 0);
  const height = d + Math.max(near, 3 * rough);
  // Things stand steeply on a table, or at least well inside its edge. A curve leaves
  // its own flattest part at a slant, all round the edge, and that part is bowed as well.
  const foot = pts.filter((p) => { const x = dot(N, p) - height; return x > 0 && x < 2 * near; });
  const slant = foot.reduce((s, p) => s + Math.acos(Math.min(1, Math.abs(dot(N, p.way)))), 0) / foot.length;
  const inside = (q) => edge.every((a, i) => { const b = edge[(i + 1) % edge.length]; return (b[0] - a[0]) * (q[1] - a[1]) >= (b[1] - a[1]) * (q[0] - a[0]); });
  const within = foot.filter((p) => inside(at(p))).length / foot.length;
  const curved = foot.length > 20 && within < 0.6 && (slant < 0.62 || (slant < 0.87 && bow(on.map((p) => [...at(p), dot(N, p) - d])) > 0.7));
  return { up: N, height, near, around, curved };
}

/** How much of what's left between some points and a flat plane goes away if the
 * plane may bend: 0 for a rough table, near 1 for part of a curve. Points are
 * [x, y, height]. */
function bow(pts) {
  const mid = [0, 1].map((k) => pts.reduce((s, p) => s + p[k], 0) / pts.length);
  const wide = Math.sqrt(pts.reduce((s, p) => s + (p[0] - mid[0]) ** 2 + (p[1] - mid[1]) ** 2, 0) / pts.length);
  const left = (n) => {
    const terms = (p) => { const [x, y] = [(p[0] - mid[0]) / wide, (p[1] - mid[1]) / wide]; return [1, x, y, x * x, x * y, y * y].slice(0, n); };
    const M = Array.from({ length: n }, () => new Float64Array(n + 1));
    for (const p of pts) { const b = terms(p); for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) M[i][j] += b[i] * b[j]; M[i][n] += b[i] * p[2]; } }
    for (let i = 0; i < n; i++) {
      let top = i;
      for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[top][i])) top = r;
      [M[i], M[top]] = [M[top], M[i]];
      if (Math.abs(M[i][i]) < 1e-12) return Infinity;
      for (let r = 0; r < n; r++) if (r !== i) { const s = M[r][i] / M[i][i]; for (let k = i; k <= n; k++) M[r][k] -= s * M[i][k]; }
    }
    return pts.reduce((s, p) => s + (p[2] - terms(p).reduce((q, b, i) => q + (b * M[i][n]) / M[i][i], 0)) ** 2, 0);
  };
  const flat = left(3);
  return flat ? 1 - left(6) / flat : 0;
}
