// Cleaning steps. Each one takes a mesh and says what it changed. None of them
// scales the model, and only filling holes adds surface.
import {
  Edges, Groups, containers, cornerGroups, cross, dist, dot, firstCopies, firstFaces, keepFaces, len, mix, next, normal, prev,
  shellVolumes, shells, sliverTest, sub, usesTwice,
} from './mesh.js';

const bits = new Float32Array(1);
const word = new Int32Array(bits.buffer);
const hashOf = (x) => { bits[0] = x + 0; return word[0]; };

/** STL and glTF store the same corner many times over. This makes it one. */
export function shareCorners(v, f) {
  const n = v.length / 3;
  const first = firstCopies(n, (i) => mix(hashOf(v[3 * i]), hashOf(v[3 * i + 1]), hashOf(v[3 * i + 2])),
    (i, j) => v[3 * i] === v[3 * j] && v[3 * i + 1] === v[3 * j + 1] && v[3 * i + 2] === v[3 * j + 2]);
  const out = compact(v, f.map((a) => first[a]));
  return { ...out, merged: n - out.v.length / 3 };
}

/** Drops vertices that no triangle uses. */
export function compact(v, f) {
  const name = new Int32Array(v.length / 3).fill(-1);
  for (const a of f) name[a] = 0;
  let n = 0;
  for (let i = 0; i < name.length; i++) if (name[i] === 0) name[i] = n++;
  if (n === name.length) return { v, f, dropped: 0 };
  const w = new Float64Array(3 * n);
  for (let i = 0; i < name.length; i++) if (name[i] !== -1) for (let k = 0; k < 3; k++) w[3 * name[i] + k] = v[3 * i + k];
  return { v: w, f: f.map((a) => name[a]), dropped: name.length - n };
}

/** Closes cracks: open edges whose corners almost touch are joined. Only rims
 * are welded, because joining two closed sheets would pinch them together. */
export function weldRims(v, f, tolerance) {
  const edges = new Edges(f, v.length / 3);
  const seen = new Set();
  for (const h of edges.rims()) { seen.add(f[h]); seen.add(f[next(h)]); }
  if (!seen.size || !(tolerance > 0)) return { f, welded: 0 };
  const ids = [...seen].sort((a, b) => a - b);
  const cell = (a, k) => Math.floor(v[3 * a + k] / tolerance);
  const drawers = new Map();
  const g = new Groups(ids.length);
  let welded = 0;
  ids.forEach((a, i) => {
    const [x, y, z] = [cell(a, 0), cell(a, 1), cell(a, 2)];
    for (let dx = -1; dx < 2; dx++) for (let dy = -1; dy < 2; dy++) for (let dz = -1; dz < 2; dz++) {
      for (const j of drawers.get(mix(x + dx, y + dy, z + dz)) || []) if (dist(v, a, ids[j]) <= tolerance && g.join(i, j)) welded++;
    }
    const key = mix(x, y, z);
    if (drawers.has(key)) drawers.get(key).push(i);
    else drawers.set(key, [i]);
  });
  if (!welded) return { f, welded };
  const to = new Map(ids.map((a, i) => [a, ids[g.find(i)]]));
  return { f: f.map((a) => to.get(a) ?? a), welded };
}

/** Which triangles sit around each vertex. */
function around(f, nv) {
  const at = new Uint32Array(nv + 1);
  for (const a of f) at[a + 1]++;
  for (let i = 0; i < nv; i++) at[i + 1] += at[i];
  const fill = at.slice(0, nv);
  const list = new Uint32Array(f.length);
  for (let h = 0; h < f.length; h++) list[fill[f[h]]++] = (h / 3) | 0;
  return (a) => list.subarray(at[a], at[a + 1]);
}

/** Joins wider cracks: every point on an edge goes to the nearest one across from
 * it, and to no other, so that a crack closes but the edge itself keeps its points. */
