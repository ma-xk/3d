// Mesh basics. A mesh is { v, f }: v holds x, y, z in millimeters, f holds
// three vertex numbers per triangle. Half-edge h runs from corner h to the next
// corner of the same triangle.

export const next = (h) => (h % 3 === 2 ? h - 2 : h + 1);
export const prev = (h) => (h % 3 === 0 ? h + 2 : h - 1);

export const sub = (v, a, b) => [v[3 * a] - v[3 * b], v[3 * a + 1] - v[3 * b + 1], v[3 * a + 2] - v[3 * b + 2]];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const len = (a) => Math.sqrt(dot(a, a));
export const dist = (v, a, b) => Math.hypot(v[3 * a] - v[3 * b], v[3 * a + 1] - v[3 * b + 1], v[3 * a + 2] - v[3 * b + 2]);
export const point = (v, a) => [v[3 * a], v[3 * a + 1], v[3 * a + 2]];
export const normal = (v, a, b, c) => cross(sub(v, b, a), sub(v, c, a));

/** Groups of things that belong together. */
export class Groups {
  constructor(n) {
    this.up = new Uint32Array(n);
    for (let i = 0; i < n; i++) this.up[i] = i;
  }
  find(i) {
    const up = this.up;
    while (up[i] !== i) i = up[i] = up[up[i]];
    return i;
  }
  join(a, b) {
    a = this.find(a);
    b = this.find(b);
    if (a === b) return false;
    if (a < b) this.up[b] = a;
    else this.up[a] = b;
    return true;
  }
}

/** All edges, each with the half-edges that share it. */
export class Edges {
  constructor(f, nv) {
    const nh = f.length;
    const bucket = new Uint32Array(nv + 1);
    for (let h = 0; h < nh; h++) bucket[Math.min(f[h], f[next(h)]) + 1]++;
    for (let i = 0; i < nv; i++) bucket[i + 1] += bucket[i];
    const at = bucket.slice(0, nv);
    const order = new Uint32Array(nh);
    const high = new Uint32Array(nh);
    for (let h = 0; h < nh; h++) {
      const a = f[h];
      const b = f[next(h)];
      const p = at[a < b ? a : b]++;
      order[p] = h;
      high[p] = a < b ? b : a;
    }
    const first = [];
    for (let i = 0; i < nv; i++) {
      const from = bucket[i];
      const to = bucket[i + 1];
      if (to - from > 48) {
        const both = Array.from({ length: to - from }, (_, k) => [high[from + k], order[from + k]]).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
        both.forEach(([hi, h], k) => { high[from + k] = hi; order[from + k] = h; });
      } else {
        for (let p = from + 1; p < to; p++) {
          const hi = high[p];
          const h = order[p];
          let q = p - 1;
          for (; q >= from && high[q] > hi; q--) { high[q + 1] = high[q]; order[q + 1] = order[q]; }
          high[q + 1] = hi;
          order[q + 1] = h;
        }
      }
      for (let p = from; p < to; p++) if (p === from || high[p] !== high[p - 1]) first.push(p);
    }
    this.f = f;
    this.bucket = bucket;
    this.order = order;
    this.high = high;
    this.n = first.length;
    first.push(nh);
    this.first = Uint32Array.from(first);
  }
  count(e) { return this.first[e + 1] - this.first[e]; }
  has(a, b) {
    if (a > b) [a, b] = [b, a];
    let lo = this.bucket[a];
    let hi = this.bucket[a + 1];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.high[mid] < b) lo = mid + 1;
      else hi = mid;
    }
    return lo < this.bucket[a + 1] && this.high[lo] === b;
  }
  /** Half-edges with no neighbour: the rims of holes. */
  rims() {
    const out = [];
    for (let e = 0; e < this.n; e++) if (this.count(e) === 1) out.push(this.order[this.first[e]]);
    return out;
  }
  crowded() {
    let n = 0;
    for (let e = 0; e < this.n; e++) if (this.count(e) > 2) n++;
    return n;
  }
  disagreeing() {
    let n = 0;
    for (let e = 0; e < this.n; e++) {
      const p = this.first[e];
      if (this.first[e + 1] - p === 2 && this.f[this.order[p]] === this.f[this.order[p + 1]]) n++;
    }
    return n;
  }
}

