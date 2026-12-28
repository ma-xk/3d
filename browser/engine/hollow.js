// Hollows a closed model: a second surface inside it, a set distance from the
// first, and holes through the wall so that powder or resin can get out.
import { countCrossings, tree } from './cross.js';
import { distances, nearest, surface } from './field.js';
import { bounds, keepFaces, shellVolumes, shells } from './mesh.js';
import { compact, spread, untangle } from './repair.js';

/** Finds the nearest point of a surface to any point, with its distance and triangle.
 * `ok(t)` can rule triangles out. */
export function finder(v, f) {
  const { list, from, to, left, hull } = tree(v, f);
  const stack = new Uint32Array(256);
  const out = [0, 0, 0];
  const off = (h, x, y, z) => { const a = x < hull[h] ? hull[h] - x : x > hull[h + 3] ? x - hull[h + 3] : 0, b = y < hull[h + 1] ? hull[h + 1] - y : y > hull[h + 4] ? y - hull[h + 4] : 0, c = z < hull[h + 2] ? hull[h + 2] - z : z > hull[h + 5] ? z - hull[h + 5] : 0; return a * a + b * b + c * c; };
  return (x, y, z, most = Infinity, ok = null) => {
    let best = most * most;
    let [px, py, pz, on] = [0, 0, 0, -1];
    let top = 1;
    stack[0] = 0;
    while (top) {
      const i = stack[--top];
      if (off(6 * i, x, y, z) >= best) continue;
      if (left[i]) {
        const [a, b] = [left[i], left[i] + 1];
        if (off(6 * a, x, y, z) < off(6 * b, x, y, z)) { stack[top++] = b; stack[top++] = a; } else { stack[top++] = a; stack[top++] = b; }
        continue;
      }
      for (let p = from[i]; p < to[i]; p++) {
        if (ok && !ok(list[p])) continue;
        const t = 3 * list[p];
        const a = 3 * f[t], b = 3 * f[t + 1], c = 3 * f[t + 2];
        const d = nearest(x, y, z, v[a], v[a + 1], v[a + 2], v[b], v[b + 1], v[b + 2], v[c], v[c + 1], v[c + 2], out);
        if (d < best) { best = d; [px, py, pz] = out; on = list[p]; }
      }
    }
    return on < 0 ? null : { x: px, y: py, z: pz, d: Math.sqrt(best), t: on };
  };
}