export function joinCracks(v, f, tolerance) {
  const edges = new Edges(f, v.length / 3);
  const beside = new Map();
  const add = (a, b) => { if (beside.has(a)) beside.get(a).push(b); else beside.set(a, [b]); };
  for (const h of edges.rims()) { add(f[h], f[next(h)]); add(f[next(h)], f[h]); }
  const drawers = new Map();
  const cell = (a, k) => Math.floor(v[3 * a + k] / tolerance);
  for (const a of beside.keys()) { const key = mix(cell(a, 0), cell(a, 1), cell(a, 2)); if (drawers.has(key)) drawers.get(key).push(a); else drawers.set(key, [a]); }
  const pairs = [];
  for (const a of beside.keys()) {
    const own = new Set([a]); // what is next to it on its own edge
    let front = [a];
    for (let k = 0; k < 6; k++) { const more = []; for (const x of front) for (const y of beside.get(x)) if (!own.has(y)) { own.add(y); more.push(y); } front = more; }
    let [best, near] = [-1, tolerance];
    for (let x = -1; x < 2; x++) for (let y = -1; y < 2; y++) for (let z = -1; z < 2; z++) for (const b of drawers.get(mix(cell(a, 0) + x, cell(a, 1) + y, cell(a, 2) + z)) || []) { if (own.has(b)) continue; const d = dist(v, a, b); if (d <= near) { near = d; best = b; } }
    if (best >= 0) pairs.push([near, a, best]);
  }
  pairs.sort((p, q) => p[0] - q[0]);
  const to = new Map();
  const used = new Set();
  for (const [, a, b] of pairs) if (!used.has(a) && !used.has(b)) { used.add(a).add(b); to.set(a, b); }
  if (!to.size) return { v, f, joined: 0 };
  const w = Float64Array.from(v);
  for (const [a, b] of to) for (let k = 0; k < 3; k++) w[3 * b + k] = (v[3 * a + k] + v[3 * b + k]) / 2;
  return { v: w, f: f.map((a) => to.get(a) ?? a), joined: to.size };
}

/** Collapses edges of no length, where that leaves the surface in one sheet. */
export function collapseShort(v, f, tolerance) {
  const nv = v.length / 3;
  let total = 0;
  for (let round = 0; round < 10; round++) {
    const edges = new Edges(f, nv);
    const short = [];
    for (let e = 0; e < edges.n; e++) {
      const h = edges.order[edges.first[e]];
      const d = dist(v, f[h], f[next(h)]);
      if (d <= tolerance && edges.count(e) <= 2) short.push([d, e]);
    }
    if (!short.length) break;
    short.sort((a, b) => a[0] - b[0]);
    const near = around(f, nv);
    const ring = (a) => { const s = new Set(); for (const t of near(a)) for (let k = 0; k < 3; k++) s.add(f[3 * t + k]); s.delete(a); return s; };
    const rim = new Set();
    for (const h of edges.rims()) { rim.add(f[h]); rim.add(f[next(h)]); }
    const touched = new Set();
    const to = new Map();
    for (const [, e] of short) {
      const hs = edges.order.subarray(edges.first[e], edges.first[e + 1]);
      const a = f[hs[0]];
      const b = f[next(hs[0])];
      if (a === b || touched.has(a) || touched.has(b)) continue;
      const opposite = new Set(Array.from(hs, (h) => f[next(next(h))]));
      const ra = ring(a);
      const rb = ring(b);
      const both = [...ra].filter((x) => rb.has(x));
      if (both.length !== opposite.size || both.some((x) => !opposite.has(x))) continue;
      if (hs.length === 2 && rim.has(a) && rim.has(b)) continue;
      to.set(b, a);
      for (const x of [...ra, ...rb, a, b]) touched.add(x);
    }
    if (!to.size) break;
    const g = f.map((a) => to.get(a) ?? a);
    f = keepFaces(g, (t) => !usesTwice(g, t));
    total += to.size;
  }
  return { f, collapsed: total };
}

