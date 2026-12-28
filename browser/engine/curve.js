// Rounder patches. A soap film pulls flat, so a hole in a rounded head comes out
// dented. These patches leave the rim the way the scan was already heading, and
// bend as little as they can from there.
import { cross, dot, len, sub } from './mesh.js';

const RINGS = 3; // how many rows of triangles around a hole say which way it was heading

/** Which way the surface faces along the given rims, evened out over a few rows
 * of triangles, since the edge of a scan is its roughest part. */
export function facing(v, f, rims) {
  const slot = new Int32Array(v.length / 3).fill(-1);
  let count = 0;
  for (const a of rims) if (slot[a] < 0) slot[a] = count++;
  const band = [];
  const used = new Uint8Array(f.length / 3);
  for (let ring = 0; ring < RINGS; ring++) {
    const more = [];
    for (let t = 0; t < used.length; t++) if (!used[t] && (slot[f[3 * t]] >= 0 || slot[f[3 * t + 1]] >= 0 || slot[f[3 * t + 2]] >= 0)) { used[t] = 1; more.push(t); }
    for (const t of more) { band.push(t); for (let k = 0; k < 3; k++) if (slot[f[3 * t + k]] < 0) slot[f[3 * t + k]] = count++; }
  }
  let now = new Float64Array(3 * count);
  for (const t of band) {
    const [a, b, c] = [f[3 * t], f[3 * t + 1], f[3 * t + 2]];
    const N = cross(sub(v, b, a), sub(v, c, a));
    for (const x of [a, b, c]) for (let k = 0; k < 3; k++) now[3 * slot[x] + k] += N[k];
  }
  const even = (x) => { for (let i = 0; i < x.length; i += 3) { const l = Math.hypot(x[i], x[i + 1], x[i + 2]) || 1; x[i] /= l; x[i + 1] /= l; x[i + 2] /= l; } return x; };
  even(now);
  for (let round = 0; round < RINGS; round++) {
    const then = new Float64Array(3 * count);
    for (const t of band) {
      const [a, b, c] = [3 * slot[f[3 * t]], 3 * slot[f[3 * t + 1]], 3 * slot[f[3 * t + 2]]];
      for (let k = 0; k < 3; k++) { const s = now[a + k] + now[b + k] + now[c + k]; then[a + k] += s; then[b + k] += s; then[c + k] += s; }
    }
    now = even(then);
  }
  return (a) => { const i = 3 * slot[a]; return [now[i], now[i + 1], now[i + 2]]; };
}

/** How far a patch may follow the surface around it: 1 all the way, 0 not at all.
 * Where the surface has already turned well away from the hole, as it has around
 * an open underside, carrying on would blow a balloon. */
export function trust(P, normals) {
  const n = normals.length;
  const area = [0, 0, 0];
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; const c = cross([P[3 * i] - P[0], P[3 * i + 1] - P[1], P[3 * i + 2] - P[2]], [P[3 * j] - P[0], P[3 * j + 1] - P[1], P[3 * j + 2] - P[2]]); for (let k = 0; k < 3; k++) area[k] += c[k]; }
  const size = len(area);
  if (!size) return { follow: 0, axis: area, turned: Math.PI };
  const axis = area.map((x) => x / size);
  let sum = 0;
  let all = 0;
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; const l = Math.hypot(P[3 * j] - P[3 * i], P[3 * j + 1] - P[3 * i + 1], P[3 * j + 2] - P[3 * i + 2]); sum += (l * (dot(normals[i], axis) + dot(normals[j], axis))) / 2; all += l; }
  const turned = Math.acos(Math.max(-1, Math.min(1, sum / (all || 1))));
  const x = Math.max(0, Math.min(1, (1.3 - turned) / 0.4)); // all the way up to 52 degrees, not at all from 75
  return { follow: x * x * (3 - 2 * x), axis, turned };
}

/** Moves the patch's own points (those from n on) so that it bends least while
 * leaving the rim as asked. `lean[i]` points out of the patch along the scan. */
