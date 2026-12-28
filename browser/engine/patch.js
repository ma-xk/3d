// Works on one place of a closed model: gives it a new skin, or cuts a thin gap
// where two surfaces grew together. Both work out what is solid on a fine grid
// there, take the skin of that, and sew it into the rest, which stays as it was.
import { countCrossings } from './cross.js';
import { clip } from './cut.js';
import { distances, surface } from './field.js';
import { fillHoles } from './fill.js';
import { finder } from './hollow.js';
import { loft } from './loft.js';
import { Edges, bounds, cross, dist, dot, keepFaces, len, measure, next, normal, shells } from './mesh.js';
import { compact, dropBad, spread, untangle } from './repair.js';

const marked = (f, yes) => Uint8Array.from({ length: f.length / 3 }, (_, t) => (yes[f[3 * t]] + yes[f[3 * t + 1]] + yes[f[3 * t + 2]] > 1 ? 1 : 0));
const middle = (v, f, t) => [0, 1, 2].map((k) => (v[3 * f[3 * t] + k] + v[3 * f[3 * t + 1] + k] + v[3 * f[3 * t + 2] + k]) / 3);

/** How long the edges usually are in some triangles. */
function usual(v, f) {
  const step = Math.max(1, Math.floor(f.length / 6000));
  const l = [];
  for (let h = 0; h < f.length; h += step) l.push(dist(v, f[h], f[next(h)]));
  return l.sort((a, b) => a - b)[l.length >> 1] || 1;
}

/** A closed version of the model, only for telling inside from out. */
function whole(v, f) {
  const m = new Edges(f, v.length / 3).rims().length ? fillHoles(v, f, () => true, null, () => true) : { v, f };
  return new Edges(m.f, m.v.length / 3).rims().length ? null : m;
}

/** Fills in and takes out small specks of a selection of triangles. */
function even(v, f, on, least, gaps = least) {
  const nv = v.length / 3;
  for (const want of [1, 0]) {
    const ids = [];
    for (let t = 0; t < on.length; t++) if (on[t] === want) ids.push(t);
    const part = keepFaces(f, (t) => on[t] === want);
    const own = shells(part, nv);
    if (own.n < 2) continue;
    const other = new Set(keepFaces(f, (t) => on[t] !== want));
    const touch = new Uint8Array(own.n); // a loose bit that was always loose stays
    part.forEach((a, h) => { if (other.has(a)) touch[own.of[(h / 3) | 0]] = 1; });
    ids.forEach((t, i) => { if (own.size[own.of[i]] < (want ? least : gaps) && touch[own.of[i]]) on[t] = 1 - want; });
  }
  return on;
}