/** Joins face corners across shared edges. A vertex whose corners stay in more
 * than one group is pinched: two sheets touch there at a single point. */
export function cornerGroups(f, edges) {
  const g = new Groups(f.length);
  for (let e = 0; e < edges.n; e++) {
    for (let p = edges.first[e] + 1; p < edges.first[e + 1]; p++) {
      const a = edges.order[p - 1];
      const b = edges.order[p];
      if (f[a] === f[b]) { g.join(a, b); g.join(next(a), next(b)); } else { g.join(a, next(b)); g.join(next(a), b); }
    }
  }
  return g;
}

export function pinched(f, nv, edges) {
  const g = cornerGroups(f, edges);
  const seen = new Int32Array(nv).fill(-1);
  const bad = new Set();
  for (let h = 0; h < f.length; h++) {
    const root = g.find(h);
    if (seen[f[h]] === -1) seen[f[h]] = root;
    else if (seen[f[h]] !== root) bad.add(f[h]);
  }
  return bad.size;
}

/** Separate pieces ("shells"). Triangles that share a vertex are connected. */
export function shells(f, nv) {
  const g = new Groups(nv);
  for (let i = 0; i < f.length; i += 3) { g.join(f[i], f[i + 1]); g.join(f[i + 1], f[i + 2]); }
  const name = new Int32Array(nv).fill(-1);
  const of = new Uint32Array(f.length / 3);
  let n = 0;
  for (let t = 0; t < of.length; t++) {
    const root = g.find(f[3 * t]);
    if (name[root] === -1) name[root] = n++;
    of[t] = name[root];
  }
  const size = new Uint32Array(n);
  for (const s of of) size[s]++;
  return { n, of, size };
}

export function bounds(v, f) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let h = 0; h < f.length; h++) {
    for (let k = 0; k < 3; k++) {
      const x = v[3 * f[h] + k];
      if (x < lo[k]) lo[k] = x;
      if (x > hi[k]) hi[k] = x;
    }
  }
  return f.length ? { lo, hi, size: hi.map((x, k) => x - lo[k]) } : { lo: [0, 0, 0], hi: [0, 0, 0], size: [0, 0, 0] };
}

/** Signed volume of each shell, measured from its own middle so that the sign
 * still means something while small holes are open. */
export function shellVolumes(v, f, parts) {
  const mid = new Float64Array(3 * parts.n);
  for (let h = 0; h < f.length; h++) {
    const s = parts.of[(h / 3) | 0];
    for (let k = 0; k < 3; k++) mid[3 * s + k] += v[3 * f[h] + k] / (3 * parts.size[s]);
  }
  const vol = new Float64Array(parts.n);
  for (let t = 0; t < parts.of.length; t++) {
    const s = 3 * parts.of[t];
    const a = 3 * f[3 * t];
    const b = 3 * f[3 * t + 1];
    const c = 3 * f[3 * t + 2];
    const ax = v[a] - mid[s], ay = v[a + 1] - mid[s + 1], az = v[a + 2] - mid[s + 2];
    const bx = v[b] - mid[s], by = v[b + 1] - mid[s + 1], bz = v[b + 2] - mid[s + 2];
    const cx = v[c] - mid[s], cy = v[c + 1] - mid[s + 1], cz = v[c + 2] - mid[s + 2];
    vol[parts.of[t]] += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
  }
  return vol;
}