export function bend(pts, n, tris, lean, cot, follow) {
  const count = pts.length / 3;
  const free = count - n;
  const pull = Array.from({ length: count }, () => new Map());
  const mass = new Float64Array(count);
  for (const [a, b, c] of tris) {
    const third = len(cross(sub(pts, b, a), sub(pts, c, a))) / 6;
    for (const [p, q, r] of [[a, b, c], [b, c, a], [c, a, b]]) {
      const w = cot(p, q, r) / 2;
      pull[p].set(q, (pull[p].get(q) || 0) + w);
      pull[q].set(p, (pull[q].get(p) || 0) + w);
      mass[p] += third;
    }
  }
  const least = 1e-6 * mass.reduce((s, x) => s + x, 0) / count + 1e-300;
  // Row i says how far point i is from the middle of its neighbours. On the rim
  // that has to match the way the scan leaves; elsewhere it should be nothing.
  const rows = pull.map((m) => { const e = [...m].map(([q, w]) => [q, Math.max(w, 1e-3)]); return { e, sum: e.reduce((s, x) => s + x[1], 0) }; });
  const order = byWidth(rows, n);
  const place = new Int32Array(count).fill(-1);
  order.forEach((a, i) => { place[a] = i; });
  const A = new Envelope(free);
  const rhs = [0, 1, 2].map(() => new Float64Array(free));
  const make = [];
  rows.forEach((r, i) => {
    const w = 1 / Math.max(mass[i], least);
    const want = [0, 0, 0];
    if (i < n) {
      const [p, q] = [(i + n - 1) % n, (i + 1) % n];
      const l = (Math.hypot(...sub(pts, i, p)) + Math.hypot(...sub(pts, q, i))) / 2;
      const own = [0, 0, 0]; // the way the patch leaves the rim now, made as long as the other
      for (const [a, x] of r.e) for (let k = 0; k < 3; k++) own[k] += x * (pts[3 * i + k] - pts[3 * a + k]);
      const o = len(own) || 1;
      const mix = own.map((x, k) => ((1 - follow) * x) / o + follow * lean[i][k]);
      const m = len(mix) || 1;
      for (let k = 0; k < 3; k++) want[k] = (mix[k] / m) * l;
    }
    const mine = [];
    const add = (a, x) => { if (a >= n) mine.push([place[a], x]); else for (let k = 0; k < 3; k++) want[k] -= x * pts[3 * a + k]; };
    add(i, r.sum);
    for (const [a, x] of r.e) add(a, -x);
    make.push([mine, w]);
    for (const [a, x] of mine) for (let k = 0; k < 3; k++) rhs[k][a] += w * x * want[k];
  });
  for (const [mine] of make) for (const [a] of mine) for (const [b] of mine) if (b <= a) A.reach(a, b);
  A.open();
  for (const [mine, w] of make) for (const [a, x] of mine) for (const [b, y] of mine) if (b <= a) A.add(a, b, w * x * y);
  if (!A.factor()) return false;
  for (let k = 0; k < 3; k++) { const x = A.solve(rhs[k]); if (!x.every(Number.isFinite)) return false; rhs[k] = x; }
  order.forEach((a, i) => { for (let k = 0; k < 3; k++) pts[3 * a + k] = rhs[k][i]; });
  return true;
}

/** Numbers the free points so that neighbours are close together (Cuthill and McKee, reversed). */
function byWidth(rows, n) {
  const count = rows.length;
  const seen = new Uint8Array(count);
  const spread = (start) => {
    const out = [start];
    seen[start] = 1;
    for (let i = 0; i < out.length; i++) for (const a of rows[out[i]].e.map((x) => x[0]).filter((a) => a >= n && !seen[a]).sort((x, y) => rows[x].e.length - rows[y].e.length)) { seen[a] = 1; out.push(a); }
    return out;
  };
  const all = [];
  for (let i = n; i < count; i++) {
    if (seen[i]) continue;
    const once = spread(i);
    for (const a of once) seen[a] = 0;
    all.push(...spread(once[once.length - 1])); // from the far end, so that the rows stay narrow
  }
  return all.reverse();
}

/** A symmetric matrix that keeps, for each row, only what lies between its first entry and the diagonal. */
class Envelope {
  constructor(n) { this.n = n; this.first = Int32Array.from({ length: n }, (_, i) => i); }
  reach(i, j) { if (j < this.first[i]) this.first[i] = j; }
  open() {
    this.at = new Float64Array(this.n + 1); // where row i would start if it began at column 0
    let size = 0;
    for (let i = 0; i < this.n; i++) { this.at[i] = size - this.first[i]; size += i - this.first[i] + 1; }
    this.x = new Float64Array(size);
  }
  add(i, j, value) { this.x[this.at[i] + j] += value; }
  factor() {
    const { n, first, at, x } = this;
    for (let i = 0; i < n; i++) {
      const row = at[i];
      for (let j = first[i]; j <= i; j++) {
        const other = at[j];
        let s = x[row + j];
        for (let k = Math.max(first[i], first[j]); k < j; k++) s -= x[row + k] * x[other + k];
        if (j < i) x[row + j] = s / x[other + j];
        else { if (!(s > 0)) return false; x[row + i] = Math.sqrt(s); }
      }
    }
    return true;
  }
  solve(b) {
    const { n, first, at, x } = this;
    const y = b.slice();
    for (let i = 0; i < n; i++) { let s = y[i]; for (let k = first[i]; k < i; k++) s -= x[at[i] + k] * y[k]; y[i] = s / x[at[i] + i]; }
    for (let i = n - 1; i >= 0; i--) { y[i] /= x[at[i] + i]; for (let k = first[i]; k < i; k++) y[k] -= x[at[i] + k] * y[i]; }
    return y;
  }
}
