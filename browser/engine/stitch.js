// Puts parts of a scan back together: joins open rims that face each other over
// a narrow gap, and trims a second pass over the same surface so that it only
// stays where the first has a hole.
import { countCrossings } from './cross.js';
import { rimLoops } from './fill.js';
import { finder } from './hollow.js';
import { Edges, bounds, dist, keepFaces, next, prev, shells } from './mesh.js';
import { spread } from './repair.js';

/** Lays bridges of two triangles across narrow gaps, so that each gap becomes a
 * row of small holes. Without them, both sides would be closed on their own.
 * `may(ids)` says whether a rim may be closed at all. */
export function bridge(v, f, may = () => true) {
  const one = span(v, f, may, false);
  const two = span(v, one.f, may, true);
  return { f: two.f, joined: one.joined + two.joined };
}

/** With `whole`, crosses wider gaps, where a part was cut right through. Then both
 * rims have to look straight at each other nearly all the way round. */
function span(v, f, may, whole) {
  const edges = new Edges(f, v.length / 3);
  const long = Math.max(...bounds(v, f).size);
  const most = (whole ? 0.2 : 0.06) * long; // the widest gap to join
  const see = whole ? 0.75 : 0.35;
  const loops = rimLoops(f, edges.rims()).filter((l) => l.length > 2 && may(l.map((h) => f[h])) && (!whole || l.reduce((s, h) => s + dist(v, f[h], f[next(h)]), 0) > 0.15 * long));
  if (whole && (loops.length < 2 || loops.length > 60)) return { f, joined: 0 };
  const E = []; // every rim edge: its middle, the way off the surface, and the way the surface faces
  const all = new Float64Array(loops.length);
  loops.forEach((loop, l) => loop.forEach((h) => {
    const [a, b, c] = [3 * f[h], 3 * f[next(h)], 3 * f[prev(h)]];
    const m = [0, 1, 2].map((k) => (v[a + k] + v[b + k]) / 2);
    const e = [0, 1, 2].map((k) => v[b + k] - v[a + k]);
    const size = Math.hypot(...e) || 1e-12;
    let o = m.map((x, k) => x - v[c + k]);
    const s = (o[0] * e[0] + o[1] * e[1] + o[2] * e[2]) / size ** 2;
    o = o.map((x, k) => x - s * e[k]);
    const w = Math.hypot(...o) || 1;
    o = o.map((x) => x / w);
    E.push({ h, l, m, o, n: [(e[1] * o[2] - e[2] * o[1]) / -size, (e[2] * o[0] - e[0] * o[2]) / -size, (e[0] * o[1] - e[1] * o[0]) / -size], size, at: all[l] + size / 2 });
    all[l] += size;
  }));
  if (E.length < 6) return { f, joined: 0 };
  const key = (x, y, z) => `${x},${y},${z}`;
  const cells = new Map();
  const cell = (m) => m.map((x) => Math.floor(x / most));
  E.forEach((e, i) => { const k = key(...cell(e.m)); cells.has(k) ? cells.get(k).push(i) : cells.set(k, [i]); });
  const around = (i, j) => { const d = Math.abs(E[i].at - E[j].at); return Math.min(d, all[E[i].l] - d); };
  // For each edge, the nearest one that looks back at it.
  const mate = E.map((e, i) => {
    let [best, off] = [-1, most];
    const [x, y, z] = cell(e.m);
    for (let p = -1; p < 2; p++) for (let q = -1; q < 2; q++) for (let r = -1; r < 2; r++) for (const j of cells.get(key(x + p, y + q, z + r)) || []) {
      const g = E[j];
      if (i === j || (whole && g.l === e.l) || e.n[0] * g.n[0] + e.n[1] * g.n[1] + e.n[2] * g.n[2] < 0.3) continue;
      const d = [g.m[0] - e.m[0], g.m[1] - e.m[1], g.m[2] - e.m[2]];
      const gap = Math.hypot(d[0], d[1], d[2]);
      if (gap >= off) continue;
      if (g.l === e.l && around(i, j) < 4 * gap + 3 * e.size) continue;
      const look = gap < 0.2 * e.size ? 1 : (d[0] * e.o[0] + d[1] * e.o[1] + d[2] * e.o[2]) / gap;
      const back = gap < 0.2 * e.size ? 1 : -(d[0] * g.o[0] + d[1] * g.o[1] + d[2] * g.o[2]) / gap;
      if (look < see || back < see) continue;
      off = gap;
      best = j;
    }
    return { j: best, gap: off };
  });
  // Two rims belong together when they run along each other for longer than they are apart.
  const runs = new Map();
  mate.forEach(({ j, gap }, i) => {
    if (j < 0) return;
    const k = E[i].l < E[j].l ? `${E[i].l},${E[j].l}` : `${E[j].l},${E[i].l}`;
    const r = runs.get(k) || { long: 0, gap: 0, list: [], of: new Map([[E[i].l, 0], [E[j].l, 0]]) };
    r.long += E[i].size / 2;
    r.of.set(E[i].l, r.of.get(E[i].l) + E[i].size);
    r.gap += (gap * E[i].size) / 2;
    const m = mate[j].j;
    if (m >= 0 && Math.hypot(...E[m].m.map((x, q) => x - E[i].m[q])) < 2 * gap + 3 * E[i].size) r.list.push([gap, i, j]);
    runs.set(k, r);
  });
  const quads = [];
  const used = new Set();
  let joined = 0;
  for (const r of runs.values()) {
    const wide = r.gap / r.long;
    if (r.long < 2.5 * wide || (whole && [...r.of].some(([l, on]) => on < 0.8 * all[l]))) continue;
    const laid = [];
    r.list.sort((a, b) => a[0] - b[0]);
    for (const [gap, i, j] of r.list) {
      if (used.has(i) || used.has(j)) continue;
      const room = Math.max(3 * gap, 5 * E[i].size);
      const near = (a, b) => E[a].l === E[b].l && around(a, b) < room;
      // Bridges mustn't swap places: going forward on one side is going back on the other.
      if (laid.some(([a, b]) => near(i, a) || near(j, b) || near(i, b) || near(j, a))) continue;
      const [p, q] = [E[i].h, E[j].h];
      const [a0, a1, b0, b1] = [f[p], f[next(p)], f[q], f[next(q)]];
      if (new Set([a0, a1, b0, b1]).size < 4 || edges.has(a0, b1) || edges.has(b0, a1) || edges.has(a1, b1) || edges.has(b1, a1)) continue;
      laid.push([i, j]);
      used.add(i).add(j);
      quads.push([a1, a0, b1, a1, b1, b0]);
    }
    if (laid.length) joined++;
  }
  if (!quads.length) return { f, joined: 0 };
  const put = (list) => { const g = new Uint32Array(f.length + 6 * list.length); g.set(f); list.forEach((q, i) => g.set(q, f.length + 6 * i)); return g; };
  let g = put(quads);
  const from = f.length / 3;
  const x = countCrossings(v, g, { only: Uint32Array.from({ length: 2 * quads.length }, (_, i) => from + i), seconds: 8 });
  if (!x) return { f, joined: 0 };
  if (x.count) g = put(quads.filter((_, i) => !x.hit[from + 2 * i] && !x.hit[from + 2 * i + 1]));
  return { f: g, joined: g.length > f.length ? joined : 0 };
}

