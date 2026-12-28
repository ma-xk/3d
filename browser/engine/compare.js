// How far the finished model is from the scan, point by point.
import { finder } from './hollow.js';
import { Edges, bounds, firstCopies, mix, next, normal, shellVolumes, shells } from './mesh.js';

const word = new Float32Array(1);
const bits = new Int32Array(word.buffer);
const hash = (x) => { word[0] = x + 0; return bits[0]; };

/** For each point: how far it is from the scan, in mm. Above zero is outside the
 * scan and below is inside. NaN where the scan has nothing to compare with: past
 * its open edges, on the lining of a hollow model, and where the nearest scan is
 * the other side of a wall. That last is only asked of points marked in `made`,
 * or of all of them without it, since a scan can have parts facing wrong. `scan` is where the scan
 * would be if it had been moved the way the model was. */
export function compare(v, f, scan, tell = () => {}, made = null) {
  const nv = v.length / 3;
  const off = new Float32Array(nv);
  const long = Math.max(...bounds(scan.v, scan.f).size);
  const N = new Float64Array(3 * nv);
  const area = new Float64Array(nv);
  for (let t = 0; t < f.length; t += 3) {
    const [a, b, c] = [3 * f[t], 3 * f[t + 1], 3 * f[t + 2]];
    const ux = v[b] - v[a], uy = v[b + 1] - v[a + 1], uz = v[b + 2] - v[a + 2], wx = v[c] - v[a], wy = v[c + 1] - v[a + 1], wz = v[c + 2] - v[a + 2];
    const n = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
    const s = Math.hypot(...n) / 6;
    for (const p of [a, b, c]) { for (let k = 0; k < 3; k++) N[p + k] += n[k]; area[p / 3] += s; }
  }
  const lining = new Uint8Array(nv);
  const parts = shells(f, nv);
  if (parts.n > 1) { const vol = shellVolumes(v, f, parts); for (let h = 0; h < f.length; h++) if (vol[parts.of[(h / 3) | 0]] < 0) lining[f[h]] = 1; }
  // Most points haven't moved at all, and those are quick to find.
  const m = scan.v.length / 3;
  const at = (i, k) => Math.fround(i < m ? scan.v[3 * i + k] : v[3 * (i - m) + k]);
  const used = new Uint8Array(m + nv).fill(1, m);
  scan.f.forEach((i) => { used[i] = 1; });
  const first = firstCopies(m + nv, (i) => mix(hash(at(i, 0)), hash(at(i, 1)), hash(at(i, 2))), (i, j) => used[i] === used[j] && at(i, 0) === at(j, 0) && at(i, 1) === at(j, 1) && at(i, 2) === at(j, 2));
  const rim = new Set();
  for (const h of new Edges(scan.f, m).rims()) { rim.add(scan.f[h]); rim.add(scan.f[next(h)]); }
  const edge = (q) => { // whether the nearest place is on the scan's open edge
    const c = [0, 1, 2].map((k) => scan.f[3 * q.t + k]);
    if (!c.some((a) => rim.has(a))) return false;
    const P = c.map((a) => [scan.v[3 * a], scan.v[3 * a + 1], scan.v[3 * a + 2]]);
    const p = [q.x, q.y, q.z];
    const near = 1e-6 * long;
    for (let k = 0; k < 3; k++) {
      if (!rim.has(c[k])) continue;
      if (Math.hypot(...p.map((x, i) => x - P[k][i])) < near) return true;
      const o = (k + 1) % 3;
      if (!rim.has(c[o])) continue;
      const e = P[o].map((x, i) => x - P[k][i]);
      const l = e.reduce((s, x) => s + x * x, 0) || 1;
      const s = p.reduce((q1, x, i) => q1 + (x - P[k][i]) * e[i], 0) / l;
      if (Math.hypot(...p.map((x, i) => x - P[k][i] - s * e[i])) < near) return true;
    }
    return false;
  };
  const find = finder(scan.v, scan.f);
  const other = new Uint8Array(nv); // the scan there faces away
  let [agree, differ] = [0, 0];
  for (let a = 0; a < nv; a++) {
    if ((a & 16383) === 0) tell(a / nv);
    if (first[m + a] < m) continue;
    if (lining[a]) { off[a] = NaN; continue; }
    const p = [v[3 * a], v[3 * a + 1], v[3 * a + 2]];
    const q = find(...p);
    if (!q) { off[a] = NaN; continue; }
    const l = Math.hypot(N[3 * a], N[3 * a + 1], N[3 * a + 2]) || 1;
    const out = ((p[0] - q.x) * N[3 * a] + (p[1] - q.y) * N[3 * a + 1] + (p[2] - q.z) * N[3 * a + 2]) / l;
    if (q.d > 5e-4 * long && Math.abs(out) < 0.9 * q.d && edge(q)) off[a] = NaN;
    else off[a] = out < 0 ? -q.d : q.d;
    if (made && !made[a]) continue;
    const s = normal(scan.v, scan.f[3 * q.t], scan.f[3 * q.t + 1], scan.f[3 * q.t + 2]);
    const along = (s[0] * N[3 * a] + s[1] * N[3 * a + 1] + s[2] * N[3 * a + 2]) / (l * (Math.hypot(...s) || 1));
    if (along < 0) { other[a] = along < -0.2 && q.d > 5e-4 * long ? 1 : 0; differ += area[a]; } else agree += area[a];
  }
  if (made || agree > differ) for (let a = 0; a < nv; a++) if (other[a]) off[a] = NaN;
  return { off, ...sums(off, area) };
}

/** What it comes to: how much of the surface has a scan under it, how far off
 * most of that is, and the furthest. */
function sums(off, area) {
  const real = [];
  let [all, has] = [0, 0];
  for (let a = 0; a < off.length; a++) { all += area[a]; if (!Number.isNaN(off[a])) { has += area[a]; real.push(a); } }
  real.sort((a, b) => Math.abs(off[a]) - Math.abs(off[b]));
  let sum = 0;
  let most = 0;
  let typical = 0;
  let still = 0;
  for (const a of real) { sum += area[a]; if (off[a] === 0) still = sum; if (sum <= 0.5 * has) typical = Math.abs(off[a]); if (sum <= 0.98 * has) most = Math.abs(off[a]); }
  return { seen: all ? has / all : 0, still: has ? still / has : 0, typical, most, top: real.length ? Math.abs(off[real[real.length - 1]]) : 0 };
}
