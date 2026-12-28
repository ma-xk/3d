// Scans a known shape from several sides, throws the scans about, and grades how
// well they are put back together.
import { align, carry } from '../../engine/align.js';
import { clean } from '../../engine/clean.js';
import { join } from '../../engine/join.js';
import { bounds, keepFaces, measure, normal } from '../../engine/mesh.js';
import { compact } from '../../engine/repair.js';
import { finder } from '../../engine/hollow.js';
import { scatter } from '../real/apart.js';
import { bell, dice, known } from './shapes.mjs';

export const ways = ['views', 'flipped', 'few']; // how it was scanned

const unit = (a) => { const l = Math.hypot(...a); return a.map((x) => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** Any turn at all, and a shift. */
function anywhere(random, far) {
  const q = unit([bell(random), bell(random), bell(random), bell(random)]);
  const [w, x, y, z] = q;
  return { R: [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y), 2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x), 2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)], t: [0, 1, 2].map(() => far * (random() - 0.5)) };
}

/** What a scanner sees from one side: a net over whatever is in front, with the
 * parts behind something or seen too flat left out. `d` points to the scanner. */
export function look({ v, f }, d, step, noise, random) {
  const u = unit(Math.abs(d[2]) < 0.9 ? cross([0, 0, 1], d) : cross([1, 0, 0], d));
  const w = cross(d, u);
  const n = v.length / 3;
  const [x, y, z] = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) {
    const p = [v[3 * i], v[3 * i + 1], v[3 * i + 2]];
    x[i] = p[0] * u[0] + p[1] * u[1] + p[2] * u[2]; y[i] = p[0] * w[0] + p[1] * w[1] + p[2] * w[2]; z[i] = p[0] * d[0] + p[1] * d[1] + p[2] * d[2];
    x0 = Math.min(x0, x[i]); y0 = Math.min(y0, y[i]); x1 = Math.max(x1, x[i]); y1 = Math.max(y1, y[i]);
  }
  x0 -= step * random(); y0 -= step * random();
  const [nx, ny] = [Math.ceil((x1 - x0) / step) + 2, Math.ceil((y1 - y0) / step) + 2];
  const deep = new Float64Array(nx * ny).fill(-Infinity);
  for (let t = 0; t < f.length; t += 3) {
    const [a, b, c] = [f[t], f[t + 1], f[t + 2]];
    const area = (x[b] - x[a]) * (y[c] - y[a]) - (x[c] - x[a]) * (y[b] - y[a]);
    if (area === 0) continue;
    const [i0, i1] = [Math.ceil((Math.min(x[a], x[b], x[c]) - x0) / step), Math.floor((Math.max(x[a], x[b], x[c]) - x0) / step)];
    const [j0, j1] = [Math.ceil((Math.min(y[a], y[b], y[c]) - y0) / step), Math.floor((Math.max(y[a], y[b], y[c]) - y0) / step)];
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const [px, py] = [x0 + i * step, y0 + j * step];
      const p = ((px - x[a]) * (y[c] - y[a]) - (x[c] - x[a]) * (py - y[a])) / area;
      const q = ((x[b] - x[a]) * (py - y[a]) - (px - x[a]) * (y[b] - y[a])) / area;
      if (p < -1e-9 || q < -1e-9 || p + q > 1 + 1e-9) continue;
      const h = z[a] + p * (z[b] - z[a]) + q * (z[c] - z[a]);
      if (h > deep[j * nx + i]) deep[j * nx + i] = h;
    }
  }
  const pts = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const h = deep[j * nx + i] + noise * bell(random); const [px, py] = [x0 + i * step, y0 + j * step]; for (let k = 0; k < 3; k++) pts.push(h > -1e9 ? px * u[k] + py * w[k] + h * d[k] : 0); }
  const g = [];
  const near = (a, b) => Math.abs(deep[a] - deep[b]) < 3.5 * step; // steeper than that, and a scanner sees nothing
  const add = (a, b, c) => { if (deep[a] > -1e9 && deep[b] > -1e9 && deep[c] > -1e9 && near(a, b) && near(b, c) && near(c, a)) g.push(a, b, c); };
  for (let j = 0; j + 1 < ny; j++) for (let i = 0; i + 1 < nx; i++) { const a = j * nx + i; add(a, a + 1, a + nx + 1); add(a, a + nx + 1, a + nx); }
  return compact(Float64Array.from(pts), Uint32Array.from(g));
}

/** Several looks as one surface each, the way a phone app hands them over: all
 * round, except for what the object was standing on. */