/** Deleting a sliver would open a crack, so its long edge is flipped instead. */
export function fixSlivers(v, f) {
  const nv = v.length / 3;
  let fixed = 0;
  let left = 0;
  for (let round = 0; round < 8; round++) {
    const thin = sliverTest(v, f);
    const bad = [];
    for (let t = 0; t < f.length / 3; t++) if (!usesTwice(f, t) && thin(f[3 * t], f[3 * t + 1], f[3 * t + 2])) bad.push(t);
    left = bad.length;
    if (!left) break;
    const edges = new Edges(f, nv);
    const partner = new Map();
    const wanted = new Set(bad);
    for (let e = 0; e < edges.n; e++) {
      if (edges.count(e) !== 2) continue;
      const a = edges.order[edges.first[e]];
      const b = edges.order[edges.first[e] + 1];
      if (wanted.has((a / 3) | 0)) partner.set(a, b);
      if (wanted.has((b / 3) | 0)) partner.set(b, a);
    }
    const touched = new Set();
    const made = new Set();
    const out = new Uint32Array(f);
    let done = 0;
    for (const t of bad) {
      if (touched.has(t)) continue;
      let h = 3 * t;
      for (let k = 1; k < 3; k++) if (dist(v, f[3 * t + k], f[next(3 * t + k)]) > dist(v, f[h], f[next(h)])) h = 3 * t + k;
      const other = partner.get(h);
      if (other === undefined || f[other] === f[h]) continue;
      const u = (other / 3) | 0;
      if (touched.has(u)) continue;
      const [p, q, r, s] = [f[h], f[next(h)], f[next(next(h))], f[next(next(other))]];
      const key = Math.min(r, s) * nv + Math.max(r, s);
      if (r === s || edges.has(r, s) || made.has(key) || thin(r, p, s) || thin(r, s, q)) continue;
      out.set([r, p, s], 3 * t);
      out.set([r, s, q], 3 * u);
      touched.add(t).add(u);
      made.add(key);
      done++;
    }
    if (!done) break;
    f = out;
    fixed += done;
    left -= done;
  }
  return { f, fixed, left };
}

export function dropBad(f) {
  const g = keepFaces(f, (t) => !usesTwice(f, t));
  const first = firstFaces(g);
  const h = keepFaces(g, (t) => first[t] === t);
  return { f: h, broken: (f.length - g.length) / 3, repeats: (g.length - h.length) / 3 };
}

/** Removes pieces with fewer triangles than `share` of the largest piece, except
 * the ones that `spare()` names. */
export function dropSmallShells(v, f, share, spare = () => []) {
  const parts = shells(f, v.length / 3);
  const limit = Math.ceil(share * parts.size.reduce((a, b) => Math.max(a, b), 0));
  const gone = Uint8Array.from(parts.size, (n) => (n < limit ? 1 : 0));
  if (gone.includes(1)) for (const s of spare()) gone[s] = 0;
  const small = parts.size.filter((_, s) => gone[s]);
  if (!small.length) return { f, removed: 0, triangles: 0, kept: parts.n, limit };
  return {
    f: keepFaces(f, (t) => !gone[parts.of[t]]),
    removed: small.length, triangles: small.reduce((a, b) => a + b, 0), kept: parts.n - small.length, limit,
  };
}

/** Where surfaces touch along an edge, four or more triangles share it. If they
 * pair up around it as solids that touch, each pair gets a midpoint of its own,
 * so nothing has to be removed. */