/** The way each point of a surface faces. */
function normals(v, f) {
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

/** Moves the points of a room that are too near the outside further in, without
 * letting its surface fold over itself. */
function settle({ v, f }, find, depth, cell) {
  const nv = v.length / 3;
  let now = v.slice();
  const push = (only) => {
    const N = normals(now, f); // these face the wall
    for (let i = 0; i < nv; i++) {
      if (only && !only[i]) continue;
      const q = find(now[3 * i], now[3 * i + 1], now[3 * i + 2], depth);
      if (!q) continue;
      const s = Math.min(depth - q.d, 0.3 * cell);
      for (let k = 0; k < 3; k++) now[3 * i + k] -= s * N[3 * i + k];
    }
  };
  const even = (some, by) => { // toward the middle of their neighbours
    const sum = new Float64Array(3 * nv);
    const n = new Uint32Array(nv);
    for (let h = 0; h < f.length; h++) { const [a, b] = [f[h], f[h % 3 === 2 ? h - 2 : h + 1]]; if (!some[a]) continue; n[a]++; for (let k = 0; k < 3; k++) sum[3 * a + k] += now[3 * b + k]; }
    for (let i = 0; i < nv; i++) if (n[i]) for (let k = 0; k < 3; k++) now[3 * i + k] += by * (sum[3 * i + k] / n[i] - now[3 * i + k]);
  };
  for (let k = 0; k < 4; k++) push();
  let best = null;
  for (let round = 0; round < 10; round++) {
    now = now.map(Math.fround); // as the file will have it
    const x = countCrossings(now, f);
    if (!x) break;
    if (!best || x.count < best.count) best = { count: x.count, v: now.slice() };
    if (!x.count) break;
    let hit = x.hit;
    for (let k = 0; k < 1 + (round >> 1); k++) hit = spread(f, nv, hit);
    const some = new Uint8Array(nv);
    hit.forEach((y, t) => { if (y) for (let k = 0; k < 3; k++) some[f[3 * t + k]] = 1; });
    for (let k = 0; k < 3; k++) even(some, 0.6);
    push(some);
  }
  return { v: best?.v || now, f, crossed: best?.count ?? 1 };
}

/** The room inside the walls, as one or more surfaces that face into it. Null if
 * the model is nowhere thick enough to have any. */
export function cavity(v, f, wall) {
  const long = Math.max(...bounds(v, f).size);
  const g = distances(v, f, Math.min(wall / 1.3, Math.max(wall / 3, long / 130)));
  const depth = wall + 0.1 * g.cell;
  let c = surface(g, -depth);
  if (!c.f.length) return null;
  // Points on the grid are close, and a wall must never be thinner than asked.
  c = settle(untangle(c.v, c.f), finder(v, f), depth, g.cell);
  if (c.crossed) { // straight off the grid it never crosses itself, so go a little deeper and leave it there
    const deep = surface(g, -(wall + 0.5 * g.cell));
    if (!deep.f.length) return null;
    c = untangle(deep.v, deep.f);
  }
  // A pocket too small to matter only adds trouble: nothing could drain from it.
  const parts = shells(c.f, c.v.length / 3);
  const room = shellVolumes(c.v, c.f, parts);
  const least = Math.max(0.03 * Math.max(...room), (1.5 * wall) ** 3);
  const f2 = keepFaces(c.f, (t) => room[parts.of[t]] >= least);
  if (!f2.length) return null;
  ({ v: c.v, f: c.f } = compact(c.v, f2));
  for (let t = 0; t < c.f.length; t += 3) [c.f[t + 1], c.f[t + 2]] = [c.f[t + 2], c.f[t + 1]];
  return { v: c.v, f: c.f, volume: room.reduce((s, x) => s + (x >= least ? x : 0), 0), rooms: room.filter((x) => x >= least).length };
}

const SIDES = 24;
/** Two directions across `d`. */
function across(d) { const a = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]; const u = [d[1] * a[2] - d[2] * a[1], d[2] * a[0] - d[0] * a[2], d[0] * a[1] - d[1] * a[0]]; const l = Math.hypot(...u); u.forEach((x, k) => { u[k] = x / l; }); return [u, [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]]]; }

/** Cuts a round opening in the patch of surface around triangle `start`. The sides
 * run along `d`, through `c`. Returns the points around the opening in order of
 * their angle, or null if the surface there isn't a plain patch facing one way. */
