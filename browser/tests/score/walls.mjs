// Hollows shapes and checks the walls, without using the code that made them:
// how thin the wall gets, how much solid is left where there needn't be any, and
// whether what's left is one sound surface.
import { countCrossings } from '../../engine/cross.js';
import { hollow } from '../../engine/hollow.js';
import { bands, thickness } from '../../engine/thick.js';
import { thicken } from '../../engine/thicken.js';
import { measure } from '../../engine/mesh.js';
import { apart, scatter } from '../real/apart.js';
import { dice, known } from './shapes.mjs';

/** Is each point inside a closed surface? Counts the times a line straight up crosses it. */
export function within(pts, v, f) {
  const deep = new Int32Array(pts.length / 3);
  for (let t = 0; t < f.length; t += 3) {
    const [a, b, c] = [3 * f[t], 3 * f[t + 1], 3 * f[t + 2]];
    const [x0, x1, y0, y1] = [Math.min(v[a], v[b], v[c]), Math.max(v[a], v[b], v[c]), Math.min(v[a + 1], v[b + 1], v[c + 1]), Math.max(v[a + 1], v[b + 1], v[c + 1])];
    const det = (v[b] - v[a]) * (v[c + 1] - v[a + 1]) - (v[b + 1] - v[a + 1]) * (v[c] - v[a]);
    if (!det) continue;
    for (let i = 0; i < deep.length; i++) {
      const [x, y] = [pts[3 * i], pts[3 * i + 1]];
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      const s = ((x - v[a]) * (v[c + 1] - v[a + 1]) - (y - v[a + 1]) * (v[c] - v[a])) / det;
      const u = ((v[b] - v[a]) * (y - v[a + 1]) - (v[b + 1] - v[a + 1]) * (x - v[a])) / det;
      if (s < 0 || u < 0 || s + u > 1) continue;
      if (v[a + 2] + s * (v[b + 2] - v[a + 2]) + u * (v[c + 2] - v[a + 2]) > pts[3 * i + 2]) deep[i] += det > 0 ? 1 : -1;
    }
  }
  return deep;
}

/** Thickens the thin parts, and measures how much is still thin and how far things moved. */
export async function thicker(name) {
  const truth = await known(name);
  const out = [];
  for (const least of [1.2, 2.5]) {
    const share = (v, f) => bands(f, v.length / 3, thickness(v, f, 2.1 * least), least).thin;
    const thin = share(truth.v, truth.f);
    const row = { part: 'thicker', name: `${name} ${least}` };
    if (thin < 0.001) continue; // nothing to do
    const start = performance.now();
    const r = thicken(truth.v, truth.f, least);
    const seconds = (performance.now() - start) / 1000;
    const m = measure(r.v, r.f);
    const crossings = countCrossings(r.v, r.f).count - countCrossings(truth.v, truth.f).count;
    const off = apart(scatter(r.v, r.f, 6000), truth.v, truth.f).sort();
    const sound = m.closed && !m.crowdedEdges && !m.pinchedVertices && crossings <= 0;
    // A side should never have to move further than half of what's missing, or the limit at the very most.
    out.push({ ...row, unsound: sound ? 0 : 1, left: (100 * share(r.v, r.f)) / thin, moved: off[5990] / least, seconds, why: `thin ${(100 * thin).toFixed(1)}% to ${(100 * share(r.v, r.f)).toFixed(1)}%${sound ? '' : `, crossings ${crossings}`}` });
  }
  return out;
}

export async function walls(name) {
  const truth = await known(name);
  const { lo, size } = { lo: measure(truth.v, truth.f).low, size: measure(truth.v, truth.f).size };
  const random = dice(77);
  const pts = Float64Array.from({ length: 9000 }, (_, i) => lo[i % 3] + size[i % 3] * random());
  const depth = apart(pts, truth.v, truth.f);
  const solid = within(pts, truth.v, truth.f);
  const crossed = countCrossings(truth.v, truth.f).count;
  const out = [];
  for (const [wall, holes, wide] of [[1.5, 2, 4], [3, 1, 6]]) {
    const row = { part: 'walls', name: `${name} ${wall}` };
    const start = performance.now();
    const deep = Array.from(depth).filter((d, i) => solid[i] > 0 && d > 1.25 * wall).length;
    try {
      const h = hollow(truth.v, truth.f, { wall, holes, wide });
      const seconds = (performance.now() - start) / 1000;
      if (!h) { out.push({ ...row, unsound: 0, undrained: 0, thin: 0, heavy: deep ? 100 : 0, seconds, why: 'nowhere thick enough' }); continue; }
      const m = measure(h.v, h.f);
      const crossings = countCrossings(h.v, h.f).count - crossed;
      // The inside alone: from points of the room's surface to the outside.
      const plain = hollow(truth.v, truth.f, { wall });
      const lining = plain.f.slice(truth.f.length);
      const gap = apart(scatter(plain.v, lining, 8000), truth.v, truth.f).sort();
      const after = within(pts, plain.v, plain.f);
      const left = Array.from(depth).filter((d, i) => solid[i] > 0 && d > 1.25 * wall && after[i] > 0).length;
      const sound = m.closed && !m.crowdedEdges && !m.pinchedVertices && crossings <= 0 && m.shells === 1;
      out.push({ ...row, unsound: sound ? 0 : 1, undrained: 1 - h.holes / (holes * (h.rooms + h.sealed)), thin: Math.max(0, 100 * (1 - gap[4] / wall)), heavy: deep ? (100 * left) / deep : 0, seconds, why: [`${h.rooms} rooms, ${h.holes} of ${holes * h.rooms} holes, ${h.sealed} left solid`, sound ? '' : `closed ${m.closed}, crowded ${m.crowdedEdges}, pinched ${m.pinchedVertices}, crossings ${crossings}, pieces ${m.shells}`].filter(Boolean).join('; ') });
    } catch (e) { out.push({ ...row, unsound: 1, undrained: 1, thin: 100, heavy: 100, why: e.stack.slice(0, 300) }); }
  }
  return out;
}