/** Sews a new piece of skin into what is left of the model. */
function sew(v, f, rest, skin, cell, edge, [v0, f0] = [v, f]) {
  // Loose crumbs on either side would only get in the way.
  const own = shells(skin.f, skin.v.length / 3);
  const good = keepFaces(skin.f, (t) => own.size[own.of[t]] >= Math.min(60, 0.01 * skin.f.length));
  if (!good.length || !rest.length) return null;
  const nv = v.length / 3;
  let w = new Float64Array(v.length + skin.v.length);
  w.set(v);
  w.set(skin.v, v.length);
  let g = new Uint32Array(rest.length + good.length);
  g.set(rest);
  g.set(good.map((a) => a + nv), rest.length);
  const was = new Edges(f0, v0.length / 3).rims();
  const old = new Set(); // rims that were there before stay open
  for (const h of was) old.add(f0[h]);
  w = w.map(Math.fround); // as they will be in the file
  const tidy = () => {
    const u = untangle(w, dropBad(g).f);
    w = u.v;
    g = dropBad(u.f).f;
    const own = shells(g, w.length / 3); // crumbs that came loose from the edges
    const loose = new Uint8Array(own.n);
    for (const h of new Edges(g, w.length / 3).rims()) if (!old.has(g[h]) && own.size[own.of[(h / 3) | 0]] < 24) loose[own.of[(h / 3) | 0]] = 1;
    const only = new Uint8Array(own.n).fill(1); // and bubbles that pinched off the new skin
    g.forEach((a, h) => { if (a < nv) only[own.of[(h / 3) | 0]] = 0; });
    for (let i = 0; i < own.n; i++) if (only[i] && own.size[i] < 100) loose[i] = 1;
    if (loose.includes(1)) g = keepFaces(g, (t) => !loose[own.of[t]]);
  };
  tidy();
  const inside = (ids) => ids.filter((a) => old.has(a)).length > 0.5 * ids.length;
  for (let round = 0; round < 2; round++) {
    const l = loft(w, g, 4 * cell + 3 * edge, (a, b) => !inside(a) && !inside(b) && a.some((x) => x < nv) !== b.some((x) => x < nv));
    g = l.f;
    tidy();
    if (!l.joined) break;
  }
  const close = () => {
    for (let round = 0; round < 3; round++) {
      const r = fillHoles(w, g, (rim, ids) => !inside(ids), null, () => true);
      if (!r.filled) break;
      w = r.v;
      g = r.f;
      tidy();
    }
  };
  close();
  const x = countCrossings(v0, f0, { seconds: 8 });
  let now = x?.count ? null : countCrossings(w, g, { seconds: 8 });
  for (const reach of [0, 1, 2]) { // where the seam cuts through itself, take out a little and close it again
    if (!now?.count || now.count > 0.01 * (g.length / 3)) break;
    const back = [w, g];
    let out = now.hit;
    for (let k = 0; k <= reach; k++) out = spread(g, w.length / 3, out);
    g = keepFaces(g, (t) => !out[t]);
    tidy();
    close();
    const then = countCrossings(w, g, { seconds: 8 });
    if (then && then.count < now.count && new Edges(g, w.length / 3).rims().length <= was.length) now = then; else [w, g] = back;
  }
  const m = compact(w, g);
  const [a, b] = [measure(v0, f0), measure(m.v, m.f)];
  if (b.openEdges > a.openEdges || b.crowdedEdges || b.pinchedVertices) return null;
  const y = countCrossings(m.v, m.f, { seconds: 8 });
  return !x || !y || y.count > x.count + 12 ? null : { ...m, pieces: b.shells - a.shells + 1 };
}

/** The grid around some triangles. */
function local(m, v, f, room, cell) {
  const b = bounds(v, f);
  return distances(m.v, m.f, cell, { most: 1.2e7, pad: 2, folds: true, part: { lo: b.lo.map((x) => x - room), size: b.size.map((x) => x + 2 * room) } });
}

/** Gives the marked points' triangles a new skin. Null if that can't be done. */
export function renew(v, f, yes) {
  const some = marked(f, yes);
  const gone = even(v, f, some, 40, Math.max(40, 0.35 * some.reduce((a, b) => a + b, 0))); // with whatever is all the way around by it
  const mine = keepFaces(f, (t) => gone[t]);
  if (mine.length < 60 || mine.length === f.length) return null;
  const m = whole(v, f);
  if (!m) return null;
  const edge = usual(v, mine);
  const g = local(m, v, mine, 3 * edge, Math.max(0.7 * edge, Math.max(...bounds(v, f).size) / 1500));
  const s = surface(g, 0);
  if (!s.f.length) return null;
  const find = finder(m.v, m.f);
  const stay = finder(v, keepFaces(f, (t) => !gone[t]));
  const on = Uint8Array.from({ length: s.f.length / 3 }, (_, t) => { const p = middle(s.v, s.f, t); const q = find(...p, 6 * g.cell); return q && gone[q.t] === 1 && !stay(...p, 1.3 * g.cell) ? 1 : 0; }); // the patches of `whole` come after the triangles of f
  even(s.v, s.f, on, 60);
  const keep = compact(s.v.map(Math.fround), dropBad(keepFaces(s.f, (t) => on[t])).f);
  const rims = new Edges(keep.f, keep.v.length / 3);
  const open = shells(keep.f, keep.v.length / 3);
  const bubble = new Uint8Array(open.n).fill(1);
  for (const h of rims.rims()) bubble[open.of[(h / 3) | 0]] = 0;
  const r = sew(v, f, keepFaces(f, (t) => !gone[t]), { v: keep.v, f: open.n > bubble.reduce((a, b) => a + b, 0) ? keepFaces(keep.f, (t) => !bubble[open.of[t]]) : keep.f }, g.cell, edge); // closed bubbles are only noise
  return r && { ...r, cell: g.cell };
}