function punch(v, f, start, c, d, r, sign) {
  const [u, w] = across(d);
  const flat = (a) => { const x = v[3 * a] - c[0], y = v[3 * a + 1] - c[1], z = v[3 * a + 2] - c[2]; return [x * u[0] + y * u[1] + z * u[2], x * w[0] + y * w[1] + z * w[2]]; };
  const inner = r * Math.cos(Math.PI / SIDES);
  const walls = Array.from({ length: SIDES }, (_, i) => { const a = (2 * Math.PI * (i + 0.5)) / SIDES + 0.0137; return [Math.cos(a), Math.sin(a)]; });
  const over = (p, i) => p[0] * walls[i][0] + p[1] * walls[i][1] - inner; // past side i
  // Which triangles does it touch? Walk out from the first.
  const by = new Map();
  for (let t = 0; t < f.length / 3; t++) {
    const p = [0, 1, 2].map((k) => flat(f[3 * t + k]));
    if (Math.min(p[0][0], p[1][0], p[2][0]) > r || Math.max(p[0][0], p[1][0], p[2][0]) < -r || Math.min(p[0][1], p[1][1], p[2][1]) > r || Math.max(p[0][1], p[1][1], p[2][1]) < -r) continue;
    if (walls.some((_, i) => p.every((q) => over(q, i) >= 0))) continue;
    by.set(t, p);
  }
  if (!by.has(start)) return null;
  const edges = new Map();
  for (const t of by.keys()) for (let k = 0; k < 3; k++) edges.set(`${f[3 * t + k]},${f[3 * t + ((k + 1) % 3)]}`, t);
  const seen = new Set([start]);
  const queue = [start];
  for (const t of queue) for (let k = 0; k < 3; k++) { const o = edges.get(`${f[3 * t + ((k + 1) % 3)]},${f[3 * t + k]}`); if (o !== undefined && !seen.has(o)) { seen.add(o); queue.push(o); } }

  const more = [];
  const ids = new Map();
  const at = new Map(); // each new point's place across the opening
  const put = (key, x, y, z, q) => { if (!ids.has(key)) { ids.set(key, v.length / 3 + more.length / 3); more.push(x, y, z); at.set(ids.get(key), q); } return ids.get(key); };
  const split = new Map(); // the new points on each edge
  const g = [];
  const rim = new Map(); // on the edge of the opening: from one point to the next
  for (const t of seen) {
    const p = by.get(t);
    const A = [f[3 * t], f[3 * t + 1], f[3 * t + 2]];
    const turn = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[1][1] - p[0][1]) * (p[2][0] - p[0][0]);
    const size = Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]) * Math.hypot(p[2][0] - p[0][0], p[2][1] - p[0][1]);
    if (turn * sign < 0.02 * size) return null; // it doesn't face along the hole
    let poly = A.map((a, k) => ({ id: a, q: p[k], edge: k })); // each corner, and the edge that leaves it
    const pieces = [];
    for (let i = 0; i < SIDES && poly.length; i++) {
      const s = poly.map((x) => over(x.q, i));
      if (s.some((x) => Math.abs(x) < 1e-4 * r)) return null; // too close to call; another place will do
      if (s.every((x) => x < 0)) continue;
      const [ins, outs] = [[], []];
      for (let k = 0; k < poly.length; k++) {
        const [a, b] = [poly[k], poly[(k + 1) % poly.length]];
        const [x, y] = [s[k], s[(k + 1) % poly.length]];
        (x < 0 ? ins : outs).push(a);
        if (x < 0 === y < 0) continue;
        let id;
        let q;
        if (a.edge < 3) { // on an edge of the triangle: the same point for the triangle beside it
          const [m, n] = [A[a.edge], A[(a.edge + 1) % 3]].sort((m1, n1) => m1 - n1);
          const [M, N] = [p[A.indexOf(m)], p[A.indexOf(n)]];
          const z = over(M, i) / (over(M, i) - over(N, i));
          q = [M[0] + z * (N[0] - M[0]), M[1] + z * (N[1] - M[1])];
          id = put(`${m},${n},${i}`, ...[0, 1, 2].map((j) => v[3 * m + j] + z * (v[3 * n + j] - v[3 * m + j])), q);
          if (!split.has(`${m},${n}`)) split.set(`${m},${n}`, new Map());
          split.get(`${m},${n}`).set(id, z);
        } else { // where two sides of the opening meet, inside the triangle
          const z = x / (x - y);
          q = [a.q[0] + z * (b.q[0] - a.q[0]), a.q[1] + z * (b.q[1] - a.q[1])];
          const e1 = [p[1][0] - p[0][0], p[1][1] - p[0][1]], e2 = [p[2][0] - p[0][0], p[2][1] - p[0][1]], e = [q[0] - p[0][0], q[1] - p[0][1]];
          const det = e1[0] * e2[1] - e1[1] * e2[0];
          const [g1, g2] = [(e[0] * e2[1] - e[1] * e2[0]) / det, (e1[0] * e[1] - e1[1] * e[0]) / det];
          id = put(`t${t},${a.edge},${i}`, ...[0, 1, 2].map((j) => v[3 * A[0] + j] + g1 * (v[3 * A[1] + j] - v[3 * A[0] + j]) + g2 * (v[3 * A[2] + j] - v[3 * A[0] + j])), q);
        }
        // Leaving the inside, its next edge runs along side i. Leaving the outside, it's the other way about.
        if (x < 0) { ins.push({ id, q, edge: 3 + i }); outs.push({ id, q, edge: a.edge }); } else { outs.push({ id, q, edge: 3 + i }); ins.push({ id, q, edge: a.edge }); }
      }
      if (outs.length > 2) pieces.push({ i, outs });
      poly = ins;
    }
    if (poly.length < 3) poly = [];
    for (const { i, outs } of pieces) { // a later cut can put more points on the line this piece ends at
      const k = outs.findIndex((x) => x.edge === 3 + i);
      if (k < 0) { for (let j = 1; j + 1 < outs.length; j++) g.push(outs[0].id, outs[j].id, outs[j + 1].id); continue; } // all of it was past this side
      const [a, b] = [outs[k], outs[(k + 1) % outs.length]];
      const l = (b.q[0] - a.q[0]) ** 2 + (b.q[1] - a.q[1]) ** 2;
      const between = new Map();
      for (const list of [poly, ...pieces.map((x) => x.outs)]) for (const x of list) { if (x.id === a.id || x.id === b.id || Math.abs(over(x.q, i)) > 1e-9 * r) continue; const z = ((x.q[0] - a.q[0]) * (b.q[0] - a.q[0]) + (x.q[1] - a.q[1]) * (b.q[1] - a.q[1])) / l; if (z > 0 && z < 1) between.set(x.id, z); }
      const extra = [...between].sort((x, y) => x[1] - y[1]).map(([id]) => id);
      const ring = [...outs.slice(k + 1), ...outs.slice(0, k + 1)].map((x) => x.id); // from b round to a, and then the line
      const all = [...ring, ...extra]; // b ... a, then the points from a to b
      const hub = 1; // off the line, so no triangle is flat
      for (let j = 0; j < all.length; j++) { const [x, y] = [all[j], all[(j + 1) % all.length]]; if (j !== hub && (j + 1) % all.length !== hub) g.push(all[hub], x, y); }
    }
    for (let k = 0; k < poly.length; k++) if (poly[k].edge >= 3) rim.set(poly[k].id, poly[(k + 1) % poly.length].id);
  }
  if (rim.size < 3) return null;
  const loop = [];
  for (let a = rim.keys().next().value, first = a; ;) { loop.push(a); a = rim.get(a); if (a === undefined || loop.length > rim.size) return null; if (a === first) break; }
  if (loop.length !== rim.size) return null; // more than one opening
  const V = new Float64Array(v.length + more.length);
  V.set(v); V.set(more, v.length);
  // The triangles next to these share some of the edges that were split.
  const fill = (a, b, c) => {
    for (const [x, y, z] of [[a, b, c], [b, c, a], [c, a, b]]) {
      const on = split.get(x < y ? `${x},${y}` : `${y},${x}`);
      if (!on) continue;
      const line = [x, ...[...on].sort((p, q) => (x < y ? p[1] - q[1] : q[1] - p[1])).map(([id]) => id), y];
      for (let k = 0; k + 1 < line.length; k++) fill(line[k], line[k + 1], z);
      return;
    }
    g.push(a, b, c);
  };
  const near = new Set([...split.keys()].flatMap((k) => k.split(',').map(Number)));
  const gone = new Set(seen);
  for (let t = 0; t < f.length / 3; t++) {
    if (seen.has(t)) continue;
    const [a, b, c] = [f[3 * t], f[3 * t + 1], f[3 * t + 2]];
    if (near.has(a) + near.has(b) + near.has(c) < 2 || ![[a, b], [b, c], [c, a]].some(([x, y]) => split.has(x < y ? `${x},${y}` : `${y},${x}`))) continue;
    fill(a, b, c);
    gone.add(t);
  }
  const kept = keepFaces(f, (t) => !gone.has(t));
  const F = new Uint32Array(kept.length + g.length);
  F.set(kept); F.set(g, kept.length);
  return { v: V, f: F, loop: loop.map((id) => ({ id, a: Math.atan2(at.get(id)[1], at.get(id)[0]) })) };
}

