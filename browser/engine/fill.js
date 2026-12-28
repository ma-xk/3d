// Closing holes. A hole is first covered with the smoothest set of triangles
// that joins its rim, then divided until the triangles match their neighbours,
// then relaxed like a soap film, and rounded where the surface around it is round.
import { Edges, bounds, cross, describeRim, dist, dot, len, next, prev, sub } from './mesh.js';
import { countCrossings } from './cross.js';
import { lookAround, press, split } from './creases.js';
import { bend, facing, trust } from './curve.js';

const MOST = 9000; // new points in a patch; rounding more than this takes too long
const LARGEST = 160; // rims longer than this are cut into shorter ones first

/** Follows rim edges into loops that never use a vertex twice. */
export function rimLoops(f, rims) {
  const from = new Map();
  for (const h of rims) from.has(f[h]) ? from.get(f[h]).push(h) : from.set(f[h], [h]);
  const used = new Set();
  const loops = [];
  for (const start of rims) {
    if (used.has(start)) continue;
    used.add(start);
    let path = [start];
    const at = new Map([[f[start], 0]]);
    let here = f[next(start)];
    for (;;) {
      if (at.has(here)) {
        const k = at.get(here);
        const loop = path.slice(k);
        loops.push(loop);
        for (const h of loop) at.delete(f[h]);
        path = path.slice(0, k);
        if (!path.length) break; // otherwise carry on from where the loop closed
      }
      const h = (from.get(here) || []).find((x) => !used.has(x));
      if (h === undefined) break;
      used.add(h);
      at.set(here, path.length);
      path.push(h);
      here = f[next(h)];
    }
  }
  return loops;
}

const unit = (a) => { const l = len(a); return l ? [a[0] / l, a[1] / l, a[2] / l] : null; };
const face = (P, a, b, c) => cross(sub(P, b, a), sub(P, c, a));

/** The triangles that bend least and cover least, for one loop. `P` holds the
 * loop's points, `beside[i]` the direction of the surface next to edge i. */
function cover(P, loop, beside, taken) {
  const n = loop.length;
  if (n === 3) return [[loop[0], loop[1], loop[2]]];
  const bend = new Float64Array(n * n);
  const area = new Float64Array(n * n);
  const via = new Int32Array(n * n).fill(-1);
  const out = new Array(n * n);
  for (let i = 0; i < n - 1; i++) out[i * n + i + 1] = beside[i];
  for (let gap = 2; gap < n; gap++) {
    for (let i = 0; i + gap < n; i++) {
      const k = i + gap;
      const at = i * n + k;
      bend[at] = Infinity;
      area[at] = Infinity;
      if (gap < n - 1 && taken(loop[i], loop[k])) continue;
      for (let m = i + 1; m < k; m++) {
        const l = i * n + m;
        const r = m * n + k;
        if (bend[l] === Infinity || bend[r] === Infinity) continue;
        const N = face(P, loop[i], loop[m], loop[k]);
        const size = len(N);
        const u = size ? [N[0] / size, N[1] / size, N[2] / size] : null;
        let b = Math.max(bend[l], bend[r]);
        if (!u) b = Math.max(b, 2);
        else for (const o of [out[l], out[r], gap === n - 1 ? beside[n - 1] : null]) if (o) b = Math.max(b, 1 - dot(u, o));
        const a = area[l] + area[r] + size;
        if (b < bend[at] - 1e-9 || (b < bend[at] + 1e-9 && a < area[at])) { bend[at] = b; area[at] = a; via[at] = m; out[at] = u; }
      }
    }
  }
  if (via[n - 1] === -1) return null;
  const tris = [];
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [i, k] = stack.pop();
    if (k - i < 2) continue;
    const m = via[i * n + k];
    tris.push([loop[i], loop[m], loop[k]]);
    stack.push([i, m], [m, k]);
  }
  return tris;
}

/** Cuts a long rim in two across its narrowest place until each part is short. */
function coverAny(P, loop, beside, taken) {
  const n = loop.length;
  if (n <= LARGEST) return cover(P, loop, beside, taken) || cover(P, loop, beside, () => false);
  const step = Math.max(1, Math.floor(n / 1200));
  const least = Math.floor(n / 6);
  let best = Infinity;
  let cut = null;
  for (let i = 0; i < n; i += step) {
    for (let k = i + least; k < n && n - (k - i) >= least; k += step) {
      const d = dist(P, loop[i], loop[k]);
      if (d < best && !taken(loop[i], loop[k])) { best = d; cut = [i, k]; }
    }
  }
  if (!cut) return null;
  const [i, k] = cut;
  const one = coverAny(P, loop.slice(i, k + 1), [...beside.slice(i, k), null], taken);
  const two = coverAny(P, [...loop.slice(k), ...loop.slice(0, i + 1)], [...beside.slice(k), ...beside.slice(0, i), null], taken);
  return one && two && [...one, ...two];
}

