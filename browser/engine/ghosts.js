// A tracker that slips makes the scanner lay the same surface down twice, a little
// apart. This finds pieces that are copies of others, and puts them back where they
// belong, so that whatever is double can be trimmed off.
import { carry, follow, nudge, STAY } from './align.js';
import { finder } from './hollow.js';
import { Edges, bounds, shellVolumes, shells } from './mesh.js';
import { within } from './inner.js';

const SOME = 900; // places on a piece to compare

/** Returns the points with every copy moved onto what it's a copy of, one triangle
 * of each copy, and how far off the worst one was. */
export function settleGhosts(v, f) {
  const parts = shells(f, v.length / 3);
  const none = { v, copies: [], off: 0 };
  if (parts.n < 2 || parts.n > 200) return none;
  const long = Math.max(...bounds(v, f).size);
  const own = Array.from({ length: parts.n }, () => []);
  const area = new Float64Array(parts.n);
  const nt = f.length / 3;
  const N = new Float64Array(3 * nt);
  for (let t = 0; t < nt; t++) {
    const [a, b, c] = [3 * f[3 * t], 3 * f[3 * t + 1], 3 * f[3 * t + 2]];
    const [ux, uy, uz, wx, wy, wz] = [v[b] - v[a], v[b + 1] - v[a + 1], v[b + 2] - v[a + 2], v[c] - v[a], v[c + 1] - v[a + 1], v[c + 2] - v[a + 2]];
    const n = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
    const l = Math.hypot(...n) || 1;
    for (let k = 0; k < 3; k++) N[3 * t + k] = n[k] / l;
    area[parts.of[t]] += l / 2;
    own[parts.of[t]].push(t);
  }
  const all = area.reduce((s, x) => s + x, 0);
  const open = new Set(new Edges(f, v.length / 3).rims().map((h) => parts.of[(h / 3) | 0]));
  const vol = shellVolumes(v, f, parts);
  const order = Array.from(area, (_, i) => i).sort((a, b) => (Math.abs(area[a] - area[b]) < 0.01 * area[a] ? a - b : area[b] - area[a])); // of two alike, the first is the real one
  let out = v;
  const copies = [];
  let off = 0;
  const stay = [order[0]]; // whatever isn't a copy
  for (const s of order.slice(1)) {
    if (area[s] < 0.02 * all || own[s].length < 60) continue;
    const g = new Uint32Array(3 * stay.reduce((n, p) => n + own[p].length, 0));
    const from = [];
    for (const p of stay) for (const t of own[p]) { for (let k = 0; k < 3; k++) g[3 * from.length + k] = f[3 * t + k]; from.push(t); }
    const m = match(v, f, N, own[s], finder(v, g), from, long);
    if (m && solid(v, g, m, open.has(s) || stay.some((p) => open.has(p)) || vol[s] < 0)) {
      if (out === v) out = Float64Array.from(v);
      const mine = [...new Set(own[s].flatMap((t) => [f[3 * t], f[3 * t + 1], f[3 * t + 2]]))];
      const at = new Float64Array(3 * mine.length);
      mine.forEach((a, i) => { for (let k = 0; k < 3; k++) at[3 * i + k] = v[3 * a + k]; });
      const to = carry(at, m.move);
      mine.forEach((a, i) => { for (let k = 0; k < 3; k++) out[3 * a + k] = to[3 * i + k]; });
      copies.push(own[s][0]);
      off = Math.max(off, m.by);
    } else stay.push(s);
  }
  return copies.length ? { v: out, copies, off } : none;
}

/** Two closed things can only be one if they are partly in the same place. Coins in
 * a stack are the same shape a small step apart, and are still two coins. */
function solid(v, g, { spots }, open) {
  if (open) return true;
  const inside = within(v, g);
  const some = spots.filter((_, i) => i % 6 === 0);
  return some.filter((p) => inside(...p)).length > 0.2 * some.length;
}

/** The small move that lays a piece on the rest, if it then fits closely all over. */
function match(v, f, N, own, find, from, long) {
  const step = Math.max(1, own.length / SOME);
  const spots = [];
  const faces = [];
  const [lo, hi] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (let i = 0; i < own.length; i += step) {
    const t = own[Math.floor(i)];
    const p = [0, 1, 2].map((k) => (v[3 * f[3 * t] + k] + v[3 * f[3 * t + 1] + k] + v[3 * f[3 * t + 2] + k]) / 3);
    spots.push(p);
    faces.push([N[3 * t], N[3 * t + 1], N[3 * t + 2]]);
    for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
  }
  const wide = hi.map((x, k) => x - lo[k]).sort((a, b) => b - a)[1];
  const far = Math.min(0.08 * long, 0.25 * wide); // further than this and it's a second thing, not a second look
  let m = { R: STAY.R, t: STAY.t };
  const turned = (n) => [0, 1, 2].map((k) => m.R[3 * k] * n[0] + m.R[3 * k + 1] * n[1] + m.R[3 * k + 2] * n[2]);
  const pairs = (reach) => {
    const list = [];
    const now = carry(Float64Array.from(spots.flat()), m);
    spots.forEach((_, i) => {
      const n = turned(faces[i]);
      const q = find(now[3 * i], now[3 * i + 1], now[3 * i + 2], reach, (t) => { const u = 3 * from[t]; return n[0] * N[u] + n[1] * N[u + 1] + n[2] * N[u + 2] > 0.6; });
      if (q) { const u = 3 * from[q.t]; list.push({ p: [now[3 * i], now[3 * i + 1], now[3 * i + 2]], q: [q.x, q.y, q.z], n: [N[u], N[u + 1], N[u + 2]], d: q.d }); }
    });
    return list;
  };
  const middle = (list) => { const d = list.map((x) => x.d).sort((a, b) => a - b); return d[d.length >> 1]; };
  let list = pairs(1.3 * far);
  if (list.length < 0.6 * spots.length) return null;
  const start = middle(list);
  for (let r = 0; r < 40; r++) {
    const usual = Math.max(2.5 * middle(list), 1e-6 * long);
    for (const x of list) x.w = 1 / (1 + (x.d / usual) ** 2);
    const c = [0, 1, 2].map((k) => list.reduce((s, x) => s + x.p[k], 0) / list.length);
    const s = nudge(list, c, long);
    if (!s) return null;
    m = follow(s, m);
    list = pairs(Math.max(6 * middle(list), 0.01 * long));
    if (list.length < 0.3 * spots.length) return null;
    if (s.by < 1e-6 * long && r > 4) break;
  }
  const rest = middle(list);
  const fits = list.filter((x) => x.d < Math.max(4 * rest, 0.003 * long)).length / spots.length;
  const now = carry(Float64Array.from(spots.flat()), m);
  const by = spots.reduce((s, p, i) => Math.max(s, Math.hypot(now[3 * i] - p[0], now[3 * i + 1] - p[1], now[3 * i + 2] - p[2])), 0);
  if (rest > 0.0025 * long || rest > Math.max(0.35 * start, 2e-4 * long) || fits < 0.6 || by > far) return null;
  return { move: m, by, spots };
}
