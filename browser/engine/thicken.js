// Makes walls that are too thin to print thicker, by moving both sides apart.
import { countCrossings } from './cross.js';
import { spread } from './repair.js';
import { bands, thickness } from './thick.js';

/** Returns the points in their new places, so that no wall is thinner than
 * `least` if that can be done. Parts that are thick enough stay exactly as they are. */
export function thicken(v, f, least, still = () => false, tell = () => {}) {
  const nv = v.length / 3;
  const nt = f.length / 3;
  const was = countCrossings(v, f, { seconds: 8 });
  if (!was) return null; // out of time, and it isn't worth a risk
  const N = new Float64Array(3 * nv); // which way each point moves
  const aim = (p) => {
    N.fill(0);
    for (let t = 0; t < f.length; t += 3) {
      const a = 3 * f[t], b = 3 * f[t + 1], c = 3 * f[t + 2];
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], wx = p[c] - p[a], wy = p[c + 1] - p[a + 1], wz = p[c + 2] - p[a + 2];
      const x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx;
      for (const q of [a, b, c]) { N[q] += x; N[q + 1] += y; N[q + 2] += z; }
    }
    for (let i = 0; i < N.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; N[i] /= l; N[i + 1] /= l; N[i + 2] /= l; }
  };
  let now = Float64Array.from(v);
  const held = new Uint8Array(nv); // points that can't move without cutting through something
  for (let i = 0; i < nv; i++) if (still(i)) held[i] = 1;
  let first = null;
  let best = null;
  const far = 0.7 * least; // no side needs to move further than this
  const done = () => ({ v: best.v, f, first, thin: best.thin });
  for (let round = 0; round < 6; round++) {
    tell(round / 5);
    const w = thickness(now, f, 2.1 * least);
    const { band, thin } = bands(f, nv, w, least);
    first ??= thin;
    if (!best || thin < best.thin) best = { thin, v: now };
    if (thin < 1e-4 || round === 5) break;
    let need = new Float64Array(nv);
    for (let t = 0; t < nt; t++) if (!band[t]) for (let k = 0; k < 3; k++) need[f[3 * t + k]] = Math.max(need[f[3 * t + k]], 0.52 * (least - w.wall[t]));
    // Ease into it, so a thick part doesn't meet a thin one at a step.
    for (let k = 0; k < 6; k++) {
      const sum = new Float64Array(nv);
      const n = new Uint32Array(nv);
      for (let h = 0; h < f.length; h++) { const [a, b] = [f[h], f[h % 3 === 2 ? h - 2 : h + 1]]; sum[a] += need[b]; n[a]++; }
      need = need.map((x, i) => Math.max(x, n[i] ? (0.85 * sum[i]) / n[i] : 0));
    }
    aim(now);
    for (let turn = 0; ; turn++) {
      const next = new Float64Array(3 * nv);
      for (let i = 0; i < nv; i++) {
        const d = [0, 1, 2].map((k) => now[3 * i + k] + (held[i] ? 0 : need[i] * N[3 * i + k]) - v[3 * i + k]);
        const s = Math.min(1, far / (Math.hypot(...d) || 1));
        for (let k = 0; k < 3; k++) next[3 * i + k] = need[i] && !held[i] ? Math.fround(v[3 * i + k] + s * d[k]) : now[3 * i + k];
      }
      const c = countCrossings(next, f, { seconds: 8 });
      if (!c) return done();
      let bad = c.hit.map((x, t) => x && !was.hit[t]);
      if (c.count <= was.count || !bad.some(Boolean)) { now = next; break; }
      if (turn === 6) return done();
      for (let k = 0; k < turn; k++) bad = spread(f, nv, bad);
      bad.forEach((x, t) => { if (x) for (let k = 0; k < 3; k++) held[f[3 * t + k]] = 1; });
    }
  }
  return done();
}