/** Divides the cover's triangles and evens them out. Rim points stay put. A
 * flat patch needs no relaxing. With `lean`, the way the scan leaves each rim
 * point, `round(follow)` gives a patch that carries on from there. */
export function refine(P, n, tris, taken, sizes = null, relaxed = true, lean = null) {
  const pts = Array.from(P);
  const D = (a, b) => dist(pts, a, b);
  const size = sizes ? Array.from(sizes) : []; // how far apart the points are, around each one
  if (!sizes) for (let i = 0; i < n; i++) size.push((D(i, (i + 1) % n) + D(i, (i + n - 1) % n)) / 2);
  const total = tris.reduce((s, t) => s + len(face(pts, ...t)) / 2, 0);
  const typical = [...size].sort((a, b) => a - b)[n >> 1];
  const target = Math.max(typical, Math.sqrt(total / 6000));
  const key = (a, b) => a * 67108864 + b;
  const on = new Map();
  const put = (i, t) => { tris[i] = t; for (let k = 0; k < 3; k++) on.set(key(t[k], t[(k + 1) % 3]), i); };
  tris.forEach((t, i) => put(i, t));
  const third = (i, a, b) => tris[i].find((x) => x !== a && x !== b);
  const cot = (a, b, c) => { const x = sub(pts, a, c), y = sub(pts, b, c); return dot(x, y) / (len(cross(x, y)) || 1e-12); };

  const relax = (a, b) => {
    const i = on.get(key(a, b));
    const j = on.get(key(b, a));
    if (i === undefined || j === undefined) return false;
    const c = third(i, a, b);
    const d = third(j, a, b);
    if (c === d || cot(a, b, c) + cot(a, b, d) >= -1e-9 || on.has(key(c, d)) || on.has(key(d, c)) || (c < n && d < n && taken(c, d))) return false;
    const was = face(pts, a, b, c).map((x, k) => x + face(pts, b, a, d)[k]);
    if (dot(face(pts, c, d, b), was) <= 0 || dot(face(pts, d, c, a), was) <= 0) return false;
    on.delete(key(a, b));
    on.delete(key(b, a));
    put(i, [c, d, b]);
    put(j, [d, c, a]);
    return true;
  };
  const relaxAll = () => {
    for (let round = 0; round < 30; round++) {
      let flips = 0;
      for (const [k] of [...on]) { const a = Math.floor(k / 67108864); const b = k % 67108864; if (a < b && relax(a, b)) flips++; }
      if (!flips) break;
    }
  };

  relaxAll();
  for (let round = 0; round < 40 && tris.length < 40000; round++) {
    let made = 0;
    for (let i = 0, end = tris.length; i < end; i++) {
      const [a, b, c] = tris[i];
      const mid = [0, 1, 2].map((k) => (pts[3 * a + k] + pts[3 * b + k] + pts[3 * c + k]) / 3);
      const want = Math.min((size[a] + size[b] + size[c]) / 3 * 1.2, target);
      const far = (x) => 1.4142 * Math.hypot(mid[0] - pts[3 * x], mid[1] - pts[3 * x + 1], mid[2] - pts[3 * x + 2]);
      if (![a, b, c].every((x) => far(x) > want && far(x) > size[x])) continue;
      const m = size.length;
      size.push(want);
      pts.push(...mid);
      put(i, [a, b, m]);
      tris.push(null, null);
      put(tris.length - 2, [b, c, m]);
      put(tris.length - 1, [c, a, m]);
      relax(a, b); relax(b, c); relax(c, a);
      made++;
    }
    if (!made) break;
    relaxAll();
  }

  for (let round = 0; relaxed && round < 3 && size.length > n; round++) {
    film(pts, n, tris, cot);
    relaxAll();
  }
  if (!lean || size.length === n || size.length - n > MOST) return { pts, tris };
  const flat = { pts: pts.slice(), tris: tris.map((t) => [...t]) };
  const round = (follow) => {
    pts.splice(0, pts.length, ...flat.pts);
    tris.length = 0;
    on.clear();
    flat.tris.forEach((t, i) => put(i, [...t]));
    for (let k = 0; k < 4; k++) { // the patch grows as it rounds, and its shape is what says how to bend it
      if (!bend(pts, n, tris, lean, cot, follow)) return null;
      relaxAll();
    }
    return { pts: pts.slice(), tris: tris.map((t) => [...t]) };
  };
  return { ...flat, round };
}

