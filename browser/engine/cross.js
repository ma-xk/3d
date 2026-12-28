// Finds triangles that cut through other triangles, with a tree that finds what's near what.
import { cross, dot } from './mesh.js';

/** Sorts triangles into a tree of boxes. Node i covers list[from[i]..to[i]); its
 * children are left[i] and left[i] + 1. `box` has each triangle's own box. */
export function tree(v, f) {
  const n = f.length / 3;
  const box = new Float64Array(6 * n);
  for (let t = 0; t < n; t++) {
    for (let k = 0; k < 3; k++) {
      const a = v[3 * f[3 * t] + k], b = v[3 * f[3 * t + 1] + k], c = v[3 * f[3 * t + 2] + k];
      box[6 * t + k] = Math.min(a, b, c);
      box[6 * t + 3 + k] = Math.max(a, b, c);
    }
  }
  const list = Uint32Array.from({ length: n }, (_, i) => i);
  const most = 2 * n + 2;
  const from = new Uint32Array(most), to = new Uint32Array(most), left = new Uint32Array(most);
  const hull = new Float64Array(6 * most);
  let nodes = 1;
  to[0] = n;
  for (let i = 0; i < nodes; i++) {
    const h = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let p = from[i]; p < to[i]; p++) {
      const b = 6 * list[p];
      for (let k = 0; k < 3; k++) { if (box[b + k] < h[k]) h[k] = box[b + k]; if (box[b + 3 + k] > h[k + 3]) h[k + 3] = box[b + 3 + k]; }
    }
    hull.set(h, 6 * i);
    if (to[i] - from[i] <= 6) continue;
    const size = [h[3] - h[0], h[4] - h[1], h[5] - h[2]];
    const axis = size.indexOf(Math.max(...size));
    const split = h[axis] + h[axis + 3];
    let a = from[i];
    let b = to[i] - 1;
    while (a <= b) {
      const t = list[a];
      if (box[6 * t + axis] + box[6 * t + 3 + axis] < split) a++;
      else { list[a] = list[b]; list[b--] = t; }
    }
    if (a === from[i] || a === to[i]) a = (from[i] + to[i]) >> 1;
    left[i] = nodes;
    from[nodes] = from[i]; to[nodes++] = a;
    from[nodes] = a; to[nodes++] = to[i];
  }
  return { box, list, from, to, left, hull };
}

/** Counts them, or gives up with null after `seconds`. With `only`, just those
 * triangles are tested, each against the whole mesh. */
export function countCrossings(v, f, { only = null, seconds = 20 } = {}) {
  const n = f.length / 3;
  if (!n) return { count: 0, hit: new Uint8Array(0) };
  const { box, list, from, to, left, hull } = tree(v, f);
  const hit = new Uint8Array(n);
  const stack = new Uint32Array(256);
  const stop = performance.now() + 1000 * seconds;
  const probes = only || list;
  for (let q = 0; q < probes.length; q++) {
    if ((q & 1023) === 0 && performance.now() > stop) return null;
    const t = probes[q];
    const b = 6 * t;
    let top = 1;
    stack[0] = 0;
    while (top) {
      const i = stack[--top];
      const h = 6 * i;
      if (hull[h] > box[b + 3] || hull[h + 1] > box[b + 4] || hull[h + 2] > box[b + 5] || hull[h + 3] < box[b] || hull[h + 4] < box[b + 1] || hull[h + 5] < box[b + 2]) continue;
      if (left[i]) { stack[top++] = left[i]; stack[top++] = left[i] + 1; continue; }
      for (let p = from[i]; p < to[i]; p++) {
        const o = list[p];
        if (o === t || (!only && o < t) || (hit[t] && hit[o])) continue;
        const c = 6 * o;
        if (box[c] > box[b + 3] || box[c + 1] > box[b + 4] || box[c + 2] > box[b + 5] || box[c + 3] < box[b] || box[c + 4] < box[b + 1] || box[c + 5] < box[b + 2]) continue;
        if (meet(v, f, t, o)) hit[t] = hit[o] = 1;
      }
    }
  }
  let count = 0;
  for (const x of hit) count += x;
  return { count, hit };
}

function meet(v, f, s, t) {
  const S = [f[3 * s], f[3 * s + 1], f[3 * s + 2]];
  const T = [f[3 * t], f[3 * t + 1], f[3 * t + 2]];
  const shared = S.filter((a) => T.includes(a));
  if (shared.length > 1) return false; // neighbours
  const P = S.map((a) => [v[3 * a], v[3 * a + 1], v[3 * a + 2]]);
  const Q = T.map((a) => [v[3 * a], v[3 * a + 1], v[3 * a + 2]]);
  if (shared.length) { // they touch at a corner, so only the far edges can cut
    const i = S.indexOf(shared[0]);
    const j = T.indexOf(shared[0]);
    return pierces(P[(i + 1) % 3], P[(i + 2) % 3], Q) || pierces(Q[(j + 1) % 3], Q[(j + 2) % 3], P);
  }
  for (let k = 0; k < 3; k++) if (pierces(P[k], P[(k + 1) % 3], Q) || pierces(Q[k], Q[(k + 1) % 3], P)) return true;
  return false;
}

const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const side = (a, b, c, d) => dot(cross(minus(b, a), minus(c, a)), minus(d, a));

/** Does the line from p to q pass through the inside of the triangle? */
function pierces(p, q, [a, b, c]) {
  const sp = side(a, b, c, p);
  const sq = side(a, b, c, q);
  if (sp * sq >= 0) return false;
  // On a flat wall both are only the noise of rounding, not a real crossing.
  const n = cross(minus(b, a), minus(c, a));
  const least = 1e-13 * (Math.abs(n[0]) + Math.abs(n[1]) + Math.abs(n[2])) * (Math.abs(p[0] - a[0]) + Math.abs(p[1] - a[1]) + Math.abs(p[2] - a[2]) + Math.abs(q[0] - a[0]) + Math.abs(q[1] - a[1]) + Math.abs(q[2] - a[2]));
  if (Math.abs(sp) < least || Math.abs(sq) < least) return false;
  const x = side(p, q, a, b);
  const y = side(p, q, b, c);
  const z = side(p, q, c, a);
  return (x > 0 && y > 0 && z > 0) || (x < 0 && y < 0 && z < 0);
}