/** Joins two openings, one through each side of the wall, with a tube. */
function tube(one, two, f) {
  const order = (loop) => { const l = [...loop].sort((x, y) => x.a - y.a); return l; };
  const [A, B] = [order(one), order(two)];
  const g = [];
  let [i, j] = [0, 0];
  const a = (k) => A[k % A.length].a + (k >= A.length ? 2 * Math.PI : 0);
  const b = (k) => B[k % B.length].a + (k >= B.length ? 2 * Math.PI : 0);
  while (i < A.length || j < B.length) {
    const [p, q] = [A[i % A.length].id, B[j % B.length].id];
    if (j >= B.length || (i < A.length && a(i + 1) <= b(j + 1))) { g.push(p, A[(i + 1) % A.length].id, q); i++; } else { g.push(p, B[(j + 1) % B.length].id, q); j++; }
  }
  const used = new Set();
  for (let t = 0; t < f.length; t += 3) for (let k = 0; k < 3; k++) used.add(`${f[t + k]},${f[t + ((k + 1) % 3)]}`);
  if (A.some((x, k) => used.has(`${x.id},${A[(k + 1) % A.length].id}`))) for (let t = 0; t < g.length; t += 3) [g[t], g[t + 1]] = [g[t + 1], g[t]];
  const F = new Uint32Array(f.length + g.length);
  F.set(f); F.set(g, f.length);
  return F;
}

