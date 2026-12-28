// Several scans of one object go in, lying anywhere, and one scan comes out.
import { STAY, align, back, carry, follow, meet, misses as off, place } from './align.js';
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

/** Every scan in millimeters, without the table it stood on. The unit is only for
 * files that don't say. */
export function ready(files, unit = null, tell = () => {}) {
  const loose = files.filter((m) => !m.unit);
  unit ||= loose.length ? guess(loose.map((m) => bounds(m.v, m.f).size).sort((a, b) => Math.max(...b) - Math.max(...a))[0]) : 'mm';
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
  return { scans, unit, tables };
}

/** Several scans as one picture, each point in its scan's own color. */
export function pile(list, tints) {
  const [points, faces] = [list.reduce((s, m) => s + m.v.length, 0), list.reduce((s, m) => s + m.f.length, 0)];
  const all = { v: new Float64Array(points), f: new Uint32Array(faces), rgb: new Uint8Array(points) };
  let [p, q] = [0, 0];
  list.forEach((m, k) => {
    all.v.set(m.v, p);
    for (let h = 0; h < m.f.length; h++) all.f[q + h] = m.f[h] + p / 3;
    for (let i = 0; i < m.v.length; i++) all.rgb[p + i] = tints[k][i % 3];
    p += m.v.length;
    q += m.f.length;
  });
  return all;
}

export const tint = (i) => TINTS[i % TINTS.length];

/** files: what `read` gave for each, with a name. Returns a file like those, plus
 * `stack`, the scans as they were matched, `placed`, what became of each, and
 * `laid`, where each one went: hand that in again with the same files and they go
 * to the same places. A file without a place in it is fitted to the rest. If no two
 * fit, it's the first file as it was, and `trouble` says so. */
export function combine(files, tell = () => {}, laid = null) {
  const { scans, unit, tables } = ready(files, laid?.unit, tell);
  const known = laid && files.map((_, i) => laid.moves[i] || null);
  const settled = known && (laid.whole || files.every((_, i) => known[i] || laid.hand[i] !== undefined));
  let a = laid;
  if (!settled) {
    a = align(scans, (x) => tell('Finding how the scans fit together', 0.05 + 0.55 * x), known);
    if (known) known.forEach((m, i) => { if (m) a.sure[i] = laid.sure[i]; });
  }
  return blend(files, scans, { unit, tables, moves: files.map((_, i) => a.moves[i] || null), sure: files.map((_, i) => Boolean(a.sure[i])), hand: files.map((_, i) => laid?.hand[i] || ''), typical: a.typical, off: Math.max(a.off, laid?.off || 0) }, tell);
}

/** Puts one scan where someone's matching points say: `pairs` holds [a place on the
 * scans that are together, a place on this one], both as `beside` showed them. */
export function byHand(files, laid, which, pairs, tell = () => {}) {
  const { scans, unit, tables } = ready(files, laid.unit, tell);
  tell('Lining it up', 0.2);
  const moves = laid.moves.map((m, i) => (i === which ? null : m));
  if (!moves.some(Boolean)) throw new ReadError('There’s no other scan in place to line it up with.');
  const p = place(scans, moves, which, pairs);
  if (!p) throw new ReadError('Those points are nearly in a line, so it could still turn around them. Add one off to the side.');
  const long = Math.max(...bounds(scans[which].v, scans[which].f).size);
  const miss = Math.sqrt(p.misses.reduce((s, x) => s + x * x, 0) / p.misses.length);
  if (miss > 0.07 * long) throw new ReadError(`Those points don’t match up. ${astray(pairs, p.misses)} Take back the ones that aren’t right and click them again.`);
  moves[which] = p.move;
  return blend(files, scans, { unit, tables, moves, sure: laid.sure.map((s, i) => i === which || s), hand: laid.hand.map((h, i) => (i === which ? (p.fitted ? 'fitted' : 'points') : h)), typical: p.fitted ? p.typical : miss, off: Math.max(laid.off || 0, p.off) }, tell);
}

/** Which point spoils it: the one without which the others fit best. */
function astray(pairs, misses) {
  let worst = misses.indexOf(Math.max(...misses));
  if (pairs.length > 3) {
    const rest = pairs.map((_, i) => { const some = pairs.filter((_, k) => k !== i); const m = meet(some); return m ? Math.max(...off(some, m)) : Infinity; });
    worst = rest.indexOf(Math.min(...rest));
  }
  return `Point ${worst + 1} looks furthest off.`;
}

/** What to show for lining one up by hand: that scan, and the ones that are together. */
export function beside(files, laid, which) {
  const { scans } = ready(files, laid.unit);
  const rest = scans.flatMap((_, i) => (i !== which && laid.moves[i] ? [i] : []));
  return [pile([scans[which]], [tint(which)]), pile(rest.map((i) => ({ v: carry(scans[i].v, laid.moves[i]), f: scans[i].f })), rest.map(tint))];
}

function blend(files, scans, laid, tell) {
  const used = laid.moves.flatMap((m, i) => (m ? [i] : []));
  const first = used[0] ?? 0;
  const placed = files.map((file, i) => ({ name: file.name, used: used.length > 1 ? Boolean(laid.moves[i]) : i === first, sure: laid.sure[i], hand: laid.hand[i], tint: tint(i) }));
  const loose = files.some((m) => !m.unit);
  if (used.length < 2) {
    const trouble = files.length < 2 ? '' : files.length === 2 ? 'We couldn’t find where these two scans fit together. They need to show some of the same surface, about a third of it.' : 'We couldn’t find where any of these scans fit together. Each one needs to share about a third of its surface with another.';
    return { ...files[first], placed, trouble, laid: { ...laid, moves: files.map((_, i) => (i === first ? STAY : null)) } };
  }
  const home = back(laid.moves[first]); // the first scan stays the way it was, or upright if it stood on something
  const moves = laid.moves.map((m, i) => (m ? (i === first ? STAY : follow(home, m)) : null));
  const put = used.map((i) => ({ v: carry(scans[i].v, moves[i]), f: scans[i].f, paint: scans[i].paint }));
  const one = join(put, { off: laid.off, tell: (x) => tell('Blending them into one', 0.6 + 0.35 * x) });
  if (!one) throw new ReadError('We couldn’t blend these scans into one.');
  const rgb = one.rgb && Uint8Array.from({ length: 3 * one.f.length }, (_, i) => one.rgb[3 * one.f[(i / 3) | 0] + (i % 3)]);
  const notes = [`Joined ${used.length} scans into one. Where they overlap, they agree to within about ${laid.typical.toPrecision(2)} mm.`];
  if (laid.tables) notes.push(laid.tables === 1 ? 'Took the table or floor off one of the scans before matching them.' : `Took the table or floor off ${laid.tables} of the scans before matching them.`);
  for (const i of used) if (files[i].lightened) notes.push(`${files[i].name}: ${files[i].lightened}`);
  for (const i of used) if (laid.hand[i]) notes.push(laid.hand[i] === 'fitted' ? `Lined up ${files[i].name} from the points you matched, then fitted it closely.` : `Put ${files[i].name} just where the points you matched say. The scans don’t share enough surface there to fit it more closely.`);
  return { v: one.v, f: one.f, unit: 'mm', told: !loose, soup: false, kind: 'scan', paint: rgb ? { rgb, uv: null, image: null, images: [] } : null, notes, stack: pile(put, used.map(tint)), placed, typical: laid.typical, laid: { ...laid, moves } };
}
