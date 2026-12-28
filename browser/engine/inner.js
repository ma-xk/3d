// What a closed model has inside it that no one will ever see: solids that float
// in it, and the ends of parts that run through its wall.
import { countCrossings, tree } from './cross.js';
import { containers, keepFaces, shellVolumes, shells } from './mesh.js';

/** Tells whether a place is inside a closed surface. `only(t)` can leave triangles
 * out. Looks along three ways and goes with the most, in case one grazes an edge. */
export function within(v, f) {
  const { list, from, to, left, hull } = tree(v, f);
  const stack = new Uint32Array(256);
  const wrap = (x, y, z, a, only) => {
    const [b, c] = [(a + 1) % 3, (a + 2) % 3];
    const P = [x, y, z];
    const [pa, pb, pc] = [P[a], P[b], P[c]];
    let turns = 0;
    let top = 1;
    stack[0] = 0;
    while (top) {
      const i = stack[--top];
      const h = 6 * i;
      if (hull[h + 3 + a] < pa || hull[h + b] > pb || hull[h + 3 + b] < pb || hull[h + c] > pc || hull[h + 3 + c] < pc) continue;
      if (left[i]) { stack[top++] = left[i]; stack[top++] = left[i] + 1; continue; }
      for (let q = from[i]; q < to[i]; q++) {
        const t = list[q];
        if (only && !only(t)) continue;
        const [i0, i1, i2] = [3 * f[3 * t], 3 * f[3 * t + 1], 3 * f[3 * t + 2]];
        const edge = (m, n) => (v[n + b] - v[m + b]) * (pc - v[m + c]) - (v[n + c] - v[m + c]) * (pb - v[m + b]);
        const [w0, w1, w2] = [edge(i1, i2), edge(i2, i0), edge(i0, i1)];
        const up = w0 > 0 && w1 > 0 && w2 > 0;
        if (!up && !(w0 < 0 && w1 < 0 && w2 < 0)) continue;
        if ((w0 * v[i0 + a] + w1 * v[i1 + a] + w2 * v[i2 + a]) / (w0 + w1 + w2) > pa) turns += up ? 1 : -1;
      }
    }
    return turns;
  };
  return (x, y, z, only = null) => (wrap(x, y, z, 0, only) > 0) + (wrap(x, y, z, 1, only) > 0) + (wrap(x, y, z, 2, only) > 0) > 1;
}

/** Takes out solids that are wholly inside another one. A slicer fills both, so
 * they make no difference to the print. A space inside, and what floats in it, stays. */
export function dropInner(v, f) {
  const parts = shells(f, v.length / 3);
  if (parts.n < 2 || parts.n > 40) return { f, dropped: 0 };
  const vol = shellVolumes(v, f, parts);
  const inside = containers(v, f, parts, vol);
  const lost = new Set();
  for (let s = 0; s < parts.n; s++) if (inside[s] >= 0 && vol[s] > 0 && vol[inside[s]] > 0) lost.add(s);
  if (!lost.size) return { f, dropped: 0 };
  const x = countCrossings(v, f, { seconds: 8 });
  if (!x) return { f, dropped: 0 };
  x.hit.forEach((h, t) => { if (h) lost.delete(parts.of[t]); }); // it comes out somewhere
  for (let s = 0; s < parts.n; s++) if (vol[s] < 0 && lost.has(inside[s])) lost.add(s); // a hollow one goes with its hollow
  return lost.size ? { f: keepFaces(f, (t) => !lost.has(parts.of[t])), dropped: lost.size } : { f, dropped: 0 };
}

/** Where closed pieces run into each other, takes out what is inside another one,
 * and the triangles that cut through. What's left are narrow gaps to stitch. */
export function openJoints(v, f) {
  const nv = v.length / 3;
  const parts = shells(f, nv);
  if (parts.n < 2 || parts.n > 40) return null;
  const x = countCrossings(v, f, { seconds: 8 });
  if (!x?.count) return null;
  const vol = shellVolumes(v, f, parts);
  const met = new Set();
  x.hit.forEach((h, t) => { if (h) met.add(parts.of[t]); });
  if (met.size < 2 || [...met].some((s) => vol[s] < 0)) return null;
  const inside = within(v, f);
  const gone = new Uint8Array(f.length / 3);
  for (let t = 0; t < gone.length; t++) {
    const s = parts.of[t];
    if (!met.has(s)) continue;
    if (x.hit[t]) { gone[t] = 1; continue; }
    const m = [0, 1, 2].map((k) => (v[3 * f[3 * t] + k] + v[3 * f[3 * t + 1] + k] + v[3 * f[3 * t + 2] + k]) / 3);
    if (inside(...m, (o) => parts.of[o] !== s && met.has(parts.of[o]))) gone[t] = 1;
  }
  return { f: keepFaces(f, (t) => !gone[t]), met: met.size };
}
