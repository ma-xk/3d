// Changes to one part of a scan: whatever someone brushed over or drew around.
// A selection is kept as the triangles themselves, three corners each, placed as
// the file has them. So it still fits after the scan is turned, resized or cut.
import { finder } from './hollow.js';
import { keepFaces, len, normal } from './mesh.js';
import { smooth } from './smooth.js';

const unit = (n) => { const l = len(n); return l ? n.map((x) => x / l) : null; };

/** Bumps go, not just noise, so edges get less protection than when the whole scan is smoothed. */
const STRONG = { edge: 1.3, turns: 20, moves: 24, cap: 0.02 };

/** Tells whether a place that faces `n` is on the selection. */
function on(spots, near) {
  const f = Uint32Array.from({ length: spots.length / 3 }, (_, i) => i);
  const find = finder(spots, f);
  const N = [];
  for (let t = 0; t < f.length; t += 3) N.push(unit(normal(spots, t, t + 1, t + 2)) || [0, 0, 0]);
  return (x, y, z, n) => Boolean(find(x, y, z, near, (t) => N[t][0] * n[0] + N[t][1] * n[1] + N[t][2] * n[2] > 0.3));
}

/** The triangles without the ones that were selected. `loose` is for a selection
 * made on a surface that had been rebuilt, which is only near the scan. */
export function removeSpots(v, f, spots, long, loose = false) {
  if (!spots.length) return f;
  const here = on(spots, (loose ? 6e-3 : 2e-5) * long);
  return keepFaces(f, (t) => {
    const [a, b, c] = [f[3 * t], f[3 * t + 1], f[3 * t + 2]];
    const n = unit(normal(v, a, b, c));
    if (!n) return true;
    const m = [0, 1, 2].map((k) => (v[3 * a + k] + v[3 * b + k] + v[3 * c + k]) / 3);
    return !here(...m, n);
  });
}

/** Which points to smooth: the ones on the selection, wherever they are by now.
 * `was` is where the scan had them. */
export function spotPoints(was, f, spots, long, loose = false) {
  const here = on(spots, (loose ? 6e-3 : 1e-3) * long);
  const nv = was.length / 3;
  const N = new Float64Array(was.length);
  for (let t = 0; t < f.length; t += 3) { const n = normal(was, f[t], f[t + 1], f[t + 2]); for (let k = 0; k < 3; k++) for (let x = 0; x < 3; x++) N[3 * f[t + k] + x] += n[x]; }
  const yes = new Uint8Array(nv);
  for (let a = 0; a < nv; a++) { const n = unit([N[3 * a], N[3 * a + 1], N[3 * a + 2]]); if (n && here(was[3 * a], was[3 * a + 1], was[3 * a + 2], n)) yes[a] = 1; }
  return yes;
}

/** Evens out the chosen points and leaves the rest exactly where they are. Only
 * the triangles around them are worked on, so a big scan costs no more. */
export function smoothSpots(v, f, yes, long) {
  const near = Uint8Array.from(yes);
  for (let ring = 0; ring < 3; ring++) { const then = near.slice(); for (let t = 0; t < f.length; t += 3) if (then[f[t]] || then[f[t + 1]] || then[f[t + 2]]) near[f[t]] = near[f[t + 1]] = near[f[t + 2]] = 1; }
  const name = new Int32Array(v.length / 3).fill(-1);
  const ids = [];
  const g = [];
  for (let t = 0; t < f.length; t += 3) if (near[f[t]] && near[f[t + 1]] && near[f[t + 2]]) for (let k = 0; k < 3; k++) { const a = f[t + k]; if (name[a] < 0) { name[a] = ids.length; ids.push(a); } g.push(name[a]); }
  const w = new Float64Array(3 * ids.length);
  ids.forEach((a, i) => { for (let k = 0; k < 3; k++) w[3 * i + k] = v[3 * a + k]; });
  const moved = smooth(w, Uint32Array.from(g), STRONG, long, (i) => !yes[ids[i]]);
  const out = Float64Array.from(v);
  ids.forEach((a, i) => { if (yes[a]) for (let k = 0; k < 3; k++) out[3 * a + k] = moved[3 * i + k]; });
  return out;
}
