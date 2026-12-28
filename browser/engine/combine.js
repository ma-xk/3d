// Several scans of one object go in, lying anywhere, and one scan comes out.
import { align, back, carry, follow } from './align.js';
import { guess, inspect, prepare } from './clean.js';
import { findFloor, turnUp } from './cut.js';
import { join } from './join.js';
import { bounds } from './mesh.js';
import { ReadError } from './read.js';

/** What each scan is colored, to show who gave what. */
export const TINTS = [[141, 107, 184], [61, 154, 139], [201, 162, 39], [199, 107, 143], [125, 143, 58], [107, 127, 153], [150, 101, 66], [150, 150, 150]];

/** The triangles that are all above z = h, with their colors. */
function above({ v, f, paint }, h) {
  const stay = [];
  for (let t = 0; t < f.length / 3; t++) if (v[3 * f[3 * t] + 2] >= h && v[3 * f[3 * t + 1] + 2] >= h && v[3 * f[3 * t + 2] + 2] >= h) stay.push(t);
  const pick = (all, n) => { if (!all) return all; const out = new all.constructor(n * stay.length); stay.forEach((t, i) => { for (let k = 0; k < n; k++) out[n * i + k] = all[n * t + k]; }); return out; };
  return { v, f: pick(f, 3), paint: paint && { ...paint, rgb: pick(paint.rgb, 9), uv: pick(paint.uv, 6), image: pick(paint.image, 1) } };
}

/** files: what `read` gave for each, with a name. Returns a file like those, plus
 * `stack`, the scans as they were matched, and `placed`, what became of each. */
export function combine(files, tell = () => {}) {
  const loose = files.filter((m) => !m.unit);
  const unit = loose.length ? guess(loose.map((m) => bounds(m.v, m.f).size).sort((a, b) => Math.max(...b) - Math.max(...a))[0]) : 'mm';
  let tables = 0;
  const scans = files.map((file, i) => {
    tell(`Getting scan ${i + 1} ready`, 0.05 * (i / files.length));
    const m = prepare(file, file.unit || unit);
    // A table under it would be matched too, and it's never part of the object.
    const floor = findFloor(m.v, m.f, inspect(m).rims);
    if (!floor?.sure) return { ...m, paint: file.paint };
    tables++;
    return above({ ...m, v: turnUp(m.v, floor.up), paint: file.paint }, floor.height);
  });
  const a = align(scans, (x) => tell('Finding how the scans fit together', 0.05 + 0.55 * x));
  const used = a.moves.flatMap((m, i) => (m ? [i] : []));
  const placed = files.map((file, i) => ({ name: file.name, used: Boolean(a.moves[i]), sure: a.sure[i], tint: TINTS[i % TINTS.length] }));
  if (used.length < 2) throw new ReadError(files.length === 2 ? 'We couldn’t find where these two scans fit together. They need to show some of the same surface, about a third of it.' : 'We couldn’t find where any of these scans fit together. Each one needs to share about a third of its surface with another.');
  const home = back(a.moves[used[0]]); // the first scan stays the way it was, or upright if it stood on something
  const put = used.map((i) => ({ v: carry(scans[i].v, follow(home, a.moves[i])), f: scans[i].f, paint: scans[i].paint }));
  const one = join(put, { off: a.off, tell: (x) => tell('Blending them into one', 0.6 + 0.35 * x) });
  if (!one) throw new ReadError('We couldn’t blend these scans into one.');
  const stack = { v: [], f: [], rgb: [] };
  const [points, faces] = [put.reduce((s, m) => s + m.v.length, 0), put.reduce((s, m) => s + m.f.length, 0)];
  stack.v = new Float64Array(points);
  stack.f = new Uint32Array(faces);
  stack.rgb = new Uint8Array(points);
  let [p, q] = [0, 0];
  put.forEach((m, k) => {
    stack.v.set(m.v, p);
    for (let h = 0; h < m.f.length; h++) stack.f[q + h] = m.f[h] + p / 3;
    for (let i = 0; i < m.v.length; i++) stack.rgb[p + i] = placed[used[k]].tint[i % 3];
    p += m.v.length;
    q += m.f.length;
  });
  const rgb = one.rgb && Uint8Array.from({ length: 3 * one.f.length }, (_, i) => one.rgb[3 * one.f[(i / 3) | 0] + (i % 3)]);
  const notes = [`Joined ${used.length} scans into one. Where they overlap, they agree to within about ${a.typical.toPrecision(2)} mm.`];
  if (tables) notes.push(tables === 1 ? 'Took the table or floor off one of the scans before matching them.' : `Took the table or floor off ${tables} of the scans before matching them.`);
  return { v: one.v, f: one.f, unit: 'mm', told: !loose.length, soup: false, kind: 'scan', paint: rgb ? { rgb, uv: null, image: null, images: [] } : null, notes, stack, placed, typical: a.typical };
}
