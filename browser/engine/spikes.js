// Finds spikes: a few points that shoot far out of the surface, or deep into it,
// where the scanner misjudged how far away something was. The surface around one
// carries on as if it weren't there, which is what tells it from the tip of a horn.
import { Edges, bounds, next } from './mesh.js';

const RINGS = 4; // how many rows of points a spike may have
const LEAST = 2000; // points; with fewer, it was drawn and not scanned

/** The points around each point. */
function neighbors(f, nv) {
  const from = new Uint32Array(nv + 1);
  for (const a of f) from[a + 1] += 2;
  for (let i = 0; i < nv; i++) from[i + 1] += from[i];
  const at = from.slice(0, nv);
  const list = new Uint32Array(2 * f.length);
  for (let h = 0; h < f.length; h++) { const [a, b] = [f[h], f[next(h)]]; list[at[a]++] = b; list[at[b]++] = a; }
  return (a) => new Set(list.subarray(from[a], from[a + 1]));
}

/** Lays spikes flat. Returns the points in their new places, how many spikes there
 * were and how far the tallest stuck out. The triangles stay as they are. */
export function flatten(v, f) {
  const nv = v.length / 3;
  const none = { v, count: 0, tallest: 0, moved: new Uint8Array(nv) };
  if (nv < LEAST) return none;
  const long = Math.max(...bounds(v, f).size);
  const from = new Uint32Array(nv + 1); // the triangles around each point
  for (const a of f) from[a + 1]++;
  for (let i = 0; i < nv; i++) from[i + 1] += from[i];
  const slot = from.slice(0, nv);
  const list = new Uint32Array(f.length);
  for (let h = 0; h < f.length; h++) list[slot[f[h]]++] = (h / 3) | 0;
  const rim = new Uint8Array(nv);
  for (const h of new Edges(f, nv).rims()) rim[f[h]] = rim[f[next(h)]] = 1;
  const gap = (a, b) => Math.hypot(v[3 * a] - v[3 * b], v[3 * a + 1] - v[3 * b + 1], v[3 * a + 2] - v[3 * b + 2]);
  const ring = (a) => { const s = new Set(); for (let p = from[a]; p < from[a + 1]; p++) for (let k = 0; k < 3; k++) s.add(f[3 * list[p] + k]); s.delete(a); return s; };

  // Tips: further from the middle of their neighbors than those are from each other.
  const tips = [];
  for (let a = 0; a < nv; a++) {
    const n = from[a + 1] - from[a];
    if (n < 3 || rim[a]) continue;
    let [x, y, z, across] = [0, 0, 0, 0];
    for (let p = from[a]; p < from[a + 1]; p++) {
      const t = 3 * list[p];
      const k = f[t] === a ? 0 : f[t + 1] === a ? 1 : 2;
      const [b, c] = [f[t + ((k + 1) % 3)], f[t + ((k + 2) % 3)]];
      x += v[3 * b]; y += v[3 * b + 1]; z += v[3 * b + 2];
      across += gap(b, c);
    }
    const off = Math.hypot(v[3 * a] - x / n, v[3 * a + 1] - y / n, v[3 * a + 2] - z / n);
    if (off > (0.6 * across) / n && off > 0.001 * long) tips.push([off, a]);
  }
  tips.sort((p, q) => q[0] - p[0]);

  const out = Float64Array.from(v);
  const moved = new Uint8Array(nv);
  let [count, tallest] = [0, 0];
  for (const [, tip] of tips) {
    if (moved[tip]) continue;
    const inside = new Set([tip]);
    let edge = ring(tip);
    for (let k = 1; k <= RINGS; k++) {
      if ([...edge].some((a) => rim[a])) break;
      const wide = new Set();
      for (const a of edge) for (const b of ring(a)) if (!inside.has(b) && !edge.has(b)) wide.add(b);
      const found = judge(v, f, from, list, tip, inside, edge, long);
      if (found) {
        lay(out, inside, edge, ring);
        for (const a of inside) moved[a] = 1;
        count++;
        tallest = Math.max(tallest, found);
        break;
      }
      for (const a of edge) inside.add(a);
      edge = wide;
    }
  }
  // So many that they are how it looks, as on a hairbrush.
  if (moved.reduce((s, x) => s + x, 0) > 0.05 * nv) return none;
  return count ? { v: out, count, tallest, moved } : none;
}

/** How far the tip sticks out if this is a spike: tall and narrow, on a surface
 * that runs level all around its foot. Otherwise 0. */
function judge(v, f, from, list, tip, inside, foot, long) {
  const m = [0, 0, 0];
  for (const a of foot) for (let k = 0; k < 3; k++) m[k] += v[3 * a + k] / foot.size;
  const N = [0, 0, 0];
  let all = 0;
  const seen = new Set();
  for (const a of foot) for (let p = from[a]; p < from[a + 1]; p++) {
    const t = list[p];
    if (seen.has(t)) continue;
    seen.add(t);
    const [i, j, l] = [f[3 * t], f[3 * t + 1], f[3 * t + 2]];
    if (inside.has(i) || inside.has(j) || inside.has(l)) continue;
    const [ux, uy, uz, wx, wy, wz] = [v[3 * j] - v[3 * i], v[3 * j + 1] - v[3 * i + 1], v[3 * j + 2] - v[3 * i + 2], v[3 * l] - v[3 * i], v[3 * l + 1] - v[3 * i + 1], v[3 * l + 2] - v[3 * i + 2]];
    const n = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
    all += Math.hypot(...n);
    for (let k = 0; k < 3; k++) N[k] += n[k];
  }
  const l = Math.hypot(...N);
  if (!all || l < 0.85 * all) return 0;
  for (let k = 0; k < 3; k++) N[k] /= l;
  const tall = Math.abs((v[3 * tip] - m[0]) * N[0] + (v[3 * tip + 1] - m[1]) * N[1] + (v[3 * tip + 2] - m[2]) * N[2]);
  let [r, uneven] = [0, 0];
  for (const a of foot) {
    const d = [0, 1, 2].map((k) => v[3 * a + k] - m[k]);
    const up = d[0] * N[0] + d[1] * N[1] + d[2] * N[2];
    uneven = Math.max(uneven, Math.abs(up));
    r += Math.sqrt(Math.max(0, d[0] ** 2 + d[1] ** 2 + d[2] ** 2 - up * up)) / foot.size;
  }
  return tall > 1.3 * r && tall > 0.004 * long && uneven < 0.25 * tall && r < 0.03 * long ? tall : 0;
}

/** Spreads the points evenly between those around them. */
function lay(out, inside, foot, ring) {
  const m = [0, 0, 0];
  for (const a of foot) for (let k = 0; k < 3; k++) m[k] += out[3 * a + k] / foot.size;
  for (const a of inside) for (let k = 0; k < 3; k++) out[3 * a + k] = m[k];
  for (let turn = 0; turn < 60 && inside.size > 1; turn++) for (const a of inside) {
    const near = ring(a);
    for (let k = 0; k < 3; k++) { let s = 0; for (const b of near) s += out[3 * b + k]; out[3 * a + k] = s / near.size; }
  }
}