/** Finds open pieces that lie on top of a larger one, and trims them back to
 * where that one has nothing. `copies` names closed pieces to treat the same way. */
export function trimLayers(v, f, copies = []) {
  const nv = v.length / 3;
  const parts = shells(f, nv);
  if (parts.n < 2 || parts.n > 200) return { f, trimmed: 0 };
  const near = 0.02 * Math.max(...bounds(v, f).size);
  const nt = f.length / 3;
  const area = new Float64Array(parts.n);
  const N = new Float64Array(3 * nt);
  for (let t = 0; t < nt; t++) {
    const [a, b, c] = [3 * f[3 * t], 3 * f[3 * t + 1], 3 * f[3 * t + 2]];
    const [ux, uy, uz, wx, wy, wz] = [v[b] - v[a], v[b + 1] - v[a + 1], v[b + 2] - v[a + 2], v[c] - v[a], v[c + 1] - v[a + 1], v[c + 2] - v[a + 2]];
    const n = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
    const l = Math.hypot(...n) || 1;
    area[parts.of[t]] += l / 2;
    for (let k = 0; k < 3; k++) N[3 * t + k] = n[k] / l;
  }
  const open = new Set();
  const edges = new Edges(f, nv);
  const rim = new Set(); // the points on any open rim
  for (const h of edges.rims()) { open.add(parts.of[(h / 3) | 0]); rim.add(f[h]).add(f[next(h)]); }
  const again = new Set(copies.map((t) => parts.of[t]));
  for (const c of again) open.add(c);
  const order = Array.from({ length: parts.n }, (_, i) => i).sort((a, b) => again.has(a) - again.has(b) || area[b] - area[a]);
  const gone = new Uint8Array(nt);
  let base = [order[0]];
  let trimmed = 0;
  for (const s of order.slice(1)) {
    if (!open.has(s)) { base.push(s); continue; }
    const under = [];
    for (let t = 0; t < nt; t++) if (!gone[t] && base.includes(parts.of[t])) under.push(t);
    const g = new Uint32Array(3 * under.length);
    under.forEach((t, i) => { for (let k = 0; k < 3; k++) g[3 * i + k] = f[3 * t + k]; });
    const find = finder(v, g);
    const covered = new Uint8Array(nt);
    let on = 0;
    for (let t = 0; t < nt; t++) {
      if (parts.of[t] !== s) continue;
      const m = [0, 1, 2].map((k) => (v[3 * f[3 * t] + k] + v[3 * f[3 * t + 1] + k] + v[3 * f[3 * t + 2] + k]) / 3);
      const q = find(...m, near);
      if (!q) continue;
      const u = under[q.t];
      const d = N[3 * t] * N[3 * u] + N[3 * t + 1] * N[3 * u + 1] + N[3 * t + 2] * N[3 * u + 2];
      if (d < 0.5) continue; // the back of a thin wall isn't a second pass
      const ids = [0, 1, 2].map((k) => f[3 * u + k]);
      if (ids.filter((a) => rim.has(a)).length > 1) continue; // past the edge of the first pass
      covered[t] = 1;
      const [a, b, c] = [3 * f[3 * t], 3 * f[3 * t + 1], 3 * f[3 * t + 2]];
      const size = Math.hypot((v[b + 1] - v[a + 1]) * (v[c + 2] - v[a + 2]) - (v[b + 2] - v[a + 2]) * (v[c + 1] - v[a + 1]), (v[b + 2] - v[a + 2]) * (v[c] - v[a]) - (v[b] - v[a]) * (v[c + 2] - v[a + 2]), (v[b] - v[a]) * (v[c + 1] - v[a + 1]) - (v[b + 1] - v[a + 1]) * (v[c] - v[a])) / 2;
      on += size;
    }
    if (on < 0.3 * area[s]) { base.push(s); continue; }
    const wide = spread(f, nv, covered); // leave a little room to stitch
    for (let t = 0; t < nt; t++) if (parts.of[t] === s && wide[t]) gone[t] = 1;
    base.push(s);
    trimmed++;
  }
  if (!trimmed) return { f, trimmed: 0 };
  let out = keepFaces(f, (t) => !gone[t]);
  // Crumbs of the second pass aren't worth stitching in.
  const left = shells(out, nv);
  const count = new Uint32Array(left.n);
  for (const s of left.of) count[s]++;
  out = keepFaces(out, (t) => count[left.of[t]] >= 12);
  return { f: out, trimmed };
}