/** Puts a hole `wide` across through the wall, at a point on the outside. Null if it doesn't fit there. */
export function drill(v, f, outer, spot, wide) {
  // `outer` is how many of the first triangles are the outside.
  const t = 3 * spot.t;
  const n = spot.n;
  const inward = n.map((x) => -x);
  const r = wide / 2;
  const one = punch(v, f.slice(0, 3 * outer), spot.t, spot.p, inward, r, -1);
  if (!one) return null;
  const inside = f.slice(3 * outer);
  const two = punch(one.v, inside, spot.under, spot.p, inward, r, 1);
  if (!two || t < 0) return null;
  const all = new Uint32Array(one.f.length + two.f.length);
  all.set(one.f); all.set(two.f, one.f.length);
  const V = two.v.map((x, i) => (i < v.length ? x : Math.fround(x)));
  const F = tube(one.loop, two.loop, all);
  // Slivers beside the hole can end up crossing. Another place will do.
  const fresh = [];
  for (let k = 0; k < F.length / 3; k++) if (F[3 * k] >= v.length / 3 || F[3 * k + 1] >= v.length / 3 || F[3 * k + 2] >= v.length / 3) fresh.push(k);
  if (countCrossings(V, F, { only: fresh })?.count !== 0) return null;
  return { v: V, f: F, outer: one.f.length / 3 };
}

/** Drills from the outside of a closed model into the rooms inside it. The first
 * `outer` triangles are the outside, and `inside` holds the rooms, which come after
 * them in v and f. A hole goes through the wall where it is at most `most` thick,
 * and at the bottom if it fits there. Returns how many it made, and a point of each
 * room that none fits into. */
export function vent(v, f, outer, inside, { holes, wide, most, at = null }) {
  const own = v.length / 3 - inside.v.length / 3;
  const face = f.slice(0, 3 * outer);
  const box = bounds(v, face);
  const long = Math.max(...box.size);
  const parts = shells(inside.f, inside.v.length / 3);
  const skin = finder(v, face);
  const lining = finder(inside.v, inside.f);
  const done = { v, f, outer, holes: 0, spots: [], sealed: [] };
  for (let room = 0; room < parts.n; room++) {
    const mine = [];
    for (let t = 0; t < parts.of.length; t++) if (parts.of[t] === room) mine.push(t);
    const every = Math.max(1, mine.length / 1500);
    const spots = [];
    for (let i = 0; i < mine.length; i += every) {
      const t = 3 * mine[Math.floor(i)];
      const c = [0, 1, 2].map((k) => (inside.v[3 * inside.f[t] + k] + inside.v[3 * inside.f[t + 1] + k] + inside.v[3 * inside.f[t + 2] + k]) / 3);
      const q = skin(...c);
      if (q.d > most || !q.d) continue;
      const n = [q.x - c[0], q.y - c[1], q.z - c[2]].map((x) => x / q.d); // out through the wall
      spots.push({ c, p: [q.x, q.y, q.z], n, cost: (q.z - box.lo[2]) / long + 0.6 * (1 + n[2]) + (most === Infinity ? (2 * q.d) / long : 0) });
    }
    const [u, w] = [0, 1].map((k) => (s) => across(s.n)[k]);
    const fits = (s) => { // is the wall even, a little way out from the hole all round?
      const [a, b] = [u(s), w(s)];
      for (let k = 0; k < 8; k++) {
        const [x, y] = [Math.cos((k * Math.PI) / 4) * 0.62 * wide, Math.sin((k * Math.PI) / 4) * 0.62 * wide];
        const o = [0, 1, 2].map((j) => x * a[j] + y * b[j]);
        const [near, far] = [skin(...s.p.map((z, j) => z + o[j]), 0.35 * wide), lining(...s.c.map((z, j) => z + o[j]), 0.35 * wide)];
        if (!near || !far || parts.of[far.t] !== room) return false;
      }
      return true;
    };
    const placed = [];
    for (let k = 0; k < holes; k++) {
      const away = (s) => Math.min(...placed.map((q) => Math.hypot(...q.p.map((x, j) => x - s.p[j]))));
      const cost = (s) => s.cost - (placed.length ? (1.2 * away(s)) / long : 0) + (at ? (3 * Math.hypot(...s.p.map((x, j) => x - at[j]))) / long : 0);
      const list = spots.filter((s) => !placed.length || away(s) > 2 * wide).map((s) => [cost(s), s]).sort((x, y) => x[0] - y[0]);
      let tries = 0;
      for (const [, s] of list) {
        if (!fits(s)) continue;
        if (tries++ > 40) break;
        const g = drillAt(done.v, done.f, done.outer, s, wide);
        if (!g) continue;
        Object.assign(done, g);
        placed.push(s);
        break;
      }
    }
    if (!placed.length) done.sealed.push(own + inside.f[3 * mine[0]]);
    done.holes += placed.length;
    done.spots.push(...placed.map((s) => ({ p: s.p, n: s.n })));
  }
  return done;
}