function partEdges(v, f, edges) {
  const nv = v.length / 3;
  const extra = [];
  const mids = new Map(); // half-edge -> its new midpoint
  let parted = 0;
  for (let e = 0; e < edges.n; e++) {
    const count = edges.count(e);
    if (count < 4 || count % 2) continue;
    const hs = Array.from(edges.order.subarray(edges.first[e], edges.first[e + 1]));
    const p = f[hs[0]];
    const q = f[next(hs[0])];
    const along = sub(v, q, p);
    const l = len(along);
    if (!l) continue;
    const axis = along.map((x) => x / l);
    const x = unitAcross(axis);
    const y = cross(axis, x);
    const around = hs.map((h) => { const o = sub(v, f[prev(h)], p); return { h, up: f[h] === p, turn: Math.atan2(dot(o, y), dot(o, x)) }; }).sort((a, b) => a.turn - b.turn);
    if (around.filter((a) => a.up).length !== count / 2) continue;
    // Going round, the solid starts at a triangle that runs down the edge and ends at one that runs up it.
    const open = [];
    const pairs = [];
    for (let k = 0; k < 2 * count; k++) {
      const a = around[k % count];
      if (a.pair) continue;
      if (!a.up) { if (k < count) open.push(a); } else if (open.length) { const b = open.pop(); a.pair = b.pair = true; pairs.push([a.h, b.h]); }
    }
    for (const pair of pairs) {
      const m = nv + extra.length / 3;
      extra.push(v[3 * p] + along[0] / 2, v[3 * p + 1] + along[1] / 2, v[3 * p + 2] + along[2] / 2);
      for (const h of pair) mids.set(h, m);
    }
    parted++;
  }
  if (!parted) return { v, f, parted };
  const out = [];
  const touched = new Set([...mids.keys()].map((h) => (h / 3) | 0));
  for (let t = 0; t < f.length / 3; t++) {
    const c = [f[3 * t], f[3 * t + 1], f[3 * t + 2]];
    if (!touched.has(t)) { out.push(...c); continue; }
    const m = [0, 1, 2].map((k) => mids.get(3 * t + k));
    const n = m.filter((x) => x !== undefined).length;
    if (n === 3) { out.push(c[0], m[0], m[2], m[0], c[1], m[1], m[2], m[1], c[2], m[0], m[1], m[2]); continue; }
    const k = n === 1 ? m.findIndex((x) => x !== undefined) : (m.findIndex((x) => x === undefined) + 1) % 3;
    const [a, b, d] = [c[k], c[(k + 1) % 3], c[(k + 2) % 3]];
    if (n === 1) out.push(a, m[k], d, m[k], b, d);
    else { const [i, j] = [m[k], m[(k + 1) % 3]]; out.push(i, b, j, a, i, j, a, j, d); }
  }
  const w = new Float64Array(v.length + extra.length);
  w.set(v);
  w.set(extra, v.length);
  return { v: w, f: Uint32Array.from(out), parted };
}
const unitAcross = (a) => { const c = cross(a, Math.abs(a[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0]); const l = len(c); return c.map((x) => x / l); };

/** An edge can only join two triangles. Extra ones go, loose flaps first and
 * then the smallest. After that, sheets that meet at one point are separated. */
export function untangle(v, f) {
  let parted;
  ({ v, f, parted } = partEdges(v, f, new Edges(f, v.length / 3)));
  const nv = v.length / 3;
  let edges = new Edges(f, nv);
  let crowded = 0;
  let removed = 0;
  if ((crowded = edges.crowded())) {
    const loose = new Set(edges.rims().map((h) => (h / 3) | 0));
    const area = (t) => len(normal(v, f[3 * t], f[3 * t + 1], f[3 * t + 2]));
    const gone = new Set();
    for (let e = 0; e < edges.n; e++) {
      if (edges.count(e) < 3) continue;
      const here = Array.from(edges.order.subarray(edges.first[e], edges.first[e + 1]), (h) => (h / 3) | 0).filter((t) => !gone.has(t));
      here.sort((a, b) => loose.has(b) - loose.has(a) || area(a) - area(b));
      while (here.length > 2) gone.add(here.shift());
    }
    removed = gone.size;
    f = keepFaces(f, (t) => !gone.has(t));
    edges = new Edges(f, nv);
  }
  const g = cornerGroups(f, edges);
  const owner = new Int32Array(nv).fill(-1);
  const copies = new Map();
  const extra = [];
  const out = new Uint32Array(f);
  for (let h = 0; h < f.length; h++) {
    const root = g.find(h);
    const a = f[h];
    if (owner[a] === -1) owner[a] = root;
    if (owner[a] === root) continue;
    if (!copies.has(root)) { copies.set(root, nv + copies.size); extra.push(v[3 * a], v[3 * a + 1], v[3 * a + 2]); }
    out[h] = copies.get(root);
  }
  if (copies.size) { const w = new Float64Array(v.length + extra.length); w.set(v); w.set(extra, v.length); v = w; }
  return { v, f: out, crowded, removed, parted, split: copies.size };
}

/** Makes neighbours agree on which side is out, then turns each piece outward.
 * A hollow inside a solid keeps facing in, so hollow models stay hollow. */
export function faceOutward(v, f) {
  const n = f.length / 3;
  const edges = new Edges(f, v.length / 3);
  const across = new Int32Array(f.length).fill(-1);
  for (let e = 0; e < edges.n; e++) {
    if (edges.count(e) !== 2) continue;
    const a = edges.order[edges.first[e]];
    const b = edges.order[edges.first[e] + 1];
    across[a] = b;
    across[b] = a;
  }
  const turn = new Int8Array(n).fill(-1);
  const queue = new Uint32Array(n);
  let agreed = 0;
  for (let s = 0; s < n; s++) {
    if (turn[s] !== -1) continue;
    let head = 0;
    let tail = 1;
    let turned = 0;
    queue[0] = s;
    turn[s] = 0;
    while (head < tail) {
      const t = queue[head++];
      for (let h = 3 * t; h < 3 * t + 3; h++) {
        const o = across[h];
        if (o === -1) continue;
        const u = (o / 3) | 0;
        if (turn[u] !== -1) continue;
        turn[u] = turn[t] ^ (f[o] === f[h] ? 1 : 0);
        turned += turn[u];
        queue[tail++] = u;
      }
    }
    const most = turned > tail / 2; // follow the majority
    for (let i = 0; i < tail; i++) if (most) turn[queue[i]] ^= 1;
    agreed += most ? tail - turned : turned;
  }
  const out = new Uint32Array(f);
  const flip = (t) => { const x = out[3 * t + 1]; out[3 * t + 1] = out[3 * t + 2]; out[3 * t + 2] = x; };
  for (let t = 0; t < n; t++) if (turn[t]) flip(t);
  const parts = shells(out, v.length / 3);
  const vol = shellVolumes(v, out, parts);
  const inside = containers(v, out, parts, vol);
  const wrong = Array.from(vol, (x, s) => (inside[s] !== -1 && x * vol[inside[s]] < 0 ? x > 0 : x < 0));
  for (let t = 0; t < n; t++) if (wrong[parts.of[t]]) flip(t);
  return { f: out, agreed, turned: wrong.filter(Boolean).length };
}

/** A surface that twists over itself has no outside. Finds the triangles where
 * that shows, so that they can be taken out and the gap closed again. */
export function twisted(v, f) {
  const edges = new Edges(f, v.length / 3);
  const out = new Set();
  for (let e = 0; e < edges.n; e++) {
    const p = edges.first[e];
    if (edges.count(e) === 2 && f[edges.order[p]] === f[edges.order[p + 1]]) for (const h of [edges.order[p], edges.order[p + 1]]) out.add((h / 3) | 0);
  }
  return out;
}

/** Marks every triangle that shares a corner with a marked one. */
export function spread(f, nv, marked) {
  const at = new Uint8Array(nv);
  for (let h = 0; h < f.length; h++) if (marked[(h / 3) | 0]) at[f[h]] = 1;
  return Uint8Array.from({ length: f.length / 3 }, (_, t) => at[f[3 * t]] | at[f[3 * t + 1]] | at[f[3 * t + 2]]);
}

/** Pulls apart points that sit in exactly the same place, by 0.002 mm, or
 * more if the model is so big that such a step would be rounded away. A format
 * that stores only positions, such as STL, would join them again. */
export function partTwins(v, f) {
  const at = new Map();
  const twin = new Set();
  const single = Float32Array.from(v);
  for (let a = 0; a < v.length / 3; a++) {
    const key = `${single[3 * a]},${single[3 * a + 1]},${single[3 * a + 2]}`;
    if (at.has(key)) twin.add(a).add(at.get(key));
    else at.set(key, a);
  }
  if (!twin.size) return v;
  const pull = new Map([...twin].map((a) => [a, [0, 0, 0]]));
  for (let h = 0; h < f.length; h++) {
    const to = pull.get(f[h]);
    if (to) for (const o of [next(h), prev(h)]) for (let k = 0; k < 3; k++) to[k] += v[3 * f[o] + k] - v[3 * f[h] + k];
  }
  const w = Float64Array.from(v);
  const step = Math.max(0.002, 5e-7 * v.reduce((m, x) => Math.max(m, Math.abs(x)), 0));
  for (const [a, d] of pull) { const l = len(d) || 1; for (let k = 0; k < 3; k++) w[3 * a + k] += (step * d[k]) / l; }
  return w;
}
