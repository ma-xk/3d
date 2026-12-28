// Shapes whose real surface is known: some made here, some real scans that came
// out whole. Every one is closed, and 100 mm along its longest side.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { clean } from '../../engine/clean.js';
import { bounds } from '../../engine/mesh.js';
import { read } from '../../engine/read.js';
import { fileOf, scans } from '../real/list.mjs';

export const made = ['ball', 'box', 'steps', 'vase'];
// Only scans that were always for tuning. The ones kept aside stay out of this.
export const real = { sherd: '10290861', horseshoe: '10265184', mask: '10314559', rat: '10216162', brick: '10340781', egg: '10268204', pot: '5101908', skull: '4704327' };
export const names = [...made, ...Object.keys(real)];
export const thin = ['bowl', 'fin', 'cup']; // for the parts of the score about thin walls

/** Turns an outline, bottom to top, about the upright axis. `wave` is added to the radius. */
function lathe(outline, around, wave = () => 0) {
  const v = [0, 0, outline[0][1]];
  const f = [];
  for (const [r, z] of outline) for (let j = 0; j < around; j++) { const a = (2 * Math.PI * j) / around; const q = r + wave(a, z, r); v.push(q * Math.cos(a), q * Math.sin(a), z); }
  v.push(0, 0, outline.at(-1)[1]);
  const at = (i, j) => 1 + i * around + (j % around);
  const top = v.length / 3 - 1;
  for (let j = 0; j < around; j++) {
    f.push(0, at(0, j + 1), at(0, j), top, at(outline.length - 1, j), at(outline.length - 1, j + 1));
    for (let i = 0; i + 1 < outline.length; i++) f.push(at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i, j), at(i + 1, j + 1), at(i + 1, j));
  }
  return { v: Float64Array.from(v), f: Uint32Array.from(f) };
}
/** Corners joined by points about `step` apart. */
const along = (corners, step) => corners.flatMap((p, i) => { const q = corners[i + 1]; if (!q) return [p]; const n = Math.max(1, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / step)); return Array.from({ length: n }, (_, k) => [p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]); });

export function box(size, n) {
  const v = [];
  const f = [];
  const id = new Map();
  const point = (c) => { const k = c.join(); if (!id.has(k)) { id.set(k, v.length / 3); v.push(...c.map((x, i) => (x * size[i]) / n)); } return id.get(k); };
  for (let o = 0; o < 3; o++) for (const s of [0, n]) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const at = (x, y) => { const c = [0, 0, 0]; c[o] = s; c[(o + 1) % 3] = x; c[(o + 2) % 3] = y; return point(c); };
    const q = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
    if (!s) q.reverse();
    f.push(q[0], q[1], q[2], q[0], q[2], q[3]);
  }
  return { v: Float64Array.from(v), f: Uint32Array.from(f) };
}

const build = {
  ball: () => { const { v, f } = box([2, 2, 2], 70); for (let i = 0; i < v.length; i += 3) { const l = Math.hypot(v[i] - 1, v[i + 1] - 1, v[i + 2] - 1); for (let k = 0; k < 3; k++) v[i + k] = ((v[i + k] - 1) * 50) / l; } return { v, f }; },
  box: () => box([100, 70, 40], 70),
  steps: () => lathe(along([[0.5, 0], [45, 0], [45, 20], [25, 20], [25, 60], [32, 60], [32, 100], [0.5, 100]], 1), 220), // sharp edges and round sides
  bowl: () => { const arc = (r, z0) => Array.from({ length: 70 }, (_, i) => { const a = (Math.PI / 2) * (i / 69); return [Math.max(0.3, r * Math.sin(a)), 50 - (50 - z0) * Math.cos(a)]; }); return lathe([...arc(50, 0), ...arc(49.2, 0.8).reverse()], 200); }, // walls 0.8 mm thick
  fin: () => { const b = box([100, 60, 3], 60); for (let i = 0; i < b.v.length; i += 3) b.v[i + 2] = (b.v[i + 2] - 1.5) * (0.15 + 0.85 * (b.v[i] / 100)) + 1.5; return b; }, // from 0.45 mm thick to 3
  cup: () => lathe(along([[0.5, 0], [30, 0], [36, 100], [35, 100], [29, 3], [0.5, 3]], 1.2), 200, (a, z, r) => 0.4 * Math.cos(6 * a) * Math.min(1, r / 20)), // 1 mm walls, a little wavy
  vase: () => lathe(along(Array.from({ length: 60 }, (_, i) => { const z = i / 59; return [22 + 14 * Math.sin(Math.PI * (0.15 + 0.95 * z)) ** 2, 100 * z]; }), 0.9), 260, (a, z) => 1.5 * Math.cos(9 * a + z / 25)),
};

export const asFile = (m, name = 'shape') => ({ v: m.v, f: m.f, unit: 'mm', soup: false, notes: [], kind: 'obj', name });

export async function known(name) {
  if (build[name]) return build[name]();
  // The engine closes these once, plainly, and the result is kept. Otherwise the
  // right answers would move whenever the engine does. (They are other people's
  // scans, so they stay in the folder that isn't committed.)
  const kept = new URL(`../real/files/true-${name}.bin`, import.meta.url);
  if (existsSync(kept)) {
    const b = readFileSync(kept);
    const n = b.readUInt32LE(0);
    const data = b.buffer.slice(b.byteOffset + 8, b.byteOffset + b.length);
    return { v: new Float64Array(data, 0, n), f: new Uint32Array(data, 8 * n) };
  }
  const scan = scans.find((s) => s.id === real[name]);
  const file = { ...(await read(scan.file.name, new Uint8Array(readFileSync(fileOf(scan, scan.file))))), name };
  const { lo, size } = bounds(file.v, file.f);
  const by = 100 / Math.max(...size);
  file.v = Float64Array.from(file.v, (x, i) => (x - lo[i % 3]) * by);
  file.unit = 'mm';
  const r = await clean(file, { holes: Infinity, stitch: false, mirror: false });
  const m = { v: Float64Array.from(r.mesh.v), f: Uint32Array.from(r.mesh.f) };
  const head = Buffer.alloc(8);
  head.writeUInt32LE(m.v.length, 0);
  writeFileSync(kept, Buffer.concat([head, Buffer.from(m.v.buffer), Buffer.from(m.f.buffer)]));
  return m;
}

/** Numbers that look random and are the same every time. */
export function dice(seed) { const next = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }; for (let i = 0; i < 5; i++) next(); return next; }
export const bell = (random) => Math.sqrt(-2 * Math.log(random() || 1e-9)) * Math.cos(2 * Math.PI * random());
