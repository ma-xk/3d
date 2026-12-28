// Smoothing that keeps edges. First the direction each triangle faces is averaged
// with its neighbours', leaving out any that face too differently, because that's
// an edge. Then the points move to suit the new directions.
import { Edges } from './mesh.js';

// edge: neighbours that turn by more than this are left alone, in radians
// cap: nothing moves further than this share of the model's length
export const STRENGTHS = { light: { edge: 0.6, turns: 4, moves: 8, cap: 0.002 }, strong: { edge: 0.8, turns: 14, moves: 16, cap: 0.005 } };

/** Returns the points in their new places. The triangles stay as they are. */
export function smooth(v, f, { edge, turns, moves, cap }, long, still = () => false) {
  const nv = v.length / 3;
  const nt = f.length / 3;
  const from = new Uint32Array(nv + 1); // the triangles around each point
  for (let h = 0; h < f.length; h++) from[f[h] + 1]++;
  for (let i = 0; i < nv; i++) from[i + 1] += from[i];
  const at = from.slice(0, nv);
  const list = new Uint32Array(f.length);
  for (let h = 0; h < f.length; h++) list[at[f[h]]++] = (h / 3) | 0;

  let N = new Float32Array(3 * nt);
  const area = new Float32Array(nt);
  for (let t = 0; t < nt; t++) {
    const a = 3 * f[3 * t], b = 3 * f[3 * t + 1], c = 3 * f[3 * t + 2];
    const ux = v[b] - v[a], uy = v[b + 1] - v[a + 1], uz = v[b + 2] - v[a + 2];
    const wx = v[c] - v[a], wy = v[c + 1] - v[a + 1], wz = v[c + 2] - v[a + 2];
    const x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx;
    const l = Math.sqrt(x * x + y * y + z * z);
    area[t] = l;
    if (l) { N[3 * t] = x / l; N[3 * t + 1] = y / l; N[3 * t + 2] = z / l; }
  }
  const far = 2 - 2 * Math.cos(edge);
  for (let turn = 0; turn < turns; turn++) {
    const M = new Float32Array(3 * nt);
    for (let t = 0; t < nt; t++) {
      const nx = N[3 * t], ny = N[3 * t + 1], nz = N[3 * t + 2];
      let x = area[t] * nx, y = area[t] * ny, z = area[t] * nz;
      for (let k = 0; k < 3; k++) {
        const a = f[3 * t + k];
        for (let p = from[a]; p < from[a + 1]; p++) {
          const o = 3 * list[p];
          const off = (2 - 2 * (nx * N[o] + ny * N[o + 1] + nz * N[o + 2])) / far;
          if (off >= 1) continue;
          const w = (1 - off) * (1 - off) * area[list[p]];
          x += w * N[o]; y += w * N[o + 1]; z += w * N[o + 2];
        }
      }
      const l = Math.sqrt(x * x + y * y + z * z);
      if (l) { M[3 * t] = x / l; M[3 * t + 1] = y / l; M[3 * t + 2] = z / l; }
    }
    N = M;
  }

  const fixed = new Uint8Array(nv);
  for (const h of new Edges(f, nv).rims()) { fixed[f[h]] = 1; fixed[f[h % 3 === 2 ? h - 2 : h + 1]] = 1; }
  for (let i = 0; i < nv; i++) if (still(i)) fixed[i] = 1;
  const most = cap * long;
  let now = Float64Array.from(v);
  for (let move = 0; move < moves; move++) {
    const then = now.slice();
    for (let i = 0; i < nv; i++) {
      const n = from[i + 1] - from[i];
      if (fixed[i] || !n) continue;
      const px = now[3 * i], py = now[3 * i + 1], pz = now[3 * i + 2];
      let x = 0, y = 0, z = 0;
      for (let p = from[i]; p < from[i + 1]; p++) {
        const t = 3 * list[p];
        const a = 3 * f[t], b = 3 * f[t + 1], c = 3 * f[t + 2];
        const d = (N[t] * (now[a] + now[b] + now[c] - 3 * px) + N[t + 1] * (now[a + 1] + now[b + 1] + now[c + 1] - 3 * py) + N[t + 2] * (now[a + 2] + now[b + 2] + now[c + 2] - 3 * pz)) / 3;
        x += d * N[t]; y += d * N[t + 1]; z += d * N[t + 2];
      }
      x = px + x / n - v[3 * i]; y = py + y / n - v[3 * i + 1]; z = pz + z / n - v[3 * i + 2];
      const s = Math.min(1, most / (Math.sqrt(x * x + y * y + z * z) || 1));
      then[3 * i] = v[3 * i] + s * x; then[3 * i + 1] = v[3 * i + 1] + s * y; then[3 * i + 2] = v[3 * i + 2] + s * z;
    }
    now = then;
  }
  return now;
}