function around({ v, f }, down, share, noise, random) {
  const l = bounds(v, f);
  const h = (i) => v[3 * i] * down[0] + v[3 * i + 1] * down[1] + v[3 * i + 2] * down[2];
  let [lo, hi] = [Infinity, -Infinity];
  for (const i of f) { const x = h(i); if (x < lo) lo = x; if (x > hi) hi = x; }
  const cut = hi - share * (hi - lo);
  const g = keepFaces(f, (t) => { const n = normal(v, f[3 * t], f[3 * t + 1], f[3 * t + 2]); const s = Math.hypot(...n) || 1; return h(f[3 * t]) < cut && (n[0] * down[0] + n[1] * down[1] + n[2] * down[2]) / s < 0.85; });
  const m = compact(v, g);
  const slow = Array.from({ length: 6 }, () => ({ k: [0, 1, 2].map(() => (14 * (random() - 0.5)) / Math.max(...l.size)), s: 7 * random() })); // phone scans bend a little
  for (let i = 0; i < m.v.length; i += 3) { const p = [m.v[i], m.v[i + 1], m.v[i + 2]]; for (let k = 0; k < 3; k++) m.v[i + k] += 0.4 * noise * bell(random) + 0.5 * noise * Math.sin(p[0] * slow[k].k[0] + p[1] * slow[k].k[1] + p[2] * slow[k].k[2] + slow[k].s); }
  return m;
}

export function scanIt(m, way, seed = 1) {
  const random = dice(seed);
  for (let i = 0; i < 20; i++) random();
  let scans;
  if (way === 'flipped') scans = [[0, 0, -1], unit([0.2, 0.1, 1])].map((d) => around(m, d, 0.18, 0.12, random)); // stood up, then turned over
  else {
    const n = way === 'few' ? 4 : 7;
    const round = way === 'few' ? 3 : 5;
    const first = 6 * random();
    const dirs = Array.from({ length: round }, (_, i) => { const a = first + (2 * Math.PI * i) / round; return unit([Math.cos(a), Math.sin(a), 0.35 * (i % 2 ? 1 : -1)]); });
    dirs.push([0, 0, 1]);
    if (n === 7) dirs.push([0, 0, -1]);
    scans = dirs.map((d) => look(m, unit(d.map((x) => x + 0.1 * bell(random))), 0.7, 0.05, random));
  }
  const put = scans.map((_, i) => (i ? anywhere(random, 300) : anywhere(random, 0)));
  return { scans: scans.map((s, i) => ({ v: carry(s.v, put[i]), f: s.f })), put };
}

/** Where the scans end up, seen from the first one, whose real place is known. */
const home = (v, { R, t }) => { const out = new Float64Array(v.length); for (let i = 0; i < v.length; i += 3) { const p = [v[i] - t[0], v[i + 1] - t[1], v[i + 2] - t[2]]; for (let k = 0; k < 3; k++) out[i + k] = R[k] * p[0] + R[k + 3] * p[1] + R[k + 6] * p[2]; } return out; };
/** How far one surface is from another. Far off is all the same. */
const rough = (v, f, find, n = 2000) => { const p = scatter(v, f, n); let s = 0; for (let i = 0; i < p.length; i += 3) s += (find(p[i], p[i + 1], p[i + 2], 20)?.d ?? 20) ** 2; return Math.sqrt((3 * s) / p.length); };

/** `wrong` counts scans put in the wrong place, `lied` the ones it was sure of all
 * the same, and `unsure` the ones it asked about. `off` is how well the scans that
 * are in place fit, in mm on a shape 100 mm long. If every scan is in place, `model`
 * and `volume` say how far the blended and repaired model is from the real thing. */
export async function together(name, options = {}, which = ways, seed = 1) {
  const m = await known(name);
  const find = finder(m.v, m.f);
  const rows = [];
  for (const way of which) {
    const { scans, put } = scanIt(m, way, seed);
    const start = performance.now();
    const a = align(scans);
    const used = scans.flatMap((s, i) => (a.moves[i] ? [{ v: carry(s.v, a.moves[i]), f: s.f }] : []));
    const one = used.length > 1 ? join(used, { off: a.off }) : null;
    const r = one && await clean({ ...one, unit: 'mm', soup: false, notes: [], kind: 'scan', name: 'test' }, { holes: Infinity, ...options });
    const seconds = (performance.now() - start) / 1000;
    const off = scans.map((s, i) => (a.moves[i] ? rough(home(carry(s.v, a.moves[i]), put[a.first]), s.f, find) : null));
    const wrong = off.filter((x) => x === null || x > 1).length;
    const good = off.filter((x) => x !== null && x <= 1);
    const row = { part: 'together', name: `${name} ${way}`, wrong, lied: off.filter((x, i) => x > 1 && a.sure[i]).length, unsure: a.sure.filter((x) => !x).length, off: good.length ? good.reduce((s, x) => s + x, 0) / good.length : 9, unready: r?.ready ? 0 : 1, seconds };
    if (r && !wrong) {
      const v = home(r.mesh.v, put[a.first]);
      row.model = Math.max(rough(v, r.mesh.f, find, 10000), rough(m.v, m.f, finder(v, r.mesh.f), 10000));
      row.volume = 100 * Math.abs(measure(v, r.mesh.f).volume / measure(m.v, m.f).volume - 1);
    }
    rows.push(row);
  }
  return rows;
}