/** Hollows a closed model. `holes` is how many drain holes to put in each room,
 * `wide` how big. They go at the bottom, where they show least, if they fit there. */
export function hollow(v, f, { wall, holes = 0, wide = 4, at = null }, tell = () => {}) {
  const inside = cavity(v, f, wall);
  if (!inside) return null;
  tell(0.6);
  let V = new Float64Array(v.length + inside.v.length);
  V.set(v); V.set(inside.v, v.length);
  let F = new Uint32Array(f.length + inside.f.length);
  F.set(f); F.set(inside.f.map((a) => a + v.length / 3), f.length);
  const done = { v: V, f: F, volume: inside.volume, rooms: inside.rooms, holes: 0, sealed: 0, spots: [] };
  if (!holes) return done;
  const { sealed, ...made } = vent(V, F, f.length / 3, inside, { holes, wide, most: 1.5 * wall, at });
  ({ v: V, f: F } = made);
  done.holes = made.holes;
  done.spots = made.spots;
  if (sealed.length) { // leave those solid: whatever got shut in could never come out
    const now = shells(F, V.length / 3);
    const shut = new Set();
    for (let h = 0; h < F.length; h++) if (sealed.includes(F[h])) shut.add(now.of[(h / 3) | 0]);
    const room = shellVolumes(V, F, now);
    for (const k of shut) done.volume -= Math.abs(room[k]);
    F = keepFaces(F, (t) => !shut.has(now.of[t]));
    ({ v: V, f: F } = compact(V, F));
    done.rooms -= sealed.length;
    if (!done.rooms) return null;
  }
  return { ...done, v: V, f: F, sealed: sealed.length };
}

/** Finds the triangles at both ends, then drills. */
function drillAt(v, f, outer, s, wide) {
  const hit = (from, to) => { // the triangle under the spot, along the hole
    const [u, w] = across(s.n.map((x) => -x));
    let [best, off] = [-1, 0.75 * wide];
    for (let t = from; t < to; t++) {
      const p = [0, 1, 2].map((k) => { const a = 3 * f[3 * t + k]; const q = [v[a] - s.p[0], v[a + 1] - s.p[1], v[a + 2] - s.p[2]]; return [q[0] * u[0] + q[1] * u[1] + q[2] * u[2], q[0] * w[0] + q[1] * w[1] + q[2] * w[2], q[0] * s.n[0] + q[1] * s.n[1] + q[2] * s.n[2]]; });
      const side = (a, b) => a[0] * b[1] - a[1] * b[0];
      const [x, y, z] = [side(p[1], p[2]), side(p[2], p[0]), side(p[0], p[1])];
      if (!((x >= 0 && y >= 0 && z >= 0) || (x <= 0 && y <= 0 && z <= 0)) || x + y + z === 0) continue;
      const deep = (x * p[0][2] + y * p[1][2] + z * p[2][2]) / (x + y + z);
      const o = Math.abs(from ? deep + Math.hypot(...s.c.map((a, k) => a - s.p[k])) : deep);
      if (o < off) { off = o; best = t; }
    }
    return best;
  };
  const [t, under] = [hit(0, outer), hit(outer, f.length / 3)];
  return t < 0 || under < 0 ? null : drill(v, f, outer, { t, under: under - outer, p: s.p, n: s.n }, wide);
}
