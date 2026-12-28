// Joins a point cloud into a surface. A scanner sees dots, and a mesh is those dots
// joined up. Each dot's neighbors say which way the surface faces there, so every
// dot becomes a small flat patch. A grid averages the patches, and the surface goes
// where that average is zero. Where there are no dots there is no surface, so gaps in
// the scan stay holes, to be closed like any other.
import { surface } from './field.js';
import { Edges, Groups, bounds, keepFaces, next, shells } from './mesh.js';
import { compact, dropBad } from './repair.js';

const K = 16; // how many neighbors say which way a dot faces
const REACH = 2.5; // how far a dot's patch goes, in gaps between dots

/** Finds the dots nearest to a place. The dots are put in the tree's own order. */
function forest(v) {
  const n = v.length / 3;
  const order = Uint32Array.from({ length: n }, (_, i) => i);
  const axis = new Uint8Array(n);
  const jobs = [[0, n]];
  while (jobs.length) {
    const [lo, hi] = jobs.pop();
    if (hi - lo <= 8) continue;
    let [k, wide] = [0, -1];
    for (let c = 0; c < 3; c++) {
      let [a, b] = [Infinity, -Infinity];
      for (let i = lo; i < hi; i++) { const x = v[3 * order[i] + c]; if (x < a) a = x; if (x > b) b = x; }
      if (b - a > wide) { wide = b - a; k = c; }
    }
    const mid = (lo + hi) >> 1;
    let [l, r] = [lo, hi - 1];
    while (l < r) { // puts the middle one in the middle, smaller before it and larger after
      const x = v[3 * order[(l + r) >> 1] + k];
      let [i, j] = [l, r];
      while (i <= j) {
        while (v[3 * order[i] + k] < x) i++;
        while (v[3 * order[j] + k] > x) j--;
        if (i <= j) { const o = order[i]; order[i++] = order[j]; order[j--] = o; }
      }
      if (mid <= j) r = j; else if (mid >= i) l = i; else break;
    }
    axis[mid] = k;
    jobs.push([lo, mid], [mid + 1, hi]);
  }
  const p = new Float64Array(3 * n);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) p[3 * i + k] = v[3 * order[i] + k];
  const id = new Uint32Array(512);
  const d2 = new Float64Array(512);
  let [x, y, z, most, count] = [0, 0, 0, 0, 0];
  let far = 0;
  const look = (i) => {
    const d = (p[3 * i] - x) ** 2 + (p[3 * i + 1] - y) ** 2 + (p[3 * i + 2] - z) ** 2;
    if (d >= far) return;
    let j = count < most ? count++ : most - 1;
    for (; j && d2[j - 1] > d; j--) { d2[j] = d2[j - 1]; id[j] = id[j - 1]; }
    d2[j] = d; id[j] = i;
    if (count === most) far = d2[most - 1];
  };
  const walk = (lo, hi) => {
    if (hi - lo <= 8) { for (let i = lo; i < hi; i++) look(i); return; }
    const mid = (lo + hi) >> 1;
    const k = axis[mid];
    const s = (k === 0 ? x : k === 1 ? y : z) - p[3 * mid + k];
    if (s < 0) walk(lo, mid); else walk(mid + 1, hi);
    if (s * s < far) { look(mid); if (s < 0) walk(mid + 1, hi); else walk(lo, mid); }
  };
  /** Up to `m` dots within `reach`, nearest first, in id and d2. Returns how many. */
  const near = (a, b, c, m, reach = Infinity) => { x = a; y = b; z = c; most = m; count = 0; far = reach * reach; walk(0, n); return count; };
  return { p, order, near, id, d2 };
}

/** The direction a patch of dots is thinnest in and where its middle is, in `out`,
 * and how thick it is there. */
