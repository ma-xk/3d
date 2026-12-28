// Very big scans. A 1 GB STL holds about 20 million triangles, far finer than any
// printer can show, and more than a browser can repair. So a big STL is read a piece
// at a time, joining its corners on the way, and then any scan over the limit is
// reduced before anything else happens to it.
import { finder } from './hollow.js';
import { bounds, mix } from './mesh.js';
import { sampler } from './paint.js';
import { ReadError } from './read.js';
import { shareCorners } from './repair.js';

export const LIMIT = 3e6; // triangles we repair as they are
export const TARGET = 1e6; // and what a bigger scan is reduced to
const SLICE = 8e6; // the reducer can only hold so many at once
const n = (x) => x.toLocaleString('en-US');

/** A file that is read in pieces, from the disk or from bytes that are here already. */
export const pieces = (from) => (from instanceof Uint8Array
  ? { size: from.length, get: async (a, b) => from.subarray(a, b) }
  : { size: from.size, get: async (a, b) => new Uint8Array(await from.slice(a, b).arrayBuffer()) });

/** Reads a binary STL over the limit, or gives null if that's not what this is.
 * `piece` is how many triangles are read at a time. */
export async function hugeSTL(from, tell = () => {}, limit = LIMIT, piece = 500000) {
  const { size, get } = pieces(from);
  if (size < 84 + 50 * limit) return null;
  const head = await get(0, 84);
  const count = new DataView(head.buffer, head.byteOffset, 84).getUint32(80, true);
  if (count <= limit || size < 84 + 50 * count) return null;
  if (/^\s*solid/.test(new TextDecoder().decode(head.subarray(0, 80))) && size !== 84 + 50 * count) return null; // written as text
  let room = 1 << 20;
  while (room < count) room *= 2;
  let drawer = new Int32Array(room).fill(-1);
  let v = new Float32Array(3 * Math.ceil(0.55 * count)); // a whole surface has half as many points as triangles
  let bits = new Int32Array(v.buffer);
  let nv = 0;
  const f = new Uint32Array(3 * count);
  let nf = 0;
  let bad = 0;
  const more = () => {
    const w = new Float32Array(Math.ceil(1.5 * v.length / 3) * 3);
    w.set(v);
    v = w;
    bits = new Int32Array(v.buffer);
  };
  const widen = () => {
    room *= 2;
    drawer = new Int32Array(room).fill(-1);
    for (let i = 0; i < nv; i++) {
      let k = mix(bits[3 * i], bits[3 * i + 1], bits[3 * i + 2]) & (room - 1);
      while (drawer[k] !== -1) k = (k + 1) & (room - 1);
      drawer[k] = i;
    }
  };
  for (let at = 0; at < count; at += piece) {
    const many = Math.min(piece, count - at);
    const bytes = await get(84 + 50 * at, 84 + 50 * (at + many));
    if (bytes.length !== 50 * many) throw new ReadError('This STL file is damaged or incomplete.');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    for (let t = 0; t < many; t++) {
      let fine = true;
      for (let k = 0; k < 9; k++) if (!Number.isFinite(view.getFloat32(50 * t + 12 + 4 * k, true))) fine = false;
      if (!fine) { bad++; continue; }
      for (let j = 0; j < 3; j++) {
        if (3 * nv + 3 > v.length) more();
        const o = 50 * t + 12 + 12 * j;
        const p = 3 * nv;
        for (let k = 0; k < 3; k++) v[p + k] = view.getFloat32(o + 4 * k, true) + 0; // so that -0 is 0
        const [x, y, z] = [bits[p], bits[p + 1], bits[p + 2]];
        let q = mix(x, y, z) & (room - 1);
        let i;
        while ((i = drawer[q]) !== -1 && (bits[3 * i] !== x || bits[3 * i + 1] !== y || bits[3 * i + 2] !== z)) q = (q + 1) & (room - 1);
        if (i === -1) { i = drawer[q] = nv++; if (nv > 0.7 * room) widen(); }
        f[nf++] = i;
      }
    }
    tell((at + many) / count);
  }
  if (!nf) throw new ReadError('Every triangle in the file has impossible coordinates.');
  return { v: v.slice(0, 3 * nv), f: nf === f.length ? f : f.slice(0, nf), unit: null, soup: false, paint: null, kind: 'stl', notes: bad ? [`Skipped ${n(bad)} triangles with impossible coordinates.`] : [] };
}

/** One color for each point, read off the scan's picture if it has one. */
function colors(f, nv, paint) {
  const rgb = new Float32Array(3 * nv);
  const sample = sampler(paint);
  const c = [0, 0, 0];
  for (let h = 0; h < f.length; h++) {
    const k = h % 3;
    sample((h - k) / 3, k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0, c);
    rgb.set(c, 3 * f[h]);
  }
  return rgb;
}

/** Reduces a scan slice by slice. The cuts between slices are left as they are, so the
 * slices still fit. Each keeps three times what it will end up with, so that the last
 * pass, over the whole, decides where the detail goes. */