/** Smooths each place as much as it needs. On a rough scan the points jump up and
 * down at random between neighbors, and on a real detail they move together. That
 * tells how much of the roughness is noise. Also returns which share was noisy. */
export function suit(v, f, long, still = () => false) {
  const nv = v.length / 3;
  const count = new Uint32Array(nv);
  const mean = new Float64Array(v.length);
  const N = new Float64Array(v.length);
  for (let t = 0; t < f.length; t += 3) {
    const a = 3 * f[t], b = 3 * f[t + 1], c = 3 * f[t + 2];
    const ux = v[b] - v[a], uy = v[b + 1] - v[a + 1], uz = v[b + 2] - v[a + 2], wx = v[c] - v[a], wy = v[c + 1] - v[a + 1], wz = v[c + 2] - v[a + 2];
    const n = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
    for (let k = 0; k < 3; k++) { N[a + k] += n[k]; N[b + k] += n[k]; N[c + k] += n[k]; mean[a + k] += v[b + k] + v[c + k]; mean[b + k] += v[a + k] + v[c + k]; mean[c + k] += v[a + k] + v[b + k]; }
    for (let k = 0; k < 3; k++) count[f[t + k]] += 2;
  }
  const r = new Float64Array(nv); // how far each point stands out from its neighbors
  for (let i = 0; i < nv; i++) { const l = Math.hypot(N[3 * i], N[3 * i + 1], N[3 * i + 2]); if (l && count[i]) for (let k = 0; k < 3; k++) r[i] += ((v[3 * i + k] - mean[3 * i + k] / count[i]) * N[3 * i + k]) / l; }
  const around = (x) => { const s = new Float64Array(nv); for (let t = 0; t < f.length; t += 3) { const a = f[t], b = f[t + 1], c = f[t + 2]; s[a] += x[b] + x[c]; s[b] += x[a] + x[c]; s[c] += x[a] + x[b]; } for (let i = 0; i < nv; i++) s[i] /= count[i] || 1; return s; };
  let own = r.map((x) => x * x);
  let both = around(r).map((x, i) => x * r[i]);
  for (let k = 0; k < 8; k++) { own = around(own).map((x, i) => (x + own[i]) / 2); both = around(both).map((x, i) => (x + both[i]) / 2); }
  const noise = own.map((x, i) => Math.min(x, Math.max(0, (0.6 * x - both[i]) / 0.84))); // the part that jumps about
  const full = smooth(v, f, STRENGTHS.strong, long, still);
  const less = smooth(v, f, STRENGTHS.light, long, still);
  const edge = new Float64Array(nv); // how long the edges are here
  for (let t = 0; t < f.length; t += 3) for (let k = 0; k < 3; k++) { const a = f[t + k], b = f[t + ((k + 1) % 3)]; const d = Math.hypot(v[3 * a] - v[3 * b], v[3 * a + 1] - v[3 * b + 1], v[3 * a + 2] - v[3 * b + 2]); edge[a] += (2 * d) / count[a]; }
  const out = Float64Array.from(v);
  let noisy = 0;
  let used = 0;
  for (let i = 0; i < nv; i++) {
    if (!count[i]) continue;
    used++;
    const share = own[i] ? noise[i] / own[i] : 0;
    const want = Math.max(0, Math.min(1, (share - 0.3) / 0.35)); // all of it, some, or none
    if (!want) continue;
    if (Math.sqrt(noise[i]) > 1e-4 * long) noisy++;
    const hard = Math.max(0, Math.min(1, (Math.sqrt(noise[i]) / (edge[i] || 1) - 0.06) / 0.1)); // a little noise needs only a little
    const by = [0, 1, 2].map((k) => less[3 * i + k] + hard * (full[3 * i + k] - less[3 * i + k]) - v[3 * i + k]);
    const s = want * Math.min(1, (3.5 * Math.sqrt(noise[i])) / (Math.hypot(...by) || 1));
    for (let k = 0; k < 3; k++) out[3 * i + k] += s * by[k];
  }
  return { v: out, noisy: used ? noisy / used : 0 };
}