function flattest(p, id, n, out) {
  let [mx, my, mz] = [0, 0, 0];
  for (let i = 0; i < n; i++) { const a = 3 * id[i]; mx += p[a]; my += p[a + 1]; mz += p[a + 2]; }
  mx /= n; my /= n; mz /= n;
  let [a, b, c, d, e, f] = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < n; i++) { const q = 3 * id[i]; const x = p[q] - mx, y = p[q + 1] - my, z = p[q + 2] - mz; a += x * x; b += x * y; c += x * z; d += y * y; e += y * z; f += z * z; }
  out[3] = mx; out[4] = my; out[5] = mz;
  // The smallest root of the 3 by 3 matrix's own equation, then what it leaves alone.
  const m = (a + d + f) / 3;
  const q = Math.sqrt(((a - m) ** 2 + (d - m) ** 2 + (f - m) ** 2 + 2 * (b * b + c * c + e * e)) / 6) || 1e-300;
  const [A, B, C, D, E, F] = [(a - m) / q, b / q, c / q, (d - m) / q, e / q, (f - m) / q];
  const half = (A * (D * F - E * E) - B * (B * F - E * C) + C * (B * E - D * C)) / 2;
  const low = m + 2 * q * Math.cos(Math.acos(Math.max(-1, Math.min(1, half))) / 3 + (2 * Math.PI) / 3);
  const [r, s, t] = [a - low, d - low, f - low];
  const ways = [[b * e - c * s, c * b - r * e, r * s - b * b], [b * t - c * e, c * c - r * t, r * e - b * c], [s * t - e * e, e * c - b * t, b * e - s * c]];
  let best = 0;
  for (const w of ways) { const l = Math.hypot(w[0], w[1], w[2]); if (l > best) { best = l; out[0] = w[0] / l; out[1] = w[1] / l; out[2] = w[2] / l; } }
  if (!best) { out[0] = 0; out[1] = 0; out[2] = 1; }
  return Math.sqrt(Math.max(0, low) / n);
}

/** One dot for each box of a grid that has any, in the middle of those it had. */
function thin({ v, n, rgb }, size) {
  const { lo } = bounds(v, Uint32Array.from({ length: v.length / 3 }, (_, i) => i));
  const at = new Map();
  const sums = [];
  for (let i = 0; i < v.length / 3; i++) {
    const [x, y, z] = [0, 1, 2].map((k) => Math.floor((v[3 * i + k] - lo[k]) / size));
    const key = (x * 131072 + y) * 131072 + z;
    let j = at.get(key);
    if (j === undefined) { at.set(key, (j = sums.length)); sums.push(new Float64Array(10)); }
    const s = sums[j];
    for (let k = 0; k < 3; k++) { s[k] += v[3 * i + k]; if (n) s[3 + k] += n[3 * i + k]; if (rgb) s[6 + k] += rgb[3 * i + k]; }
    s[9]++;
  }
  const take = (from, unit) => { const out = new Float64Array(3 * sums.length); sums.forEach((s, i) => { const l = unit ? Math.hypot(s[3], s[4], s[5]) || 1 : s[9]; for (let k = 0; k < 3; k++) out[3 * i + k] = s[from + k] / l; }); return out; };
  return { v: take(0), n: n && take(3, true), rgb: rgb && take(6) };
}

/** Turns the patches so they all face the same side: each takes after a neighbor,
 * starting with the ones that agree best. Then each part of the scan is turned so
 * that its outermost dots face out. */
function agree(p, N, links, each) {
  const n = p.length / 3;
  const part = new Int32Array(n).fill(-1);
  const heap = Array.from({ length: 129 }, () => []); // pairs, by how well they agree
  let parts = 0;
  const ways = [];
  for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) if (x || y || z) ways.push([x, y, z].map((a) => a / Math.hypot(x, y, z)));
  for (let first = 0; first < n; first++) {
    if (part[first] !== -1) continue;
    const mine = [];
    let low = 0;
    const add = (i) => {
      part[i] = parts;
      mine.push(i);
      for (let e = i * each; e < (i + 1) * each; e++) {
        const j = links[e];
        if (j === i || part[j] !== -1) continue;
        const [x, y, z] = [p[3 * j] - p[3 * i], p[3 * j + 1] - p[3 * i + 1], p[3 * j + 2] - p[3 * i + 2]];
        const l = Math.hypot(x, y, z) || 1;
        const same = Math.abs(N[3 * i] * N[3 * j] + N[3 * i + 1] * N[3 * j + 1] + N[3 * i + 2] * N[3 * j + 2]);
        const over = Math.max(Math.abs(x * N[3 * i] + y * N[3 * i + 1] + z * N[3 * i + 2]), Math.abs(x * N[3 * j] + y * N[3 * j + 1] + z * N[3 * j + 2])) / l; // the far side of a thin wall is straight behind
        const w = Math.min(128, Math.round(64 * (1 - same + over)));
        heap[w].push(i, j);
        if (w < low) low = w;
      }
    };
    add(first);
    for (;;) {
      while (low < 129 && !heap[low].length) low++;
      if (low === 129) break;
      const j = heap[low].pop();
      const i = heap[low].pop();
      if (part[j] !== -1) continue;
      if (N[3 * i] * N[3 * j] + N[3 * i + 1] * N[3 * j + 1] + N[3 * i + 2] * N[3 * j + 2] < 0) for (let k = 0; k < 3; k++) N[3 * j + k] *= -1;
      add(j);
    }
    let vote = 0;
    for (const [x, y, z] of ways) {
      let [most, at] = [-Infinity, 0];
      for (const i of mine) { const d = p[3 * i] * x + p[3 * i + 1] * y + p[3 * i + 2] * z; if (d > most) { most = d; at = i; } }
      vote += N[3 * at] * x + N[3 * at + 1] * y + N[3 * at + 2] * z;
    }
    if (vote < 0) for (const i of mine) for (let k = 0; k < 3; k++) N[3 * i + k] *= -1;
    parts++;
  }
}