async function inSlices(v, f, target, simplify, tell, slice) {
  const total = f.length / 3;
  const many = Math.ceil(total / slice);
  if (many < 2) return simplify(v, f, target);
  const nv = v.length / 3;
  const b = bounds(v, f);
  const axis = b.size.indexOf(Math.max(...b.size));
  const bins = 4096;
  const bin = (t) => Math.min(bins - 1, Math.max(0, Math.floor(bins * ((v[3 * f[3 * t] + axis] + v[3 * f[3 * t + 1] + axis] + v[3 * f[3 * t + 2] + axis]) / 3 - b.lo[axis]) / (b.size[axis] || 1))));
  const tally = new Uint32Array(bins);
  for (let t = 0; t < total; t++) tally[bin(t)]++;
  const goes = new Uint32Array(bins); // slices of about the same number of triangles
  for (let i = 0, sum = 0; i < bins; i++) { goes[i] = Math.min(many - 1, Math.floor(many * sum / total)); sum += tally[i]; }
  const size = new Uint32Array(many);
  for (let i = 0; i < bins; i++) size[goes[i]] += tally[i];
  const out = new Uint32Array(f.length);
  let n = 0;
  for (let s = 0; s < many; s++) {
    if (!size[s]) continue;
    const name = new Int32Array(nv).fill(-1);
    const g = new Uint32Array(3 * size[s]);
    let k = 0;
    for (let t = 0; t < total; t++) if (goes[bin(t)] === s) for (let j = 0; j < 3; j++) { name[f[3 * t + j]] = 0; g[k++] = f[3 * t + j]; }
    let m = 0;
    for (let i = 0; i < nv; i++) if (name[i] === 0) name[i] = m++;
    const w = new Float32Array(3 * m);
    const back = new Uint32Array(m);
    for (let i = 0; i < nv; i++) if (name[i] !== -1) { back[name[i]] = i; for (let j = 0; j < 3; j++) w[3 * name[i] + j] = v[3 * i + j]; }
    const less = await simplify(w, g.map((a) => name[a]), Math.min(size[s], Math.ceil(3 * target * size[s] / total)), ['LockBorder']);
    for (const a of less) out[n++] = back[a];
    tell(0.75 * (s + 1) / many);
  }
  const all = out.slice(0, n);
  const used = new Int32Array(nv).fill(-1);
  for (const a of all) used[a] = 0;
  let m = 0;
  for (let i = 0; i < nv; i++) if (used[i] === 0) used[i] = m++;
  const w = new Float32Array(3 * m);
  const back = new Uint32Array(m);
  for (let i = 0; i < nv; i++) if (used[i] !== -1) { back[used[i]] = i; for (let j = 0; j < 3; j++) w[3 * used[i] + j] = v[3 * i + j]; }
  return (await simplify(w, all.map((a) => used[a]), target)).map((a) => back[a]);
}

/** Reduces a scan that's over the limit, and says so in `lightened`. Pictures must be open. */
export async function lighter(file, simplify, tell = () => {}, limit = LIMIT, target = TARGET, slice = SLICE) {
  const had = file.f.length / 3;
  if (had <= limit) return file;
  tell(0);
  const { v, f } = file.soup ? shareCorners(file.v, file.f) : file;
  const rgb = file.paint && colors(f, v.length / 3, file.paint);
  let less;
  try { less = await inSlices(v, f, target, simplify, tell, slice); } catch { less = null; }
  if (!less?.length || less.length / 3 > limit) throw new ReadError(`This scan has ${n(had)} triangles, and we couldn’t bring that down to a number we can repair here. Reduce it to ${n(limit)} or fewer in your scanning program, then open it again.`);
  tell(0.8);
  const name = new Int32Array(v.length / 3).fill(-1);
  let nv = 0;
  const small = new Uint32Array(less.length);
  for (let h = 0; h < less.length; h++) { const a = less[h]; if (name[a] === -1) name[a] = nv++; small[h] = name[a]; }
  const w = new Float64Array(3 * nv);
  for (let a = 0; a < name.length; a++) if (name[a] !== -1) for (let k = 0; k < 3; k++) w[3 * name[a] + k] = v[3 * a + k];
  let paint = null;
  if (rgb) {
    paint = { rgb: new Float64Array(3 * less.length), uv: null, image: null, images: [] };
    for (let h = 0; h < less.length; h++) for (let k = 0; k < 3; k++) paint.rgb[3 * h + k] = rgb[3 * less[h] + k];
  }
  const long = Math.max(...bounds(w, small).size);
  const far = moved(v, f, w, small);
  const full = { had, by: 100 * far / long };
  return { ...file, v: w, f: small, soup: false, paint, full, lightened: lightened(full, less.length / 3) + (file.paint?.uv ? ' Its picture became colors on the points, so fine print in it may blur.' : '') };
}

/** What to tell people about it. `had` is how many triangles there were, and `by` how
 * far the surface moved, in mm, if the scan were 100 mm long. */
export const lightened = ({ had, by }, now) => `This scan had ${n(had)} triangles, more than a printer can show, so we reduced it to ${n(now)} before repairing it. Printed 100 mm long, 99% of the surface would be within ${by < 0.01 ? '0.01' : by.toPrecision(1)} mm of the full scan.`;

/** How far 99 in 100 of the scan's points are from the reduced one. */
function moved(v, f, w, small) {
  const find = finder(w, small);
  const step = Math.max(1, Math.floor(f.length / 5000));
  const far = [];
  for (let h = 0; h < f.length; h += step) {
    const p = [v[3 * f[h]], v[3 * f[h] + 1], v[3 * f[h] + 2]];
    const q = find(...p);
    far.push(q ? Math.hypot(q.x - p[0], q.y - p[1], q.z - p[2]) : 0);
  }
  return Float64Array.from(far).sort()[Math.floor(0.99 * (far.length - 1))];
}
