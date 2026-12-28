// Blends scans that have been lined up into one surface. Each scan says how far
// every place near it is from its surface, and which side of it that place is on.
// The scans are averaged, and the new surface goes where the average is zero.
// Where no scan saw anything there is no surface, so holes stay holes.
import { surface } from './field.js';
import { finder } from './hollow.js';
import { Edges, bounds, keepFaces, next, shells } from './mesh.js';
import { sampler } from './paint.js';
import { compact, dropBad } from './repair.js';

function facings(v, f) {
  const N = new Float64Array(v.length);
  for (let t = 0; t < f.length; t += 3) {
    const a = 3 * f[t], b = 3 * f[t + 1], c = 3 * f[t + 2];
    const ux = v[b] - v[a], uy = v[b + 1] - v[a + 1], uz = v[b + 2] - v[a + 2], wx = v[c] - v[a], wy = v[c + 1] - v[a + 1], wz = v[c + 2] - v[a + 2];
    const x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx;
    for (const p of [a, b, c]) { N[p] += x; N[p + 1] += y; N[p + 2] += z; }
  }
  for (let i = 0; i < N.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; N[i] /= l; N[i + 1] /= l; N[i + 2] /= l; }
  return N;
}

/** How far each point is from an open edge, going along the surface, up to `most`. */
function inland(v, f, most) {
  const nv = v.length / 3;
  const far = new Float32Array(nv).fill(most);
  const edges = new Edges(f, nv);
  let now = [];
  for (const h of edges.rims()) for (const a of [f[h], f[next(h)]]) if (far[a]) { far[a] = 0; now.push(a); }
  const from = new Uint32Array(nv + 1);
  for (const a of f) from[a + 1]++;
  for (let i = 0; i < nv; i++) from[i + 1] += from[i];
  const at = from.slice(0, nv);
  const list = new Uint32Array(f.length);
  for (let h = 0; h < f.length; h++) list[at[f[h]]++] = h;
  while (now.length) {
    const then = [];
    for (const a of now) for (let p = from[a]; p < from[a + 1]; p++) for (const h of [next(list[p]), next(next(list[p]))]) {
      const b = f[h];
      const d = far[a] + Math.hypot(v[3 * a] - v[3 * b], v[3 * a + 1] - v[3 * b + 1], v[3 * a + 2] - v[3 * b + 2]);
      if (d < far[b] - 1e-9) { far[b] = d; then.push(b); }
    }
    now = then;
  }
  return far;
}

/** scans: [{ v, f, paint }], already in place. Returns one mesh, how fine it is,
 * and a color for each point if any of the scans had colors.
 * `off` is how much the scans disagree where they overlap. */