/** Moves the new points to where a soap film would hold them. */
function film(pts, n, tris, cot) {
  const count = pts.length / 3;
  const pull = Array.from({ length: count }, () => new Map());
  for (const [a, b, c] of tris) {
    for (const [p, q, r] of [[a, b, c], [b, c, a], [c, a, b]]) {
      const w = cot(p, q, r) / 2;
      pull[p].set(q, (pull[p].get(q) || 0) + w);
      pull[q].set(p, (pull[q].get(p) || 0) + w);
    }
  }
  const rows = pull.slice(n).map((m) => { const e = [...m].map(([q, w]) => [q, Math.max(w, 1e-3)]); return { e, sum: e.reduce((s, x) => s + x[1], 0) }; });
  const free = rows.length;
  const apply = (x) => { const y = new Float64Array(free); rows.forEach((r, i) => { let s = r.sum * x[i]; for (const [q, w] of r.e) if (q >= n) s -= w * x[q - n]; y[i] = s; }); return y; };
  for (let k = 0; k < 3; k++) {
    const x = Float64Array.from({ length: free }, (_, i) => pts[3 * (n + i) + k]);
    const rhs = new Float64Array(free);
    rows.forEach((r, i) => { for (const [q, w] of r.e) if (q < n) rhs[i] += w * pts[3 * q + k]; });
    const r = apply(x).map((y, i) => rhs[i] - y);
    let z = r.map((y, i) => y / rows[i].sum);
    const p = z.slice();
    let rz = r.reduce((s, y, i) => s + y * z[i], 0);
    const stop = 1e-16 * (rhs.reduce((s, y) => s + y * y, 0) || 1);
    for (let it = 0; it < 400 && r.reduce((s, y) => s + y * y, 0) > stop; it++) {
      const Ap = apply(p);
      const alpha = rz / (p.reduce((s, y, i) => s + y * Ap[i], 0) || 1e-300);
      for (let i = 0; i < free; i++) { x[i] += alpha * p[i]; r[i] -= alpha * Ap[i]; }
      z = r.map((y, i) => y / rows[i].sum);
      const more = r.reduce((s, y, i) => s + y * z[i], 0);
      for (let i = 0; i < free; i++) p[i] = z[i] + (more / rz) * p[i];
      rz = more;
    }
    for (let i = 0; i < free; i++) if (Number.isFinite(x[i])) pts[3 * (n + i) + k] = x[i];
  }
}

/** A patch with the sharp edges around it carried across, or null if there are none. */
function sharpen(P, n, cut, beside, taken) {
  const all = [...P];
  for (const p of cut.extra) all.push(...p);
  const pts = all.slice();
  const tris = [];
  const used = new Set(); // a line between two rim points can only be in one part
  const key = (a, b) => Math.min(a, b) * 67108864 + Math.max(a, b);
  for (const { loop, sheet } of cut.parts) {
    const m = loop.length;
    const Q = new Float64Array(3 * m);
    loop.forEach((a, i) => { for (let k = 0; k < 3; k++) Q[3 * i + k] = all[3 * a + k]; });
    const near = loop.map((a, i) => (a < n && loop[(i + 1) % m] === (a + 1) % n ? beside[a] : null));
    const no = (i, k) => { const [a, b] = [loop[i], loop[k]]; return used.has(key(a, b)) || (a < n && b < n && taken(a, b)) || (Math.abs(i - k) !== 1 && Math.abs(i - k) !== m - 1 && a >= n && b >= n); };
    const plain = coverAny(Q, loop.map((_, i) => i), near, no);
    if (!plain) return null;
    const fine = refine(Q, m, plain, no, null, true, null);
    press(fine.pts, m, sheet);
    const base = pts.length / 3 - m;
    for (let i = 3 * m; i < fine.pts.length; i++) pts.push(fine.pts[i]);
    for (const t of fine.tris) { const g = t.map((a) => (a < m ? loop[a] : base + a)); tris.push(g); for (let k = 0; k < 3; k++) if (g[k] < n + cut.extra.length && g[(k + 1) % 3] < n + cut.extra.length) used.add(key(g[k], g[(k + 1) % 3])); }
  }
  return { pts, tris };
}