/** The outline around some places in a plane. */
function hull(P) {
  const p = [...P].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list) => { const h = []; for (const q of list) { while (h.length > 1 && (h.at(-1)[0] - h.at(-2)[0]) * (q[1] - h.at(-2)[1]) - (h.at(-1)[1] - h.at(-2)[1]) * (q[0] - h.at(-2)[0]) <= 0) h.pop(); h.push(q); } return h.slice(0, -1); };
  return [...half(p), ...half([...p].reverse())];
}

/** The flat sheet that lies closest to some points: its middle, its three ways, thinnest last, and how thick they are each way. */
function lie(P) {
  const c = [0, 1, 2].map((k) => P.reduce((s, p) => s + p[k], 0) / P.length);
  const A = [0, 1, 2].map((i) => [0, 1, 2].map((j) => P.reduce((s, p) => s + (p[i] - c[i]) * (p[j] - c[j]), 0) / P.length));
  const V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let turn = 0; turn < 40; turn++) for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) { // Jacobi
    if (Math.abs(A[p][q]) < 1e-14) continue;
    const a = 0.5 * Math.atan2(2 * A[p][q], A[q][q] - A[p][p]);
    const [k, s] = [Math.cos(a), Math.sin(a)];
    for (let i = 0; i < 3; i++) { const [x, y] = [A[i][p], A[i][q]]; A[i][p] = k * x - s * y; A[i][q] = s * x + k * y; }
    for (let i = 0; i < 3; i++) { const [x, y] = [A[p][i], A[q][i]]; A[p][i] = k * x - s * y; A[q][i] = s * x + k * y; }
    for (let i = 0; i < 3; i++) { const [x, y] = [V[i][p], V[i][q]]; V[i][p] = k * x - s * y; V[i][q] = s * x + k * y; }
  }
  const order = [0, 1, 2].sort((i, j) => A[j][j] - A[i][i]);
  return { c, ways: order.map((j) => [V[0][j], V[1][j], V[2][j]]), wide: order.map((j) => Math.sqrt(Math.max(0, A[j][j]))) };
}

/** Tells how far it is from a place on the surface to where a line comes out again. */
const ray = (v, f) => ([x, y, z], [dx, dy, dz]) => {
  let best = Infinity;
  for (let t = 0; t < f.length; t += 3) {
    const a = 3 * f[t], b = 3 * f[t + 1], c = 3 * f[t + 2];
    const ax = v[a], ay = v[a + 1], az = v[a + 2];
    const ex = v[b] - ax, ey = v[b + 1] - ay, ez = v[b + 2] - az, gx = v[c] - ax, gy = v[c + 1] - ay, gz = v[c + 2] - az;
    const px = dy * gz - dz * gy, py = dz * gx - dx * gz, pz = dx * gy - dy * gx;
    const det = ex * px + ey * py + ez * pz;
    if (det >= 0) continue; // only where it comes out
    const sx = x - ax, sy = y - ay, sz = z - az;
    const u = (sx * px + sy * py + sz * pz) / det;
    if (u < 0 || u > 1) continue;
    const qx = sy * ez - sz * ey, qy = sz * ex - sx * ez, qz = sx * ey - sy * ex;
    const w = (dx * qx + dy * qy + dz * qz) / det;
    if (w < 0 || u + w > 1) continue;
    const far = (gx * qx + gy * qy + gz * qz) / det;
    if (far > 1e-6 && far < best) best = far;
  }
  return best === Infinity ? 0 : best;
};