/** Which shell, if any, surrounds each shell. The smallest one wins. */
export function containers(v, f, parts, vol) {
  const inside = new Int32Array(parts.n).fill(-1);
  if (parts.n < 2 || parts.n > 40) return inside;
  const box = Array.from({ length: parts.n }, () => [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
  const sample = new Int32Array(parts.n).fill(-1);
  for (let h = 0; h < f.length; h++) {
    const s = parts.of[(h / 3) | 0];
    if (sample[s] === -1) sample[s] = f[h];
    for (let k = 0; k < 3; k++) {
      const x = v[3 * f[h] + k];
      if (x < box[s][k]) box[s][k] = x;
      if (x > box[s][k + 3]) box[s][k + 3] = x;
    }
  }
  for (let s = 0; s < parts.n; s++) {
    const p = point(v, sample[s]);
    const could = box.map((b, o) => o !== s && Math.abs(vol[o]) > Math.abs(vol[s]) && [0, 1, 2].every((k) => box[s][k] >= b[k] && box[s][k + 3] <= b[k + 3]));
    if (!could.includes(true)) continue;
    const turn = new Float64Array(parts.n); // how far each shell wraps around p
    for (let t = 0; t < parts.of.length; t++) {
      const o = parts.of[t];
      if (!could[o]) continue;
      const [a, b, c] = [0, 1, 2].map((k) => { const q = 3 * f[3 * t + k]; return [v[q] - p[0], v[q + 1] - p[1], v[q + 2] - p[2]]; });
      const la = len(a), lb = len(b), lc = len(c);
      turn[o] += 2 * Math.atan2(dot(a, cross(b, c)), la * lb * lc + dot(a, b) * lc + dot(b, c) * la + dot(c, a) * lb);
    }
    for (let o = 0; o < parts.n; o++) {
      if (could[o] && Math.abs(turn[o]) > 2 * Math.PI && (inside[s] === -1 || Math.abs(vol[o]) < Math.abs(vol[inside[s]]))) inside[s] = o;
    }
  }
  return inside;
}

/** Rim edges grouped into holes. Holes that touch at a point count as one. */
export function holes(v, f, edges) {
  const rims = edges.rims();
  if (!rims.length) return [];
  const id = new Map();
  for (const h of rims) for (const a of [f[h], f[next(h)]]) if (!id.has(a)) id.set(a, id.size);
  const g = new Groups(id.size);
  for (const h of rims) g.join(id.get(f[h]), id.get(f[next(h)]));
  const found = new Map();
  for (const h of rims) {
    const root = g.find(id.get(f[h]));
    if (!found.has(root)) found.set(root, []);
    found.get(root).push(h);
  }
  return [...found.values()].map((hs) => describeRim(v, hs.map((h) => f[h]), hs.reduce((sum, h) => sum + dist(v, f[h], f[next(h)]), 0)))
    .sort((a, b) => b.span - a.span);
}

export function describeRim(v, ids, around) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const a of ids) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], v[3 * a + k]); hi[k] = Math.max(hi[k], v[3 * a + k]); }
  let span = 0;
  if (ids.length <= 3000) for (let i = 0; i < ids.length; i++) for (let j = 0; j < i; j++) span = Math.max(span, dist(v, ids[i], ids[j]));
  else span = len([hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]]);
  return { edges: ids.length, around, span, center: lo.map((x, k) => (x + hi[k]) / 2) };
}

export const usesTwice = (f, t) => f[3 * t] === f[3 * t + 1] || f[3 * t + 1] === f[3 * t + 2] || f[3 * t] === f[3 * t + 2];

/** True for slivers: triangles thinner than a ten-millionth of the model. */
export function sliverTest(v, f) {
  const limit = 1e-7 * (len(bounds(v, f).size) || 1);
  return (a, b, c) => {
    const ab = sub(v, b, a), ac = sub(v, c, a), bc = sub(v, c, b);
    const longest = Math.max(len(ab), len(ac), len(bc));
    return longest === 0 || len(cross(ab, ac)) / longest <= limit;
  };
}