/** Closes every hole that `wanted` accepts. `box` gives the walls and flat base
 * for an open underside that no patch can cover without cutting through it.
 * `round` says which holes may follow the surface around them. With `slab`, a wide
 * opening whose patch cuts through always gets the base, whatever that cuts.
 * `crisp` carries sharp edges across. */
export function fillHoles(v, f, wanted, box = null, round = () => true, slab = false, crisp = true) {
  const nv = v.length / 3;
  const edges = new Edges(f, nv);
  const loops = rimLoops(f, edges.rims());
  const patches = [];
  const skipped = [];
  let failed = 0;
  let heading = null;
  let around = null;
  const model = bounds(v, f);
  for (const loop of loops) {
    const ids = loop.map((h) => f[h]);
    const rim = describeRim(v, ids, loop.reduce((s, h) => s + dist(v, f[h], f[next(h)]), 0));
    if (!wanted(rim, ids)) { skipped.push(rim); continue; }
    const n = ids.length;
    if (n < 3) { failed++; continue; }
    // Triangles that close a hole run against the rim.
    const may = round(rim, ids);
    const ring = ids.reverse();
    const P = new Float64Array(3 * n);
    ring.forEach((a, i) => { for (let k = 0; k < 3; k++) P[3 * i + k] = v[3 * a + k]; });
    const beside = ring.map((_, i) => { const h = loop[(2 * n - 2 - i) % n]; return unit(cross(sub(v, f[next(h)], f[h]), sub(v, f[prev(h)], f[h]))); });
    const taken = (i, k) => edges.has(ring[i], ring[k]);
    const plain = coverAny(P, ring.map((_, i) => i), beside, taken);
    if (!plain) { failed++; continue; }
    let follow = 0;
    let lean = null;
    if (may && n > 3) {
      heading ||= facing(v, f, loops.flatMap((l) => l.map((h) => f[h])));
      const normals = ring.map(heading);
      const t = trust(P, normals);
      follow = t.turned > 0.6 && stands(v, f, P, t.axis, rim.span, model) ? 0 : t.follow;
      if (follow > 0.02) lean = normals.map((N, i) => unit(cross(sub(P, (i + 1) % n, (i + n - 1) % n), N)) || [0, 0, 0]);
    }
    const fine = refine(P, n, plain.map((t) => [...t]), taken, null, true, lean);
    const p = { rim, ring, plain: { pts: Array.from(P), tris: plain }, fine, use: 'fine' };
    patches.push(p);
    if (may && crisp && n > 7) {
      around ||= lookAround(v, f);
      const cut = split(v, f, around, ring, ring.map((_, i) => (loop[(2 * n - 2 - i) % n] / 3) | 0));
      p.sharp = cut && sharpen(P, n, cut, beside, taken);
    }
    if (!fine.round) { if (p.sharp) p.use = 'sharp'; continue; }
    const curved = fine.round(follow);
    // A cap that turns by 75 degrees rises 0.38 of its width. Anything well past that went wrong.
    let rise = 0;
    if (curved) for (let i = 3 * n; i < fine.pts.length; i += 3) rise = Math.max(rise, Math.hypot(curved.pts[i] - fine.pts[i], curved.pts[i + 1] - fine.pts[i + 1], curved.pts[i + 2] - fine.pts[i + 2]));
    if (curved && rise < 0.5 * rim.span) { p.curved = curved; p.use = 'curved'; }
    if (p.sharp) p.use = 'sharp';
  }
  if (!patches.length) return { v, f, filled: 0, added: 0, failed, skipped, invented: 0, boxed: 0, rounded: 0, sharp: 0 };

  const build = () => {
    const extra = [];
    const faces = [];
    const spans = [];
    for (const p of patches) {
      const { pts, tris } = p[p.use];
      const n = p.ring.length;
      const base = nv + extra.length / 3 - n;
      for (let i = 3 * n; i < pts.length; i++) extra.push(pts[i]);
      const start = f.length / 3 + faces.length / 3;
      for (const t of tris) for (const a of t) faces.push(a < n ? p.ring[a] : base + a);
      spans.push([start, start + tris.length]);
    }
    const w = new Float64Array(v.length + extra.length);
    w.set(v);
    w.set(extra, v.length);
    const g = new Uint32Array(f.length + faces.length);
    g.set(f);
    g.set(faces, f.length);
    return { v: w, f: g, spans };
  };
  const cuts = (m) => {
    const only = Uint32Array.from({ length: m.f.length / 3 - f.length / 3 }, (_, i) => f.length / 3 + i);
    const found = countCrossings(m.v, m.f, { only, seconds: 8 });
    if (!found) return m.spans.map(() => Infinity); // out of time, so assume the worst
    return m.spans.map(([a, b]) => { let n = 0; for (let t = a; t < b; t++) n += found.hit[t]; return n; });
  };
  // Where a rounded patch cuts through the model, go back to the film if it cuts
  // less. A few triangles folded at a ragged rim are no reason to: those are
  // taken out and closed again later.
  let mesh = build();
  let smooth = cuts(mesh);
  const blunt = (p, i) => p.use === 'sharp' && smooth[i] > 0.02 * p.sharp.tris.length;
  if (patches.some(blunt)) { // an edge that would cut through something isn't there
    patches.forEach((p, i) => { if (blunt(p, i)) p.use = p.curved ? 'curved' : 'fine'; });
    mesh = build();
    smooth = cuts(mesh);
  }
  const few = (p, i) => p.use === 'sharp' || (p.use === 'curved' && smooth[i] <= 0.01 * p.curved.tris.length);
  if (patches.some((p, i) => smooth[i] && p.use === 'curved' && !few(p, i))) {
    patches.forEach((p, i) => { if (smooth[i] && p.use === 'curved' && !few(p, i)) p.use = 'fine'; });
    const film = cuts(build());
    patches.forEach((p, i) => { if (p.curved && p.use === 'fine') { if (film[i] >= smooth[i]) p.use = 'curved'; else p.curved = null; } });
    mesh = build();
    smooth = cuts(mesh);
  }
  // Where the smooth patch does, keep the plain one if that cuts less.
  smooth = smooth.map((x, i) => (few(patches[i], i) ? 0 : x));
  if (smooth.some(Boolean)) {
    patches.forEach((p, i) => { if (smooth[i]) p.use = 'plain'; });
    const plain = cuts(build());
    patches.forEach((p, i) => { if (smooth[i] && plain[i] / p.plain.tris.length >= smooth[i] / p[p.curved ? 'curved' : 'fine'].tris.length) p.use = p.curved ? 'curved' : 'fine'; });
    mesh = build();
    const now = cuts(mesh);
    const long = Math.max(...model.size);
    const bad = box ? patches.filter((p, i) => now[i] > 10 && p.rim.span > 0.15 * long).sort((a, b) => b.rim.span - a.rim.span).slice(0, 4) : [];
    if (bad.length) {
      for (const p of bad) { p.was = p.use; p.box = box(v, p.ring, slab); if (p.box) p.use = 'box'; }
      const boxed = cuts(build());
      patches.forEach((p, i) => { if (p.use === 'box' && boxed[i] > now[i] / 3 && !(slab && p.rim.span > 0.4 * long)) p.use = p.was; });
      mesh = build();
    }
  }
  const area = patches.reduce((s, p) => s + p[p.use].tris.reduce((q, t) => q + len(face(p[p.use].pts, ...t)) / 2, 0), 0);
  return { v: mesh.v, f: mesh.f, filled: patches.length, added: (mesh.f.length - f.length) / 3, failed, skipped, invented: area, boxed: patches.filter((p) => p.use === 'box').length, rounded: patches.filter((p) => p.use === 'curved').length, sharp: patches.filter((p) => p.use === 'sharp').length };
}

/** True for a wide opening with a level rim and the whole model on one side of
 * it. That's the side the thing stood on, and it should stay flat. (Not asked
 * when the surface is already closing over the hole, as on top of a ball.) */
function stands(v, f, P, axis, span, model) {
  const long = Math.max(...model.size);
  if (span < 0.15 * long) return false;
  const along = (a, i) => a[i] * axis[0] + a[i + 1] * axis[1] + a[i + 2] * axis[2];
  let [lo, hi] = [Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) { const x = along(P, i); lo = Math.min(lo, x); hi = Math.max(hi, x); }
  if (hi - lo > 0.06 * span) return false;
  let top = -Infinity;
  for (let h = 0; h < f.length; h++) { const x = along(v, 3 * f[h]); if (x > top) top = x; }
  return top <= hi + 0.02 * long;
}
