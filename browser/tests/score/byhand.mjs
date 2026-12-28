// Grades lining up by hand: someone clicks the same few spots on two scans, each
// a little off, and the rest is up to the engine.
import { back, carry, follow, misses, place, meet } from '../../engine/align.js';
import { finder } from '../../engine/hollow.js';
import { bounds } from '../../engine/mesh.js';
import { bell, dice, known } from './shapes.mjs';
import { scanIt, ways } from './together.mjs';
import { scatter } from '../real/apart.js';

const far = (v, a, b) => { const [p, q] = [carry(v, a), carry(v, b)]; let s = 0; for (let i = 0; i < p.length; i++) s += (p[i] - q[i]) ** 2; return Math.sqrt((3 * s) / p.length); };

/** Spots that both scans have, well spread. */
function spots(a, b, put, count, random) {
  const find = finder(a.v, a.f);
  const over = follow(put[0], back(put[1])); // from b's place to a's
  const p = scatter(b.v, b.f, 3000);
  const q = carry(p, over);
  const both = [];
  for (let i = 0; i < p.length; i += 3) { const x = find(q[i], q[i + 1], q[i + 2], 0.5); if (x) both.push([[x.x, x.y, x.z], [p[i], p[i + 1], p[i + 2]]]); }
  if (both.length < 30) return null;
  const chosen = [both[Math.floor(random() * both.length)]];
  while (chosen.length < count) { // people go for the ends and corners, but not exactly
    const some = Array.from({ length: 12 }, () => both[Math.floor(random() * both.length)]);
    chosen.push(some.reduce((x, y) => (Math.min(...chosen.map((c) => Math.hypot(...c[0].map((z, k) => z - x[0][k])))) > Math.min(...chosen.map((c) => Math.hypot(...c[0].map((z, k) => z - y[0][k])))) ? x : y)));
  }
  return chosen;
}

/** `clicks` is how far off the clicks alone would leave it and `off` what it came to
 * be, both in mm on a shape 100 mm long. `wrong` is the share that ended over 1 mm
 * off, and `worse` the share that would have been better left at the clicks. */
export async function byhand(name, { count = 4 } = {}, which = ways, seed = 1) {
  const m = await known(name);
  const rows = [];
  for (const way of which) {
    const { scans, put } = scanIt(m, way, seed);
    const random = dice(77 + seed);
    const start = performance.now();
    const got = [];
    for (const by of [1, 2.5]) for (let i = 0; i < scans.length; i++) {
      const j = (i + 1) % scans.length;
      const two = [scans[i], scans[j]];
      const s = spots(...two, [put[i], put[j]], count, random);
      if (!s) continue;
      const find = two.map((x) => finder(x.v, x.f)); // a click always lands on the surface
      const pairs = s.map((pair) => pair.map((p, k) => { const x = find[k](...p.map((y) => y + (by * bell(random)) / Math.sqrt(3))); return [x.x, x.y, x.z]; }));
      const r = place(two, [{ R: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] }, null], 1, pairs);
      const only = meet(pairs);
      if (!r) continue;
      const right = follow(put[i], back(put[j]));
      got.push({ by, clicks: far(two[1].v, only, right), off: far(two[1].v, r.move, right), fitted: r.fitted, fine: r.fine, missed: Math.max(...misses(pairs, only)) });
    }
    if (process.env.EACH) for (const g of got) console.error(name, way, JSON.stringify(g, (_, x) => (typeof x === 'number' ? +x.toFixed(2) : x)));
    if (!got.length) continue;
    const mean = (f) => got.reduce((s, g) => s + f(g), 0) / got.length;
    rows.push({ part: 'byhand', name: `${name} ${way}`, clicks: mean((g) => g.clicks), off: mean((g) => g.off), wrong: mean((g) => g.off > 1), worse: mean((g) => g.off > g.clicks + 0.01), seconds: (performance.now() - start) / 1000 });
  }
  return rows;
}