/** Finds repeats. hash(i) picks a drawer, same(i, j) decides. Returns the first copy of each i. */
export function firstCopies(n, hash, same) {
  let size = 16;
  while (size < 2 * n) size *= 2;
  const drawer = new Int32Array(size).fill(-1);
  const out = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let k = hash(i) & (size - 1);
    while (drawer[k] !== -1 && !same(drawer[k], i)) k = (k + 1) & (size - 1);
    if (drawer[k] === -1) drawer[k] = i;
    out[i] = drawer[k];
  }
  return out;
}

export function mix(a, b, c) {
  let h = Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca6b) ^ Math.imul(c, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  return h ^ (h >>> 13);
}

export function firstFaces(f) {
  const n = f.length / 3;
  const s = new Uint32Array(f);
  for (let i = 0; i < s.length; i += 3) s.subarray(i, i + 3).sort();
  return firstCopies(n, (i) => mix(s[3 * i], s[3 * i + 1], s[3 * i + 2]), (i, j) => s[3 * i] === s[3 * j] && s[3 * i + 1] === s[3 * j + 1] && s[3 * i + 2] === s[3 * j + 2]);
}

export function keepFaces(f, keep) {
  let n = 0;
  for (let t = 0; t < f.length / 3; t++) if (keep(t)) n++;
  const out = new Uint32Array(3 * n);
  n = 0;
  for (let t = 0; t < f.length / 3; t++) if (keep(t)) { out[n++] = f[3 * t]; out[n++] = f[3 * t + 1]; out[n++] = f[3 * t + 2]; }
  return out;
}

/** Every number in the before and after report. */
export function measure(v, f) {
  const nv = v.length / 3;
  const good = keepFaces(f, (t) => !usesTwice(f, t));
  const thin = sliverTest(v, f);
  let slivers = (f.length - good.length) / 3;
  let area = 0;
  for (let i = 0; i < good.length; i += 3) {
    if (thin(good[i], good[i + 1], good[i + 2])) slivers++;
    area += len(normal(v, good[i], good[i + 1], good[i + 2])) / 2;
  }
  const edges = new Edges(good, nv);
  const rims = edges.rims();
  const crowded = edges.crowded();
  const disagreeing = edges.disagreeing();
  const parts = shells(good, nv);
  const vol = shellVolumes(v, good, parts);
  const inside = containers(v, good, parts, vol);
  let outward = 0;
  let inward = 0;
  let cavities = 0;
  vol.forEach((x, s) => {
    if (inside[s] !== -1 && x < 0 && vol[inside[s]] > 0) cavities++;
    else if (x > 0) outward++;
    else inward++;
  });
  const same = firstFaces(f);
  let repeats = 0;
  for (let t = 0; t < same.length; t++) if (same[t] !== t) repeats++;
  const closed = good.length > 0 && !rims.length && !crowded;
  const used = new Uint8Array(nv);
  for (const a of f) used[a] = 1;
  const segments = new Float32Array(6 * rims.length);
  rims.forEach((h, i) => { segments.set(point(v, good[h]), 6 * i); segments.set(point(v, good[next(h)]), 6 * i + 3); });
  const box = bounds(v, f);
  return {
    triangles: f.length / 3,
    vertices: used.reduce((n, x) => n + x, 0),
    shells: parts.n,
    cavities,
    holes: holes(v, good, edges),
    openEdges: rims.length,
    crowdedEdges: crowded,
    pinchedVertices: pinched(good, nv, edges),
    slivers,
    repeats,
    facing: !good.length ? 'none' : disagreeing ? 'inconsistent' : !inward ? 'outward' : !outward ? 'inward' : 'mixed',
    closed,
    volume: closed && !disagreeing ? vol.reduce((a, b) => a + b, 0) : null,
    area,
    size: box.size,
    low: box.lo,
    rims: segments,
  };
}