export function join(scans, { off = 0, most = 3.2e7, tell = () => {} } = {}) {
  const [lo, hi] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  const sides = [];
  for (const { v, f } of scans) {
    const b = bounds(v, f);
    for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], b.lo[k]); hi[k] = Math.max(hi[k], b.lo[k] + b.size[k]); }
    for (let t = 0; t < f.length; t += 3 * Math.max(1, Math.floor(f.length / 3 / 3000))) { const [a, c] = [3 * f[t], 3 * f[t + 1]]; sides.push(Math.hypot(v[a] - v[c], v[a + 1] - v[c + 1], v[a + 2] - v[c + 2])); }
  }
  const size = hi.map((x, k) => x - lo[k]);
  sides.sort((a, b) => a - b);
  const long = Math.max(...size);
  const cell = Math.max(0.6 * sides[sides.length >> 1], long / 900, Math.cbrt(size.reduce((s, x) => s * (x + 0.03 * long), 1) / most));
  const reach = Math.max(2.6 * cell, 3 * off + cell); // the scans have to meet within this
  const pad = Math.ceil(reach / cell) + 2;
  const from = lo.map((x) => x - pad * cell);
  const dim = size.map((s) => Math.ceil(s / cell) + 2 * pad + 1);
  const [X, Y] = dim;
  const all = X * Y * dim[2];
  const sum = new Float32Array(all);
  const weight = new Float32Array(all);
  const seen = new Uint8Array(all); // the last scan that marked a place
  const span = Math.ceil(reach / cell);
  const blend = 6 * cell + 2 * off;
  const kept = [];
  scans.forEach(({ v, f }, s) => {
    const mark = s + 1;
    const N = facings(v, f);
    const deep = inland(v, f, blend);
    const find = finder(v, f);
    kept.push({ deep, find });
    // The places near this scan.
    const spots = [];
    const near = (x, y, z) => {
      const [a, b, c] = [Math.round((x - from[0]) / cell), Math.round((y - from[1]) / cell), Math.round((z - from[2]) / cell)];
      const mid = (c * Y + b) * X + a;
      if (seen[mid] === mark + 100) return; // been here
      for (let k = -span; k <= span; k++) for (let j = -span; j <= span; j++) for (let i = -span; i <= span; i++) {
        if (i * i + j * j + k * k > (span + 0.5) ** 2) continue;
        const p = mid + (k * Y + j) * X + i;
        if (seen[p] !== mark && seen[p] !== mark + 100) { seen[p] = mark; spots.push(p); }
      }
      seen[mid] = mark + 100;
    };
    for (let t = 0; t < f.length; t += 3) {
      const [a, b, c] = [3 * f[t], 3 * f[t + 1], 3 * f[t + 2]];
      const l = Math.max(Math.hypot(v[a] - v[b], v[a + 1] - v[b + 1], v[a + 2] - v[b + 2]), Math.hypot(v[b] - v[c], v[b + 1] - v[c + 1], v[b + 2] - v[c + 2]), Math.hypot(v[c] - v[a], v[c + 1] - v[a + 1], v[c + 2] - v[a + 2]));
      const n = Math.ceil(l / cell);
      for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) { const [p, q] = [i / n, j / n]; const r = 1 - p - q; near(r * v[a] + p * v[b] + q * v[c], r * v[a + 1] + p * v[b + 1] + q * v[c + 1], r * v[a + 2] + p * v[b + 2] + q * v[c + 2]); }
    }
    for (let q = 0; q < spots.length; q++) {
      if ((q & 65535) === 0) tell((0.95 * (s + q / spots.length)) / scans.length);
      const p = spots[q];
      const [x, y, z] = [from[0] + cell * (p % X), from[1] + cell * (Math.floor(p / X) % Y), from[2] + cell * Math.floor(p / (X * Y))];
      const hit = find(x, y, z, reach);
      if (!hit) continue;
      const [a, b, c] = [f[3 * hit.t], f[3 * hit.t + 1], f[3 * hit.t + 2]];
      // Where in the triangle that is, to mix what its corners say.
      const w = parts(v, a, b, c, hit);
      const inner = w[0] * deep[a] + w[1] * deep[b] + w[2] * deep[c];
      if (inner <= 1e-3 * cell && hit.d > 0.3 * cell) continue; // past its edge, it says nothing
      const [dx, dy, dz] = [x - hit.x, y - hit.y, z - hit.z];
      let side = 0;
      for (const [g, i] of [[w[0], a], [w[1], b], [w[2], c]]) side += g * (dx * N[3 * i] + dy * N[3 * i + 1] + dz * N[3 * i + 2]);
      const m = (0.02 + inner / blend) * (1 - hit.d / (1.05 * reach)) ** 2;
      sum[p] += m * (side < 0 ? -hit.d : hit.d);
      weight[p] += m;
    }
  });
  const d = sum;
  for (let p = 0; p < all; p++) d[p] = weight[p] > 0 ? sum[p] / weight[p] : NaN;
  const s = surface({ d, dim, from, cell }, 0);
  if (!s.f.length) return null;
  s.v = s.v.map(Math.fround);
  // Around a sharp edge that two scans both stop at, the average can cross zero out
  // in the open. Anything that isn't close to what a scan saw goes.
  const close = 0.75 * cell + 1.5 * off;
  const stray = new Uint8Array(s.v.length / 3);
  for (let a = 0; a < stray.length; a++) stray[a] = kept.some(({ find }) => find(s.v[3 * a], s.v[3 * a + 1], s.v[3 * a + 2], close)) ? 0 : 1;
  const good = dropBad(s.f).f;
  const f = keepFaces(good, (t) => !stray[good[3 * t]] && !stray[good[3 * t + 1]] && !stray[good[3 * t + 2]]);
  // Crumbs at the ends of a scan aren't part of anything.
  const own = shells(f, s.v.length / 3);
  const big = Math.max(...own.size);
  const whole = compact(s.v, keepFaces(f, (t) => own.size[own.of[t]] >= Math.min(60, big)));
  return { v: whole.v, f: whole.f, cell, rgb: scans.some((x) => x.paint) ? tint(whole, scans, kept, reach, blend) : null };
}

/** Every point's color, blended the way the surface was. */
function tint(whole, scans, kept, reach, blend) {
  const n = whole.v.length / 3;
  const sum = new Float32Array(3 * n);
  const all = new Float32Array(n);
  const c = [0, 0, 0];
  scans.forEach(({ v, f, paint }, s) => {
    if (!paint) return;
    const sample = sampler(paint);
    for (let i = 0; i < n; i++) {
      const hit = kept[s].find(whole.v[3 * i], whole.v[3 * i + 1], whole.v[3 * i + 2], reach);
      if (!hit) continue;
      const g = [0, 1, 2].map((k) => f[3 * hit.t + k]);
      const w = parts(v, ...g, hit);
      const m = (0.002 + (w[0] * kept[s].deep[g[0]] + w[1] * kept[s].deep[g[1]] + w[2] * kept[s].deep[g[2]]) / blend) * (1.02 - hit.d / reach) ** 2;
      sample(hit.t, ...w, c);
      for (let k = 0; k < 3; k++) sum[3 * i + k] += m * c[k];
      all[i] += m;
    }
  });
  return Uint8Array.from(sum, (x, i) => { const w = all[(i / 3) | 0]; return w ? Math.min(255, Math.round(x / w)) : 190; });
}

/** Where in a triangle a place is, as weights of its corners. */
function parts(v, a, b, c, { x, y, z }) {
  const [A, B, C] = [3 * a, 3 * b, 3 * c];
  const ux = v[B] - v[A], uy = v[B + 1] - v[A + 1], uz = v[B + 2] - v[A + 2], wx = v[C] - v[A], wy = v[C + 1] - v[A + 1], wz = v[C + 2] - v[A + 2];
  const px = x - v[A], py = y - v[A + 1], pz = z - v[A + 2];
  const uu = ux * ux + uy * uy + uz * uz, uw = ux * wx + uy * wy + uz * wz, ww = wx * wx + wy * wy + wz * wz, pu = px * ux + py * uy + pz * uz, pw = px * wx + py * wy + pz * wz;
  const det = uu * ww - uw * uw || 1;
  const p = Math.min(1, Math.max(0, (ww * pu - uw * pw) / det));
  const q = Math.min(1 - p, Math.max(0, (uu * pw - uw * pu) / det));
  return [1 - p - q, p, q];
}