/** Cuts a thin gap through the model, along the band of points that was marked. */
export function partHere(v, f, yes) {
  const gone = marked(f, yes);
  const mine = keepFaces(f, (t) => gone[t]);
  if (mine.length < 30 || mine.length === f.length) return null;
  const body = whole(v, f);
  if (!body) return null;
  let P = [...new Set(mine)].map((a) => [v[3 * a], v[3 * a + 1], v[3 * a + 2]]);
  const way = [0, 0, 0]; // which way the band faces, if it is only on one side
  let all = 0;
  for (let h = 0; h < mine.length; h += 3) { const n = normal(v, mine[h], mine[h + 1], mine[h + 2]); all += len(n); for (let k = 0; k < 3; k++) way[k] += n[k]; }
  const one = len(way) > 0.5 * all;
  let sheet = lie(P);
  if (one) { // cut straight in from there, until it comes out on the other side
    if (sheet.wide[1] > 0.8 * sheet.wide[0]) return null; // a patch, not a band
    const m = way.map((x) => -x / len(way));
    const [L] = sheet.ways;
    const N = cross(L, m);
    const l = len(N);
    if (l < 0.5) return null;
    const N1 = N.map((x) => x / l);
    const c = sheet.c;
    const inner = P.filter((p) => Math.abs(dot(p.map((x, k) => x - c[k]), N1)) < 0.5 * sheet.wide[1] + 1e-9);
    const cast = ray(body.v, body.f);
    const some = inner.length > 200 ? inner.filter((_, i) => i % Math.ceil(inner.length / 200) === 0) : inner;
    const deep = some.map((p) => [p, cast(p, m)]).filter(([, d]) => d > 0);
    if (deep.length < 0.5 * some.length) return null;
    const usual = deep.map(([, d]) => d).sort((a, b) => a - b)[deep.length >> 1];
    P = [...some, ...deep.filter(([, d]) => d < 2 * usual).map(([p, d]) => p.map((x, k) => x + d * m[k]))];
    sheet = { c, ways: [L, cross(N1, L), N1], wide: [1, 1, 0] };
  }
  const { c, ways: [U, V, N], wide } = sheet;
  if (wide[2] > 0.6 * wide[1]) return null; // it doesn't lie along a join
  const long = Math.max(...bounds(v, f).size);
  const gap = Math.max(0.4, 0.004 * long);
  const edge = usual(v, mine);
  const cell = Math.max(gap / 4, long / 2500);
  const flat = (p) => { const d = [p[0] - c[0], p[1] - c[1], p[2] - c[2]]; return [d[0] * U[0] + d[1] * U[1] + d[2] * U[2], d[0] * V[0] + d[1] * V[1] + d[2] * V[2], d[0] * N[0] + d[1] * N[1] + d[2] * N[2]]; };
  const H = hull(P.map(flat));
  const room = 2 * edge; // so that it cuts clean through the surface
  const slab = (p) => { // how far a place is from the gap, below zero inside it
    const [x, y, z] = flat(p);
    let out = -Infinity;
    for (let i = 0; i < H.length; i++) { const [a, b] = [H[i], H[(i + 1) % H.length]]; const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; out = Math.max(out, ((b[1] - a[1]) * (x - a[0]) - (b[0] - a[0]) * (y - a[1])) / l); }
    return Math.max(Math.abs(z) - gap / 2, out - room);
  };
  const g = local(body, Float64Array.from(P.flat()), Uint32Array.from(P.keys()), room + gap, cell);
  const [nx, ny] = g.dim;
  for (let i = 0; i < g.d.length; i++) g.d[i] = Math.max(g.d[i], -slab([g.from[0] + (i % nx) * g.cell, g.from[1] + (Math.floor(i / nx) % ny) * g.cell, g.from[2] + Math.floor(i / (nx * ny)) * g.cell]));
  const s = surface(g, 0);
  if (!s.f.length) return null;
  const near = 3 * g.cell;
  const far = (w, level, sign) => Float64Array.from({ length: w.length / 3 }, (_, a) => { const d = sign * (slab([w[3 * a], w[3 * a + 1], w[3 * a + 2]]) - level); return Math.abs(d) < (sign > 0 ? Math.min(0.8 * g.cell, 0.15 * edge) : 0.1 * g.cell) ? 0 : d; });
  const rest = clip(v, f, far(v, near, 1));
  const keep = clip(s.v, s.f, far(s.v, 1.2 * g.cell, -1));
  const r = sew(rest.v, rest.f, rest.f, compact(keep.v.map(Math.fround), dropBad(keep.f).f), g.cell, edge, [v, f]);
  return r && { ...r, gap };
}