/** Dots that aren't on anything: far from the rest for how close those are to each
 * other, well off the patch their neighbors make, or in a small clump of their own. */
function strays(gap, high, links, each, at) {
  const n = gap.length;
  const bad = new Uint8Array(n);
  const usual = median(gap);
  const rough = median(high);
  const some = new Float64Array(each - 1);
  const together = new Groups(n);
  for (let i = 0; i < n; i++) {
    for (let e = 1; e < each; e++) some[e - 1] = gap[links[each * i + e]];
    some.sort();
    const near = some[(each - 1) >> 1];
    if ((gap[i] > 2.2 * near && gap[i] > 1.5 * usual) || high[i] > Math.max(1.2 * near, 6 * rough)) bad[i] = 1;
  }
  for (let i = 0; i < n; i++) if (!bad[i]) for (let e = 0; e < each; e++) { const j = links[each * i + e]; if (!bad[j] && Math.hypot(at[3 * i] - at[3 * j], at[3 * i + 1] - at[3 * j + 1], at[3 * i + 2] - at[3 * j + 2]) < 6 * Math.max(gap[i], usual)) together.join(i, j); }
  const size = new Uint32Array(n);
  for (let i = 0; i < n; i++) if (!bad[i]) size[together.find(i)]++;
  const big = size.reduce((a, b) => Math.max(a, b), 0);
  for (let i = 0; i < n; i++) if (!bad[i] && size[together.find(i)] < 0.01 * big) bad[i] = 1;
  return bad;
}

const median = (list) => { const s = Float64Array.from(list).sort(); return s[s.length >> 1]; };

/** `v` holds the dots, `n` which way each faces and `rgb` their colors, if the file
 * says. Returns a mesh with a color for each point, how far apart the dots are, and
 * how many of them were used, or null if they don't make a surface. */
