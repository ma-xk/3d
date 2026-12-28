// Trims ragged edges. Around an opening a scan often ends in teeth and loose
// strips. This draws an even line along the edge and cuts off what is outside it.
import { clip } from './cut.js';
import { lookAround } from './creases.js';
import { rimLoops } from './fill.js';
import { Edges, bounds, cross, dist, keepFaces, len, shells } from './mesh.js';
import { collapseShort, dropBad, untangle } from './repair.js';

/** Returns the mesh with even edges, and how many edges it trimmed. `may(ids)` says which. */
export function trimEdges(v, f, may = () => true) {
  const nv = v.length / 3;
  const long = Math.max(...bounds(v, f).size);
  const near = lookAround(v, f);
  const high = new Float64Array(nv).fill(1);
  const close = new Float64Array(nv).fill(Infinity); // to the line that decides for this point
  const old = shells(f, nv);
  let trimmed = 0;
  let fine = Infinity;
  for (const loop of rimLoops(f, new Edges(f, nv).rims())) {
    const ids = loop.map((h) => f[h]);
    const n = ids.length;
    if (n < 20 || !may(ids)) continue;
    const P = ids.map((a) => [v[3 * a], v[3 * a + 1], v[3 * a + 2]]);
    const gap = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    const at = [0];
    for (let i = 0; i < n; i++) at.push(at[i] + gap(P[i], P[(i + 1) % n]));
    const round = at[n];
    const edge = round / n;
    // An even line, a point for each edge.
    const m = Math.min(4000, n);
    const w = Math.max(5 * edge, 0.02 * round);
    const sum = P.map((p, i) => (gap(p, P[(i + 1) % n]) + gap(p, P[(i + n - 1) % n])) / 2);
    const line = Array.from({ length: m }, (_, j) => {
      const s = (j / m) * round;
      let i0 = 0;
      for (let step = n; step > 1;) { step = Math.ceil(step / 2); if (i0 + step < n && at[i0 + step] <= s) i0 += step; }
      const c = [0, 0, 0];
      let all = 0;
      for (const way of [1, -1]) for (let k = way > 0 ? 0 : 1; k < n / 2; k++) {
        const i = (i0 + way * k + n) % n;
        let d = Math.abs(at[i] - s);
        d = Math.min(d, round - d);
        if (d > 2.5 * w) break;
        const g = sum[i] * Math.exp(-0.5 * (d / w) ** 2);
        all += g;
        for (let q = 0; q < 3; q++) c[q] += g * P[i][q];
      }
      return c.map((x) => x / all);
    });
    // How far each point of the surface near it is inside the line.
    const nearest = (p, from, most) => { let [b, d] = [-1, Infinity]; for (let k = -most; k <= most; k++) { const j = (from + k + 2 * m) % m; const x = gap(p, line[j]); if (x < d) { d = x; b = j; } } return [b, d]; };
    const side = (a, from, most) => {
      const p = [v[3 * a], v[3 * a + 1], v[3 * a + 2]];
      const [j, d] = nearest(p, from, most);
      const t = line[(j + 1) % m].map((x, k) => x - line[(j + m - 1) % m][k]);
      const N = [0, 0, 0];
      const seen = new Set([a]);
      for (const x of near(a)) for (let k = 0; k < 3; k++) seen.add(f[3 * x + k]);
      for (const y of seen) for (const x of near(y)) { const [q, r, s] = [f[3 * x], f[3 * x + 1], f[3 * x + 2]].map((z) => [v[3 * z], v[3 * z + 1], v[3 * z + 2]]); const c = cross(r.map((z, k) => z - q[k]), s.map((z, k) => z - q[k])); for (let k = 0; k < 3; k++) N[k] += c[k]; }
      const in_ = cross(N, t); // the surface lies to the left of its rim
      const l = len(in_) || 1;
      return { j, d, s: in_.reduce((q, x, k) => q + x * (p[k] - line[j][k]), 0) / l };
    };
    const reach = Math.max(6, Math.ceil((2.5 * w) / edge));
    const off = ids.map((a, i) => side(a, Math.round((at[i] / round) * m) % m, reach));
    const by = off.map((o) => Math.abs(o.s)).sort((a, b) => a - b);
    const rough = by[n >> 1]; // on an even edge nearly all of it is on the line
    if (rough < 0.15 * edge) continue;
    const deep = Math.min(2.5 * rough, off.map((o) => o.s).sort((a, b) => a - b)[Math.floor(0.93 * n)], 0.03 * long, 0.08 * round);
    if (!(deep > 0.1 * edge)) continue;
    // Cut that far in, so that what is left has no notches either.
    const queue = ids.map((a, i) => [a, off[i].j]);
    const seen = new Set(ids);
    const far = 3 * deep + 3 * edge;
    for (let q = 0; q < queue.length; q++) {
      const [a, from] = queue[q];
      const o = side(a, from, q < n ? reach : 6);
      if (o.d > far) continue;
      if (o.d < close[a]) { close[a] = o.d; const h = o.s - deep; high[a] = Math.abs(h) < 0.12 * edge ? 0 : h; }
      for (const x of near(a)) for (let k = 0; k < 3; k++) { const b = f[3 * x + k]; if (!seen.has(b)) { seen.add(b); queue.push([b, o.j]); } }
    }
    trimmed++;
    fine = Math.min(fine, edge);
  }
  if (!trimmed) return { v, f, trimmed: 0 };
  let r = clip(v, f, high);
  const u = untangle(r.v, dropBad(collapseShort(r.v, dropBad(r.f).f, 0.3 * fine).f).f); // without the slivers a cut leaves
  // Teeth that are cut off can leave crumbs behind.
  const g = dropBad(u.f).f;
  const parts = shells(g, u.v.length / 3);
  if (parts.n > old.n) { const least = Math.min(...old.size, 200); r = { v: u.v, f: keepFaces(g, (t) => parts.size[parts.of[t]] >= least) }; } else r = { v: u.v, f: g };
  return { ...r, trimmed };
}
