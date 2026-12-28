// Carries sharp edges across a hole. Where an edge runs into a hole on one side and
// comes out on the other, the surfaces on both sides of it are extended until they
// meet. That gives the missing piece of the edge, and it splits the hole into parts
// that each belong to one surface.
import { cross, dist, dot, len } from './mesh.js';

const TURN = Math.cos(0.35); // neighbors that turn by less than 20 degrees are one surface
const SHARP = Math.cos(0.5); // surfaces that meet at less than 29 degrees make no edge worth drawing

/** Solves a small set of equations. */
function solve(M, b) {
  const n = b.length;
  const A = M.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]];
    if (Math.abs(A[i][i]) < 1e-12) return null;
    for (let r = 0; r < n; r++) if (r !== i) { const s = A[r][i] / A[i][i]; for (let k = i; k <= n; k++) A[r][k] -= s * A[i][k]; }
  }
  return A.map((r, i) => r[n] / r[i]);
}

/** A gently curved sheet through some points: a height over a plane. Returns how far
 * a place is above it and which way that is, and how well the points lie on it. */
function sheet(points, normal) {
  const n = points.length;
  const c = [0, 1, 2].map((k) => points.reduce((s, p) => s + p[k], 0) / n);
  const N = normal;
  const a = Math.abs(N[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0];
  let U = cross(N, a);
  const l = len(U);
  U = U.map((x) => x / l);
  const V = cross(N, U);
  const flat = points.map((p) => { const d = p.map((x, k) => x - c[k]); return [dot(d, U), dot(d, V), dot(d, N)]; });
  const size = Math.sqrt(flat.reduce((s, [x, y]) => s + x * x + y * y, 0) / n) || 1;
  const terms = (x, y, many) => (many ? [1, x, y, x * x, x * y, y * y] : [1, x, y]);
  const fit = (many) => {
    const w = many ? 6 : 3;
    const M = Array.from({ length: w }, () => new Array(w).fill(0));
    const b = new Array(w).fill(0);
    for (const [x, y, z] of flat) { const q = terms(x / size, y / size, many); for (let i = 0; i < w; i++) { b[i] += q[i] * z; for (let j = 0; j < w; j++) M[i][j] += q[i] * q[j]; } }
    for (let i = 3; i < w; i++) M[i][i] += 1e-4 * n;
    const x = solve(M, b);
    if (!x) return null;
    const rest = Math.sqrt(flat.reduce((s, [p, q, z]) => { const t = terms(p / size, q / size, many); return s + (z - t.reduce((m, y, i) => m + y * x[i], 0)) ** 2; }, 0) / n);
    return { x: [...x, 0, 0, 0].slice(0, 6), rest };
  };
  const plain = fit(false);
  const bent = fit(true);
  const best = bent && plain && bent.rest < 0.6 * plain.rest ? bent : plain || bent;
  if (!best) return null;
  const q = best.x;
  const over = (p) => {
    const d = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    const [x, y, z] = [dot(d, U) / size, dot(d, V) / size, dot(d, N)];
    const h = q[0] + q[1] * x + q[2] * y + q[3] * x * x + q[4] * x * y + q[5] * y * y;
    const [gx, gy] = [(q[1] + 2 * q[3] * x + q[4] * y) / size, (q[2] + q[4] * x + 2 * q[5] * y) / size];
    const s = Math.sqrt(1 + gx * gx + gy * gy);
    return { up: (z - h) / s, n: [0, 1, 2].map((k) => (N[k] - gx * U[k] - gy * V[k]) / s) };
  };
  return { over, rest: best.rest };
}

/** The place nearest to p that lies on all the sheets, or null. */
function onAll(p, sheets) {
  let q = [...p];
  for (let turn = 0; turn < 12; turn++) {
    const at = sheets.map((s) => s.over(q));
    const M = at.map((a) => at.map((b) => dot(a.n, b.n)));
    const x = solve(M, at.map((a) => -a.up));
    if (!x) return null;
    const by = [0, 1, 2].map((k) => at.reduce((s, a, i) => s + x[i] * a.n[k], 0));
    q = q.map((y, k) => y + by[k]);
    if (!q.every(Number.isFinite)) return null;
    if (len(by) < 1e-9 * (1 + len(q))) break;
  }
  return q;
}

/** Finds the triangles around every point once, for all the holes. */
export function lookAround(v, f) {
  const from = new Uint32Array(v.length / 3 + 1);
  for (const a of f) from[a + 1]++;
  for (let i = 0; i + 1 < from.length; i++) from[i + 1] += from[i];
  const at = from.slice(0, -1);
  const list = new Uint32Array(f.length);
  for (let h = 0; h < f.length; h++) list[at[f[h]]++] = (h / 3) | 0;
  return (a) => list.subarray(from[a], from[a + 1]);
}

/** Splits a hole along the sharp edges that run into it. `ring` holds its rim's
 * points and `first[i]` the triangle next to the rim between i and i + 1. Returns
 * the new points, which come after the rim's own, and the parts: each a loop of
 * points and the surface it belongs to. Null if no edge clearly runs across. */
export function split(v, f, near, ring, first) {
  const n = ring.length;
  if (n < 8 || n > 3000) return null;
  const P = ring.map((a) => [v[3 * a], v[3 * a + 1], v[3 * a + 2]]);
  const gap = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  const edge = P.reduce((s, p, i) => s + gap(p, P[(i + 1) % n]), 0) / n;
  const mid = [0, 1, 2].map((k) => P.reduce((s, p) => s + p[k], 0) / n);
  const wide = 2 * Math.max(...P.map((p) => gap(p, mid)));
  if (wide < 6 * edge) return null; // so small that it makes no difference

  // The triangles in a band around the hole, about as wide as half of it.
  const rings = Math.max(5, Math.min(14, Math.round((0.3 * wide) / edge)));
  const band = new Map();
  let front = new Set(ring);
  const seen = new Set(ring);
  for (let r = 0; r < rings && band.size < 60000; r++) {
    const then = new Set();
    for (const a of front) for (const t of near(a)) if (!band.has(t)) { band.set(t, band.size); for (let k = 0; k < 3; k++) { const b = f[3 * t + k]; if (!seen.has(b)) { seen.add(b); then.add(b); } } }
    front = then;
  }
  const tris = [...band.keys()];
  const count = tris.length;
  let N = [];
  const area = [];
  for (const t of tris) {
    const [a, b, c] = [f[3 * t], f[3 * t + 1], f[3 * t + 2]].map((x) => [v[3 * x], v[3 * x + 1], v[3 * x + 2]]);
    const m = cross(b.map((x, k) => x - a[k]), c.map((x, k) => x - a[k]));
    const l = len(m);
    area.push(l / 2);
    N.push(l ? m.map((x) => x / l) : [0, 0, 0]);
  }
  const beside = tris.map((t) => { const s = []; for (let k = 0; k < 3; k++) for (const o of near(f[3 * t + k])) { const i = band.get(o); if (i !== undefined && !s.includes(i)) s.push(i); } return s; });
  for (let turn = 0; turn < 4; turn++) N = N.map((m, i) => { // evened out, but not across an edge
    const s = [0, 0, 0];
    for (const j of beside[i]) { const d = dot(m, N[j]); if (d > 0.82) { const w = area[j] * (d - 0.82); for (let k = 0; k < 3; k++) s[k] += w * N[j][k]; } }
    const l = len(s);
    return l ? s.map((x) => x / l) : m;
  });
  // Triangles that run on into each other smoothly are one surface.
  const share = new Map();
  tris.forEach((t, i) => { for (let k = 0; k < 3; k++) { const [a, b] = [f[3 * t + k], f[3 * t + ((k + 1) % 3)]]; const key = Math.min(a, b) * 67108864 + Math.max(a, b); if (share.has(key)) share.get(key).push(i); else share.set(key, [i]); } });
  const group = (ok) => {
    const next = Array.from({ length: count }, () => []);
    for (const l of share.values()) if (l.length === 2 && (!ok || (ok[l[0]] && ok[l[1]])) && dot(N[l[0]], N[l[1]]) > TURN) { next[l[0]].push(l[1]); next[l[1]].push(l[0]); }
    const of = new Int32Array(count).fill(-1);
    const sides = [];
    for (let i = 0; i < count; i++) {
      if (of[i] >= 0 || (ok && !ok[i])) continue;
      const mine = [i];
      of[i] = sides.length;
      for (let q = 0; q < mine.length; q++) for (const j of next[mine[q]]) if (of[j] < 0) { of[j] = sides.length; mine.push(j); }
      sides.push(mine);
    }
    return { of, sides };
  };
  const found = draft(group(null));
  if (found) return found;
  // On a real thing the edge is a little round, and one side runs into the other.
  // Then only the parts that stay level for a while count, and the turn is between them.
  const hops = Math.max(2, Math.round((0.12 * wide) / edge));
  const level = new Uint8Array(count);
  const been = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    const mine = [i];
    been[i] = i + 1;
    let ok = true;
    for (let h = 0, q = 0; ok && h < hops; h++) for (const end = mine.length; ok && q < end; q++) for (const b of beside[mine[q]]) if (been[b] !== i + 1) { been[b] = i + 1; mine.push(b); if (dot(N[i], N[b]) < 0.94) { ok = false; break; } }
    level[i] = ok ? 1 : 0;
  }
  return draft(group(level));

  function draft({ of, sides }) {

    // Around the rim: which surface each stretch belongs to. Crumbs join what is next to them.
    const who = Array.from(first, (t) => of[band.get(t)]);
    let runs = [];
    const start = who.findIndex((s, i) => s !== who[(i + n - 1) % n]);
    if (start < 0) return null;
    for (let q = 0; q < n; q++) { const i = (start + q) % n; if (runs.length && runs.at(-1).side === who[i]) runs.at(-1).size++; else runs.push({ side: who[i], at: i, size: 1 }); }
    if (runs.some((r) => r.side < 0 && r.size > 0.3 * n)) return null;
    for (;;) {
      const small = runs.reduce((b, r, i) => ((r.side < 0 || r.size < Math.max(3, 0.04 * n)) && (b < 0 || r.size < runs[b].size) ? i : b), -1);
      if (small < 0) break;
      if (runs.length < 2) return null;
      const [before, after] = [runs[(small + runs.length - 1) % runs.length], runs[(small + 1) % runs.length]];
      const s = runs[small];
      before.size += s.size >> 1;
      after.at = (after.at + n - (s.size - (s.size >> 1))) % n;
      after.size += s.size - (s.size >> 1);
      runs.splice(small, 1);
      for (let i = 0; i < runs.length && runs.length > 1; i++) { const j = (i + 1) % runs.length; if (runs[i].side === runs[j].side) { runs[i].size += runs[j].size; runs.splice(j, 1); i = -1; } }
    }
    const k = runs.length;
    if (k < 2 || k > 4) return null;
    const sheets = new Map();
    for (const { side } of runs) {
      if (sheets.has(side)) continue;
      const ids = new Set(sides[side].flatMap((i) => [f[3 * tris[i]], f[3 * tris[i] + 1], f[3 * tris[i] + 2]]));
      if (ids.size < 12) return null;
      const m = [0, 0, 0];
      for (const i of sides[side]) for (let q = 0; q < 3; q++) m[q] += area[i] * N[i][q];
      const l = len(m);
      if (!l) return null;
      const s = sheet([...ids].map((a) => [v[3 * a], v[3 * a + 1], v[3 * a + 2]]), m.map((x) => x / l));
      if (!s || s.rest > Math.max(0.3 * edge, 0.015 * wide)) return null; // it isn't simple enough to say where it goes from here
      sheets.set(side, s);
    }
    const is = (r) => sheets.get(runs[(r + k) % k].side);

    // Where the edges come in: between stretch r - 1 and stretch r.
    const corners = [];
    const slack = Math.max(1.5 * edge, 0.12 * wide);
    for (let r = 0; r < k; r++) {
      const [a, b] = [is(r - 1), is(r)];
      let [best, at] = [Infinity, runs[r].at];
      for (let q = -3; q <= 3; q++) { const i = (runs[r].at + q + n) % n; const e = Math.abs(a.over(P[i]).up) + Math.abs(b.over(P[i]).up) + 0.05 * edge * Math.abs(q); if (e < best) { best = e; at = i; } }
      const [x, y] = [a.over(P[at]), b.over(P[at])];
      if (best > slack || dot(x.n, y.n) > SHARP) return null;
      corners.push({ i: at, off: null });
    }
    if (new Set(corners.map((c) => c.i)).size < k) return null;

    /** The edge from p to q, as the points between them, or null if it doesn't run that way. */
    const draw = (p, q, two, loose) => {
      const long = gap(p, q);
      const m = Math.max(1, Math.round(long / edge));
      const [e0, e1] = [p, q].map((x) => { const y = onAll(x, two); return y && y.map((z, c) => z - x[c]); });
      if (!e0 || !e1 || len(e0) > slack || (!loose && len(e1) > slack)) return null;
      // It has to leave the rim the way the edge was already running.
      const along = cross(two[0].over(p).n, two[1].over(p).n);
      if (Math.abs(dot(along, q.map((x, c) => x - p[c]))) < 0.6 * len(along) * long) return null;
      const out = [];
      let was = p;
      for (let j = 1; j < m; j++) {
        const t = j / m;
        const line = p.map((x, c) => x + t * (q[c] - x));
        const on = onAll(line, two);
        if (!on) return null;
        const at = on.map((x, c) => x - (1 - t) * e0[c] - t * e1[c]);
        if (gap(at, line) > 0.4 * long || gap(at, was) > 2.2 * edge) return null;
        out.push(at);
        was = at;
      }
      return gap(was, q) > 2.2 * edge ? null : out;
    };
    const extra = [];
    const put = (list) => list.map((p) => { extra.push(p); return n + extra.length - 1; });
    const stretch = (r) => { const [a, b] = [corners[r % k].i, corners[(r + 1) % k].i]; const out = []; for (let i = a; ; i = (i + 1) % n) { out.push(i); if (i === b) break; } return out; };
    const parts = [];
    if (k === 2) {
      const line = draw(P[corners[0].i], P[corners[1].i], [is(0), is(1)]);
      if (!line) return null;
      const ids = put(line); // from corner 0 to corner 1
      parts.push({ loop: [...stretch(0), ...[...ids].reverse()], sheet: is(0) }, { loop: [...stretch(1), ...ids], sheet: is(1) });
    } else if (k === 3) {
      const tip = onAll(mid, [is(0), is(1), is(2)]);
      if (!tip || gap(tip, mid) > 0.8 * wide) return null;
      const lines = [];
      for (let r = 0; r < 3; r++) { const l = draw(P[corners[r].i], tip, [is(r - 1), is(r)], true); if (!l) return null; lines.push(l); }
      const [top] = put([tip]);
      const ids = lines.map(put);
      for (let r = 0; r < 3; r++) { const s = (r + 1) % 3; parts.push({ loop: [...stretch(r), ...ids[s], top, ...[...ids[r]].reverse()], sheet: is(r) }); }
    } else {
      // Two edges, side by side: the stretches between them have to be the same surface.
      let best = null;
      for (const s of [0, 1]) {
        const [a, b] = [is(s + 1), is(s + 3)]; // the one in the middle, from both ends
        if (stretch(s + 1).some((i) => Math.abs(b.over(P[i]).up) > 0.8 * edge) || stretch((s + 3) % 4).some((i) => Math.abs(a.over(P[i]).up) > 0.8 * edge)) continue;
        const [one, two] = [draw(P[corners[s].i], P[corners[s + 1].i], [is(s), a]), draw(P[corners[(s + 2) % 4].i], P[corners[(s + 3) % 4].i], [is(s + 2), a])];
        if (one && two && (!best || one.length + two.length < best.one.length + best.two.length)) best = { s, one, two, a };
      }
      if (!best) return null;
      const { s, one, two, a } = best;
      const [p, q] = [put(one), put(two)];
      parts.push({ loop: [...stretch(s), ...[...p].reverse()], sheet: is(s) }, { loop: [...stretch((s + 2) % 4), ...[...q].reverse()], sheet: is(s + 2) }, { loop: [...stretch(s + 1).slice(0, -1), corners[(s + 2) % 4].i, ...q, ...stretch((s + 3) % 4).slice(0, -1), corners[s].i, ...p], sheet: a });
    }
    if (parts.some((x) => x.loop.length < 3 || new Set(x.loop).size < x.loop.length)) return null;
    return { extra, parts, edge };
  }
}

/** Lays a part's new points on its surface, going along with the rim where that is
 * a little off it. */
export function press(pts, n, { over }) {
  const off = [];
  for (let i = 0; i < n; i++) off.push(over([pts[3 * i], pts[3 * i + 1], pts[3 * i + 2]]).up);
  for (let i = n; i < pts.length / 3; i++) {
    let p = [pts[3 * i], pts[3 * i + 1], pts[3 * i + 2]];
    let [sum, all] = [0, 0];
    for (let j = 0; j < n; j++) { const w = 1 / (dist(pts, i, j) ** 3 + 1e-12); sum += w * off[j]; all += w; }
    for (let turn = 0; turn < 3; turn++) { const { up, n: m } = over(p); p = p.map((x, k) => x + (sum / all - up) * m[k]); }
    for (let k = 0; k < 3; k++) pts[3 * i + k] = p[k];
  }
}