export function joinDots({ v, n = null, rgb = null }, { most = 3.2e7, tell = () => {} } = {}) {
  const good = [];
  for (let i = 0; i < v.length / 3; i++) if (Number.isFinite(v[3 * i] + v[3 * i + 1] + v[3 * i + 2])) good.push(i);
  const pick = (a) => { const out = new Float64Array(3 * good.length); good.forEach((i, j) => { for (let k = 0; k < 3; k++) out[3 * j + k] = a[3 * i + k]; }); return out; };
  let now = { v: pick(v), n: n && pick(n), rgb: rgb && pick(rgb) };
  if (now.n && now.n.some((x) => !Number.isFinite(x))) now.n = null;
  if (now.n) { let none = 0; for (let i = 0; i < now.n.length; i += 3) if (Math.hypot(now.n[i], now.n[i + 1], now.n[i + 2]) < 0.5) none++; if (none > 0.01 * good.length) now.n = null; }
  if (good.length < 50) return null;
  const box = bounds(now.v, Uint32Array.from({ length: good.length }, (_, i) => i));
  const long = Math.max(...box.size);
  if (!long) return null;
  if (good.length > 1.5e6) { // more than it can handle, and more than a printer can show
    for (let size = long / 1500; now.v.length > 4.5e6; size *= 1.25) now = thin(now, size);
  }

  let tree, N, gap, usual, links;
  let lost = 0; // strays left out
  let looks = 0;
  for (let round = 0; ; round++) {
    tell(0.1 * round);
    const count = now.v.length / 3;
    if (count < 50) return null;
    tree = forest(now.v);
    const { p, near, id, d2 } = tree;
    N = new Float64Array(3 * count);
    gap = new Float64Array(count);
    links = new Uint32Array(8 * count);
    const thick = new Float64Array(count);
    const high = new Float64Array(count); // how far it is off its patch
    const flat = new Float64Array(3 * count); // each dot, moved straight onto its patch
    const out = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < count; i++) {
      const m = near(p[3 * i], p[3 * i + 1], p[3 * i + 2], K);
      gap[i] = 0.72 * Math.sqrt(d2[Math.min(6, m - 1)]); // what they'd be on a square grid
      for (let k = 0; k < 8; k++) links[8 * i + k] = id[Math.min(k + 1, m - 1)];
      thick[i] = flattest(p, id, m, out);
      N[3 * i] = out[0]; N[3 * i + 1] = out[1]; N[3 * i + 2] = out[2];
      const up = (p[3 * i] - out[3]) * out[0] + (p[3 * i + 1] - out[4]) * out[1] + (p[3 * i + 2] - out[5]) * out[2];
      high[i] = Math.abs(up);
      const j = 3 * tree.order[i];
      for (let k = 0; k < 3; k++) flat[j + k] = p[3 * i + k] - up * out[k];
    }
    usual = median(gap);
    if (!usual) { if (round > 3) return null; now = thin(now, long / 1e5); continue; } // the same dots over and over
    if (round === 0 && looks < 4) { // taking some out can lay bare a few more
      const bad = strays(gap, high, links, 8, p);
      const many = bad.reduce((s, x) => s + x, 0);
      if (many && lost + many < 0.15 * good.length) {
        const stay = [];
        for (let i = 0; i < count; i++) if (!bad[i]) stay.push(tree.order[i]);
        const only = (a) => { const o = new Float64Array(3 * stay.length); stay.forEach((i, j) => { for (let k = 0; k < 3; k++) o[3 * j + k] = a[3 * i + k]; }); return o; };
        now = { v: only(now.v), n: now.n && only(now.n), rgb: now.rgb && only(now.rgb) };
        lost += many;
        looks++;
        if (many < 0.0005 * count) looks = 4;
        round--;
        continue;
      }
    }
    // Dots that lie in a thick fuzz, not on a skin, are flattened and averaged a few at a time.
    if (median(thick) < 0.3 * usual || round === 4) break;
    now = thin({ ...now, v: flat }, 1.5 * usual);
  }
  if (lost) Object.assign(box, bounds(now.v, Uint32Array.from({ length: now.v.length / 3 }, (_, i) => i)));
  const { p, order, near, id, d2 } = tree;
  const count = p.length / 3;
  if (now.n) for (let i = 0; i < count; i++) { const j = 3 * order[i]; if (N[3 * i] * now.n[j] + N[3 * i + 1] * now.n[j + 1] + N[3 * i + 2] * now.n[j + 2] < 0) for (let k = 0; k < 3; k++) N[3 * i + k] *= -1; } else agree(p, N, links, 8);
  tell(0.5);

  // The average, on a grid.
  const cell = Math.max(usual, long / 900, Math.cbrt(box.size.reduce((s, x) => s * (x + 0.03 * long), 1) / most));
  const reach = Float64Array.from(gap, (g) => (g > 5 * usual ? 0 : REACH * Math.max(cell, Math.min(3 * usual, g)))); // a dot far from all others is a stray
  for (const r of reach) if (!r) lost++;
  const pad = Math.ceil((REACH * 3 * Math.max(usual, cell)) / cell) + 2;
  const from = box.lo.map((x) => x - pad * cell);
  const dim = box.size.map((s) => Math.ceil(s / cell) + 2 * pad + 1);
  const [X, Y] = dim;
  const sum = new Float32Array(X * Y * dim[2]);
  const weight = new Float32Array(sum.length);
  for (let i = 0; i < count; i++) {
    const r = reach[i];
    if (!r) continue;
    const [px, py, pz, nx, ny, nz] = [p[3 * i], p[3 * i + 1], p[3 * i + 2], N[3 * i], N[3 * i + 1], N[3 * i + 2]];
    const [x0, y0, z0] = [Math.ceil((px - r - from[0]) / cell), Math.ceil((py - r - from[1]) / cell), Math.ceil((pz - r - from[2]) / cell)];
    const [x1, y1, z1] = [Math.floor((px + r - from[0]) / cell), Math.floor((py + r - from[1]) / cell), Math.floor((pz + r - from[2]) / cell)];
    for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const dx = from[0] + x * cell - px, dy = from[1] + y * cell - py, dz = from[2] + z * cell - pz;
      const s = 1 - (dx * dx + dy * dy + dz * dz) / (r * r);
      if (s <= 0) continue;
      const w = s * s * s;
      const q = (z * Y + y) * X + x;
      sum[q] += w * (dx * nx + dy * ny + dz * nz);
      weight[q] += w;
    }
  }
  for (let q = 0; q < sum.length; q++) sum[q] = weight[q] > 0 ? sum[q] / weight[q] : NaN;
  tell(0.75);
  const s = surface({ d: sum, dim, from, cell }, 0);
  if (!s.f.length) return null;
  s.v = s.v.map(Math.fround);

  // The patches at the edge of the scan stick out past it. A place with all its dots
  // on one side is out there, and goes, along with everything between it and the edge.
  const nv = s.v.length / 3;
  let lean = new Float32Array(nv); // how far to one side they are, 0 being evenly all round
  const ink = now.rgb ? new Uint8Array(3 * nv) : null;
  for (let a = 0; a < nv; a++) {
    const [x, y, z] = [s.v[3 * a], s.v[3 * a + 1], s.v[3 * a + 2]];
    if (!near(x, y, z, 1)) { lean[a] = 1; continue; }
    const r = reach[id[0]] || REACH * cell;
    const m = near(x, y, z, 400, r);
    let [all, mx, my, mz, ax, ay, az] = [0, 0, 0, 0, 0, 0, 0];
    const c = [0, 0, 0];
    for (let k = 0; k < m; k++) {
      const i = 3 * id[k];
      const w = (1 - d2[k] / (r * r)) ** 3;
      all += w; mx += w * (p[i] - x); my += w * (p[i + 1] - y); mz += w * (p[i + 2] - z); ax += w * N[i]; ay += w * N[i + 1]; az += w * N[i + 2];
      if (ink) for (let q = 0; q < 3; q++) c[q] += w * now.rgb[3 * order[id[k]] + q];
    }
    const l = Math.hypot(ax, ay, az) || 1;
    const up = (mx * ax + my * ay + mz * az) / l;
    lean[a] = m < 4 ? 1 : Math.hypot(mx - (up * ax) / l, my - (up * ay) / l, mz - (up * az) / l) / (r * all);
    if (ink) for (let q = 0; q < 3; q++) ink[3 * a + q] = Math.max(0, Math.min(255, Math.round(all ? c[q] / all : 190)));
  }
  const kept = dropBad(s.f).f;
  for (let round = 0; round < 4; round++) { // evened out, so the edge doesn't come out ragged
    const sum = lean.slice();
    const n = new Float32Array(nv).fill(1);
    for (let h = 0; h < kept.length; h++) { const [a, b] = [kept[h], kept[next(h)]]; sum[a] += lean[b]; sum[b] += lean[a]; n[a]++; n[b]++; }
    lean = sum.map((x, i) => x / n[i]);
  }
  const out = lean.map((x) => (x > 0.3 ? 1 : 0));
  const past = new Uint8Array(nv); // the ones that can be reached from the edge
  for (const h of new Edges(kept, nv).rims()) for (const a of [kept[h], kept[next(h)]]) if (out[a]) past[a] = 1;
  for (let more = true; more;) {
    more = false;
    for (let t = 0; t < kept.length; t += 3) {
      const [a, b, c] = [kept[t], kept[t + 1], kept[t + 2]];
      if (past[a] || past[b] || past[c]) for (const q of [a, b, c]) if (out[q] && !past[q]) { past[q] = 1; more = true; }
    }
  }
  const f = keepFaces(kept, (t) => !past[kept[3 * t]] && !past[kept[3 * t + 1]] && !past[kept[3 * t + 2]]);
  if (!f.length) return null;
  const own = shells(f, nv);
  const big = Math.max(...own.size);
  const last = keepFaces(f, (t) => own.size[own.of[t]] >= Math.min(60, big));
  tell(1);
  return { ...colored(s.v, last, ink), apart: usual, used: count, strays: lost, had: v.length / 3 };
}

/** The mesh without the points nothing uses, its colors laid out by corner. */
function colored(v, f, ink) {
  const rgb = ink && new Uint8ClampedArray(3 * f.length);
  if (ink) for (let h = 0; h < f.length; h++) for (let k = 0; k < 3; k++) rgb[3 * h + k] = ink[3 * f[h] + k];
  const m = compact(v, f);
  return { v: m.v, f: m.f, rgb };
}
