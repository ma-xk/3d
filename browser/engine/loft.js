// Joins two open rims that run alongside each other all the way round, with a band
// of triangles between them, whichever way their surfaces lean.
import { rimLoops } from './fill.js';
import { Edges, bounds, dist, next } from './mesh.js';

const MOST = 6e6; // pairs of points to weigh against each other

/** The cheapest band between two loops of points. They run opposite ways, as rims
 * that face each other do. */
function band(v, one, two) {
  let [best, i0, j0] = [Infinity, 0, 0];
  for (let i = 0; i < one.length; i += Math.max(1, one.length >> 6)) for (let j = 0; j < two.length; j++) { const d = dist(v, one[i], two[j]); if (d < best) { best = d; i0 = i; j0 = j; } }
  const A = [...one.slice(i0), ...one.slice(0, i0 + 1)];
  const B = [...two.slice(0, j0 + 1).reverse(), ...two.slice(j0).reverse()]; // the same way round as A
  const [n, m] = [A.length, B.length];
  if (n * m > MOST) return null;
  const cost = new Float64Array(n * m).fill(Infinity);
  const down = new Uint8Array(n * m);
  cost[0] = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
    if (!i && !j) continue;
    const d = dist(v, A[i], B[j]) ** 2;
    const a = i ? cost[(i - 1) * m + j] : Infinity;
    const b = j ? cost[i * m + j - 1] : Infinity;
    cost[i * m + j] = d + Math.min(a, b);
    down[i * m + j] = a < b ? 1 : 0;
  }
  const out = [];
  for (let i = n - 1, j = m - 1; i || j;) {
    if (down[i * m + j]) { out.push(A[i], A[i - 1], B[j]); i--; } else { out.push(A[i], B[j - 1], B[j]); j--; }
  }
  return out;
}

/** Joins every two rims that belong together: each is the nearest to the other
 * nearly all the way round, no further than `most`. `may(a, b)` gets the points of
 * two rims and can keep them apart. */
export function loft(v, f, most, may = () => true) {
  const edges = new Edges(f, v.length / 3);
  const loops = rimLoops(f, edges.rims()).filter((l) => l.length > 2).map((l) => l.map((h) => f[h]));
  if (loops.length < 2 || loops.length > 400) return { f, joined: 0 };
  const boxes = loops.map((l) => { const b = bounds(v, Uint32Array.from(l)); return [b.lo, b.lo.map((x, k) => x + b.size[k])]; });
  const near = (i, j) => { // the share of rim i that has rim j close by, and how close on the whole
    if ([0, 1, 2].some((k) => boxes[i][0][k] > boxes[j][1][k] + most || boxes[j][0][k] > boxes[i][1][k] + most)) return null;
    const step = Math.max(1, loops[i].length / 150);
    let [on, sum, n] = [0, 0, 0];
    for (let q = 0; q < loops[i].length; q += step, n++) { let d = Infinity; for (const b of loops[j]) d = Math.min(d, dist(v, loops[i][Math.floor(q)], b)); if (d <= most) { on++; sum += d; } }
    return on > 0.9 * n ? sum / on : null;
  };
  const pairs = [];
  for (let i = 0; i < loops.length; i++) for (let j = 0; j < i; j++) { const a = near(i, j); const b = a === null ? null : near(j, i); if (b !== null && may(loops[i], loops[j])) pairs.push([Math.max(a, b), i, j]); }
  pairs.sort((a, b) => a[0] - b[0]);
  const used = new Set();
  const more = [];
  let joined = 0;
  for (const [, i, j] of pairs) {
    if (used.has(i) || used.has(j)) continue;
    const t = band(v, loops[i], loops[j]);
    if (!t) continue;
    used.add(i).add(j);
    for (const x of t) more.push(x);
    joined++;
  }
  const g = new Uint32Array(f.length + more.length);
  g.set(f);
  g.set(more, f.length);
  return { f: g, joined };
}
