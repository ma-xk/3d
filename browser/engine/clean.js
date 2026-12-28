// The whole job: a scan goes in, a checked 3MF and a report come out.
import { ON, box, flatBase, slice, turnUp } from './cut.js';
import { Edges, bounds, describeRim, dist, keepFaces, len, measure, next, normal, shells } from './mesh.js';
import { countCrossings } from './cross.js';
import { fillHoles, rimLoops } from './fill.js';
import * as fix from './repair.js';
import { ReadError, UNITS, UNIT_NAMES, threeMF } from './read.js';
import { settleGhosts } from './ghosts.js';
import { hollow } from './hollow.js';
import { dropInner, openJoints } from './inner.js';
import { repaint, sameColors } from './paint.js';
import { partHere, renew } from './patch.js';
import { removeSpots, smoothSpots, spotPoints } from './pick.js';
import { rebuild } from './rebuild.js';
import { smallHole } from './small.js';
import { loft } from './loft.js';
import { drain, fillIn, pockets } from './pockets.js';
import { fits } from './printer.js';
import { bridge, trimLayers } from './stitch.js';
import { mirrorPatch } from './mirror.js';
import { trimEdges } from './ragged.js';
import { calm } from './ripples.js';
import { STRENGTHS, smooth, suit } from './smooth.js';
import { flatten } from './spikes.js';
import { thicken } from './thicken.js';
import { tidy } from './thin.js';
import { write } from './write.js';

export const DEFAULTS = {
  unit: null, // for files that don't say: mm, cm, m, in, ft or um
  scale: 1, // times this, for a file whose size is simply wrong
  weld: 0.001, // mm; edges closer together than this are one crack, and get joined
  trim: false, // cut the teeth off ragged edges before closing them
  specks: 0.01, // drop pieces smaller than this share of the main one
  spikes: true, // lay points flat that shoot out of the surface
  inner: true, // take out solids inside other solids, and join ones that run into each other
  holes: null, // mm across; null means small for its size, Infinity closes every hole
  round: true, // let a patch follow the surface around its hole
  stitch: true, // join edges that face each other, and trim second passes over the same surface
  mirror: true, // fill wide holes with a copy of the other side, if both sides match. Needs `round`
  rebuild: false, // wrap it in a new skin, for a surface that cuts through itself
  ripples: false, // look for even waves the scanner left, and take them out
  smooth: '', // light, strong, or auto for as much as each place needs; the edges stay
  thin: false, // tidy up needles and other very thin triangles
  target: 0, // triangles to reduce to; 0 keeps them all
  thicken: 0, // mm; walls thinner than this are made this thick
  pockets: '', // what to do with sealed spaces inside: fill, drain, or leave them
  hollow: 0, // mm; how thick to leave the walls of a hollowed model, 0 for solid
  drains: 1, // holes to let resin or powder out of each space inside
  drainWide: 4, // mm
  color: true, // keep the scan's colors, if it has any
  process: '', // filament, resin or powder, if they said
  plate: null, // what their printer has room for: [x, y, z] in mm
  bed: false, // move the lowest point to z = 0
  up: null, // which way in the scan is up: [x, y, z]
  cut: 0, // mm to slice off the bottom, once it is upright
  picks: [], // choices for single holes: { center, span, close }, in mm
  edits: [], // parts to delete, smooth, rebuild, or part from what they touch: { kind, spots, loose }, with spots placed as in the file
  drops: [], // loose pieces to take out, each given by one of its points
};

const n = (x) => x.toLocaleString('en-US');
const many = (x, one, more = `${one}s`) => `${n(x)} ${x === 1 ? one : more}`;
const mm = (x) => (x >= 100 ? x.toFixed(0) : x >= 1 ? x.toFixed(1) : x.toPrecision(2));

/** How much is in some sealed spaces, all together. */
const amount = (list) => { const x = list.reduce((s, p) => s + p.volume, 0) / 1000; return x >= 0.05 ? `${x >= 10 ? n(Math.round(x)) : x.toFixed(1)} mL` : 'a few drops'; };

/** Phones often measure in meters and don't say so. A 0.2 mm model is really 0.2 m. */
export function guess(size) {
  const longest = Math.max(...size);
  if (longest >= 3 && longest <= 2000) return 'mm';
  return ['m', 'in', 'cm', 'um'].find((u) => { const x = longest * { m: 1000, in: 25.4, cm: 10, um: 0.001 }[u]; return x >= 10 && x <= 600; }) || 'mm';
}

/** Turns what was read into one mesh in millimeters, the right way up. */
export function prepare(file, unit, up, by = 1) {
  const used = unit || file.unit || 'mm';
  const mesh = file.soup ? fix.shareCorners(file.v, file.f) : { ...fix.compact(file.v, file.f), merged: 0 };
  const scale = UNITS[used] * by;
  const v = scale === 1 ? mesh.v : mesh.v.map((x) => x * scale);
  return { v: up ? turnUp(v, up) : v, f: mesh.f, unit: used, merged: mesh.merged };
}

export function inspect(mesh) {
  const m = measure(mesh.v, mesh.f);
  m.crossings = countCrossings(mesh.v, mesh.f)?.count ?? null;
  return m;
}

/** What someone chose for this hole, if they did. A repair can change a rim a
 * little, and can leave a smaller hole inside one that was meant to close. */
function chosen(picks, rim) {
  let best = null;
  let off = 0.25;
  for (const p of picks) {
    const away = Math.hypot(...rim.center.map((x, k) => x - p.center[k]));
    const o = away / p.span + Math.abs(1 - rim.span / p.span);
    if (o < off) { off = o; best = p; } else if (!best && p.close && away + rim.span / 2 <= 0.55 * p.span) best = p;
  }
  return best;
}

/** Points along a rim, enough to draw it, and the way it faces. */
function outline(v, ids) {
  const every = Math.max(1, ids.length / 160);
  const ring = [];
  for (let i = 0; i < ids.length; i += every) { const a = 3 * ids[Math.floor(i)]; ring.push(v[a], v[a + 1], v[a + 2]); }
  const n = [0, 0, 0];
  for (let i = 0; i < ring.length; i += 3) { const j = (i + 3) % ring.length; for (let k = 0; k < 3; k++) n[k] -= ring[i + (k + 1) % 3] * ring[j + (k + 2) % 3] - ring[i + (k + 2) % 3] * ring[j + (k + 1) % 3]; }
  return { ring, facing: n };
}

/** Smooths, then puts back any spot where that made the surface cut through
 * itself. Spots that already did are left alone. Null if that can't be done. */
function even(v, f, strength, long, still, make = smooth) {
  const was = countCrossings(Float64Array.from(v, Math.fround), f, { seconds: 8 });
  if (!was) return null; // out of time, and it isn't worth a risk
  const nv = v.length / 3;
  const back = new Uint8Array(nv);
  const keep = (bad) => bad.forEach((x, t) => { if (x) for (let k = 0; k < 3; k++) back[f[3 * t + k]] = 1; });
  if (was.count) keep(fix.spread(f, nv, fix.spread(f, nv, was.hit)));
  const want = make(v, f, strength, long, still);
  for (let round = 0; ; round++) {
    const moved = Float64Array.from(want, (x, i) => Math.fround(back[(i / 3) | 0] ? v[i] : x)); // as the file will have it
    const now = countCrossings(moved, f, { seconds: 8 });
    if (!now) return null;
    let bad = now.hit.map((x, t) => x && !was.hit[t]);
    if (bad.some(Boolean) && now.count > was.count) {
      if (round === 7) return null;
      for (let k = 0; k < round; k++) bad = fix.spread(f, nv, bad);
      keep(bad);
      continue;
    }
    const by = Float64Array.from({ length: nv }, (_, i) => Math.hypot(moved[3 * i] - v[3 * i], moved[3 * i + 1] - v[3 * i + 1], moved[3 * i + 2] - v[3 * i + 2])).sort();
    return { moved, most: by[nv - 1], typical: by[nv >> 1] };
  }
}

export async function clean(file, options = {}, tell = () => {}, simplify = null) {
  const r = await repair(file, options, tell, simplify);
  if (r.ready || !r.stitched || options.rebuild) return r;
  // Joining and copying help most broken scans, but not every one. If this one
  // isn't ready, see how it does without.
  const other = await repair(file, { ...options, mirror: false, stitch: false }, tell, simplify);
  const rank = (x) => (x.ready ? 0 : 1e12) + x.after.openEdges * 1e6 + (x.after.crossings ?? 1e6);
  return rank(other) < rank(r) ? other : r;
}

async function repair(file, options, tell, simplify) {
  const o = { ...DEFAULTS, ...options };
  const steps = [];
  const step = (title, text, changed = true) => steps.push({ title, text, changed });
  tell('Measuring the scan', 0.05);
  let { v, f, unit, merged } = prepare(file, o.unit, o.up, o.scale);
  const before = inspect({ v, f });
  o.holes ??= smallHole(before.size);
  const whole = { v, f }; // every triangle of the file, in its order, which is how the colors are kept
  const floor = o.cut > 0 ? before.low[2] + o.cut : null;
  const edits = o.edits.map((e) => { const spots = e.spots.map((x) => x * UNITS[unit] * o.scale); return { ...e, spots: o.up ? turnUp(spots, o.up) : spots }; });
  if (o.scale !== 1) step('Size', `Scaled by ${+o.scale.toPrecision(3)} to match the real length you typed.`);
  if (o.up && o.up[2] !== 1) step('Upright', 'Turned the scan so that the side you chose is at the bottom.');
  const gone = edits.filter((e) => e.kind === 'delete');
  const brink = new Set(); // points along the edge of what was deleted
  const place = (i) => `${v[3 * i]},${v[3 * i + 1]},${v[3 * i + 2]}`;
  if (gone.length) {
    const had = f.length / 3;
    const was = f;
    for (const e of gone) f = removeSpots(v, f, e.spots, Math.max(...before.size), e.loose);
    const stays = new Uint8Array(v.length / 3);
    const rims = new Uint8Array(v.length / 3); // edges the scan already had don't count
    f.forEach((a) => { stays[a] = 1; });
    let k = 0;
    for (let t = 0; t < was.length; t += 3) {
      if (was[t] === f[k] && was[t + 1] === f[k + 1] && was[t + 2] === f[k + 2]) k += 3;
      else for (let j = 0; j < 3; j++) rims[was[t + j]] = 1;
    }
    for (let i = 0; i < rims.length; i++) if (rims[i] && stays[i]) brink.add(place(i));
    if (!f.length) throw new ReadError('That deletes the whole scan. Undo it, or select less.');
    ({ v, f } = fix.compact(v, f));
    step('Deleted', `Took out the ${many(had - f.length / 3, 'triangle')} you selected.`, had > f.length / 3);
  }
  if (floor !== null) {
    const cut = slice(v, f, floor);
    if (!cut.f.length) throw new ReadError('That cut takes away the whole scan. Cut off less.');
    ({ v, f } = fix.compact(cut.v, cut.f));
  }
  const scan = { v, f }; // what is left of the scan itself, before anything is repaired
  const uncut = bounds(v, f).size;

  tell('Closing cracks', 0.2);
  const rims = fix.weldRims(v, f, Math.min(o.weld, 0.001));
  if (o.weld > 0.001) { // as wide as they asked for
    const c = fix.joinCracks(v, rims.f, o.weld);
    v = c.v;
    rims.f = c.f;
    rims.welded += c.joined;
  }
  const short = fix.collapseShort(v, rims.f, Math.min(o.weld, 0.001));
  const said = [];
  if (merged && file.kind === 'stl') said.push('Joined the triangles. STL stores each one on its own.');
  if (rims.welded) said.push(`Closed cracks by joining ${many(rims.welded, 'corner')} that almost touched.`);
  if (short.collapsed) said.push(`Removed ${many(short.collapsed, 'edge')} with no length.`);
  step('Cracks', said.join(' ') || 'None.', Boolean(rims.welded || short.collapsed));

  tell('Removing broken triangles', 0.3);
  const first = fix.dropBad(short.f);
  const thin = fix.fixSlivers(v, first.f);
  const again = fix.dropBad(thin.f);
  const broken = first.broken + again.broken + thin.fixed;
  const repeats = first.repeats + again.repeats;
  f = again.f;
  step('Broken triangles', [broken && `Removed ${many(broken, 'triangle')} with no area.`, repeats && `Removed ${many(repeats, 'triangle')} that repeated another.`].filter(Boolean).join(' ') || 'None.', Boolean(broken || repeats));

  tell('Removing specks', 0.35);
  let removed = 0;
  let specks = 0;
  const sweep = () => {
    if (!(o.specks > 0)) return;
    const s = fix.dropSmallShells(v, f, o.specks, () => { const { list, whole } = pockets(v, f); return list.filter((p) => p.volume > 0.001 * whole).map((p) => p.shell); }); // a real space inside can have few triangles
    f = s.f;
    removed += s.removed;
    specks += s.triangles;
  };
  sweep();
  if (!f.length) throw new ReadError('Nothing is left after removing broken triangles.');
  ({ v, f } = fix.compact(v, f));
  const alone = bounds(v, f).size;
  let spiky = 0;
  if (o.spikes) {
    const s = flatten(v, f);
    v = s.v;
    spiky = s.count;
    if (spiky) step('Spikes', `Flattened ${many(spiky, 'spike')} where the scanner misjudged the distance. The tallest was ${mm(s.tallest)} mm.`);
  }
  let wanted = bounds(v, f).size;
  let dropped = 0;
  let twists = 0;
  let trimmed = '';
  let taller = '';
  let grew = false; // or got shorter, but on purpose

  tell('Untangling the surface', 0.42);
  const tangle = { crowded: 0, removed: 0, parted: 0, split: 0 };
  const facing = { agreed: 0, turned: 0 };
  const filled = { holes: 0, added: 0, area: 0, boxed: 0, rounded: 0, sharp: 0 };
  const base = { added: 0, area: 0 };
  const flat = (rim, ids) => floor !== null && ids.every((a) => Math.abs(v[3 * a + 2] - floor) <= ON);
  let joined = 0; // rims that faced each other
  let copied = 0; // triangles taken from the other side
  let areaCopied = 0;
  let layers = 0; // second passes over the same surface
  let ghost = 0; // how far off the worst of them was
  const holes = []; // every hole there was to close, for the page to show
  const settle = () => {
    const u = fix.untangle(v, f);
    v = u.v;
    f = fix.dropBad(u.f).f;
    for (const k in tangle) tangle[k] += u[k];
    if (u.removed || u.split) sweep();
    ({ v, f } = fix.compact(v, f));
    let t = fix.faceOutward(v, f);
    f = t.f;
    for (let k = 0; k < 4; k++) {
      const bad = fix.twisted(v, f);
      if (!bad.size) break;
      twists += bad.size;
      const w = fix.untangle(v, keepFaces(f, (i) => !bad.has(i)));
      ({ v, f } = fix.compact(w.v, fix.dropBad(w.f).f));
      sweep();
      ({ v, f } = fix.compact(v, f));
      const again = fix.faceOutward(v, f);
      f = again.f;
      t = { agreed: t.agreed + again.agreed, turned: t.turned + again.turned };
    }
    return t;
  };
  const ours = (ids) => brink.size > 0 && o.holes > 0 && ids.filter((i) => brink.has(place(i))).length > 0.5 * ids.length; // what was deleted gets closed over, however wide
  const shut = (rim, ids) => flat(rim, ids) || (chosen(o.picks, rim)?.close ?? (rim.span <= o.holes || ours(ids)));
  const any = o.holes > 0 || floor !== null || o.picks.some((p) => p.close);
  const close = (list) => {
    if (floor !== null) {
      const b = flatBase(v, f, floor);
      ({ v, f } = b);
      base.added += b.added;
      base.area += b.area;
    }
    let plain = null; // the surface without anything joined
    let single = null; // and without anything copied
    let mine = null; // the points of the rims to close, from before they were joined
    if (list) {
      mine = new Set();
      const around = [];
      for (const loop of rimLoops(f, new Edges(f, v.length / 3).rims())) {
        const ids = loop.map((h) => f[h]);
        const rim = describeRim(v, ids, loop.reduce((s, h) => s + dist(v, f[h], f[next(h)]), 0));
        const yes = shut(rim, ids);
        if (yes) { if (rim.span > 0.12 * Math.max(...before.size)) around.push(ids); for (const a of ids) mine.add(a); }
        if (!flat(rim, ids)) list.push({ center: rim.center, span: rim.span, close: yes, ...outline(v, ids) });
      }
      if (mine.size) {
        plain = f;
        const m = o.mirror && o.round && around.length ? mirrorPatch(v, f, around) : null;
        if (m) {
          single = { v, f };
          copied = m.f.length / 3 - f.length / 3;
          filled.added += copied;
          for (let t = f.length; t < m.f.length; t += 3) areaCopied += len(normal(m.v, m.f[t], m.f[t + 1], m.f[t + 2])) / 2;
          filled.area += areaCopied;
          ({ v, f } = m);
          for (const a of m.rim) mine.add(a);
        }
        if (o.stitch) {
          const b = bridge(v, f, (ids) => ids.every((a) => mine.has(a)) && !flat(null, ids));
          f = b.f;
          joined = b.joined;
        }
      }
    }
    const fill = () => fillHoles(v, f, (rim, ids) => (mine ? ids.every((a) => mine.has(a)) : shut(rim, ids)), box, (rim, ids) => o.round && !flat(rim, ids), o.rebuild);
    let filling = fill();
    if (plain && joined && !copied && filling.boxed && !o.rebuild) { // a flat base is the last resort, so see if it's needed without the joins
      const kept = f;
      f = plain;
      const other = fill();
      if (other.boxed < filling.boxed) { filling = other; joined = 0; } else f = kept;
    }
    if (single && filling.boxed && !o.rebuild) { // nor should a copy that doesn't fit lead to one
      const kept = { v, f };
      ({ v, f } = single);
      const other = fill();
      if (other.boxed < filling.boxed) { filling = other; filled.added -= copied; filled.area -= areaCopied; copied = 0; areaCopied = 0; joined = 0; } else ({ v, f } = kept);
    }
    v = filling.v;
    f = filling.f;
    filled.holes += filling.filled;
    filled.added += filling.added;
    filled.area += filling.invented;
    filled.boxed += filling.boxed;
    filled.rounded += filling.rounded;
    filled.sharp += filling.sharp;
    if (filling.boxed || filling.rounded || (list && copied)) { // a new base makes the model taller, and so can a rounded top. Both are meant.
      const size = bounds(v, f).size;
      const by = Math.hypot(...size.map((x, k) => x - wanted[k]));
      if (by > Math.max(0.05, 0.005 * Math.max(...wanted))) grew = true;
      if (grew || (filling.boxed && by > 0.05)) taller = ` It’s now ${size.map(mm).join(' × ')} mm.`;
      wanted = size;
    }
    return filling.filled;
  };
  const closeAll = () => { // for gaps we made ourselves
    const r = fillHoles(v, f, () => true, null, () => true);
    ({ v, f } = r);
    return r.filled;
  };
  if (any && o.stitch) { // while every piece still faces the way it was scanned
    const g = settleGhosts(v, f);
    const l = trimLayers(g.v, f, g.copies);
    if (l.trimmed) {
      v = g.v;
      ghost = g.off;
      layers = l.trimmed;
      ({ v, f } = fix.compact(v, l.f));
      wanted = bounds(v, f).size;
      grew = true;
    }
  }
  let trims = 0;
  for (let round = 0; round < 4; round++) {
    const t = settle();
    if (round === 0 && tangle.removed) { // loose flaps can stick out, so removing them may change the size
      const size = bounds(v, f).size;
      if (size.some((x, k) => Math.abs(x - wanted[k]) > Math.max(0.005 * wanted[k], 0.05))) trimmed = ` Loose flaps stuck out of the model. Without them it is ${size.map(mm).join(' × ')} mm, not ${wanted.map(mm).join(' × ')} mm.`;
      wanted = size;
    }
    if (round === 0 && o.drops.length) {
      const parts = shells(f, v.length / 3);
      const at = new Map(); // each vertex's piece
      for (let h = 0; h < f.length; h++) at.set(f[h], parts.of[(h / 3) | 0]);
      const gone = new Set(o.drops.map((p) => {
        let [best, off] = [-1, Infinity];
        for (const a of at.keys()) { const d = (v[3 * a] - p[0]) ** 2 + (v[3 * a + 1] - p[1]) ** 2 + (v[3 * a + 2] - p[2]) ** 2; if (d < off) { off = d; best = a; } }
        return Math.sqrt(off) < 0.05 + 1e-5 * Math.max(...wanted) ? at.get(best) : -1;
      }));
      gone.delete(-1);
      if (gone.size >= parts.n) throw new ReadError('That removes the whole scan. Undo it, or keep at least one piece.');
      f = keepFaces(f, (t) => !gone.has(parts.of[t]));
      ({ v, f } = fix.compact(v, f));
      dropped = gone.size;
      wanted = bounds(v, f).size;
    }
    facing.agreed += t.agreed;
    facing.turned += t.turned;
    if (round === 0 && o.trim) {
      const t = trimEdges(v, f, (ids) => !flat(null, ids));
      if (t.trimmed) {
        trims = t.trimmed;
        ({ v, f } = fix.compact(t.v, t.f));
        settle();
        wanted = bounds(v, f).size;
        grew = true;
      }
    }
    tell('Closing holes', 0.5 + 0.03 * round);
    if (!close(round === 0 ? holes : null)) break;
  }
  settle();

  // Closing a ragged hole can leave triangles that cut through each other. Take
  // out a small patch around each and close it again, if that leaves fewer.
  let rebuilt = 0;
  const uncross = () => {
    if (!any) return;
    let now = countCrossings(v, f, { seconds: 8 });
    for (const reach of [0, 1, 2, 3]) {
      if (!now?.count || now.count > Math.max(50, 0.02 * (f.length / 3))) return;
      const old = { v, f, wanted, holes: measure(v, f), filled: { ...filled }, base: { ...base }, tangle: { ...tangle }, removed, specks };
      let out = now.hit;
      for (let k = 0; k <= reach; k++) out = fix.spread(f, v.length / 3, out);
      f = keepFaces(f, (t) => !out[t]);
      const taken = old.f.length / 3 - f.length / 3;
      settle();
      for (let k = 0; k < 3 && close(); k++) settle();
      const m = measure(v, f);
      const then = countCrossings(v, f, { seconds: 8 });
      const size = m.size.every((x, k) => Math.abs(x - old.holes.size[k]) <= Math.max(0.002 * old.holes.size[k], 0.02));
      if (then && then.count < now.count && m.holes.length <= old.holes.holes.length && m.openEdges <= old.holes.openEdges + 4 && m.shells <= old.holes.shells && size) { now = then; rebuilt += taken; } else ({ v, f, wanted, removed, specks } = old, Object.assign(filled, old.filled), Object.assign(base, old.base), Object.assign(tangle, old.tangle));
    }
  };
  let missed = ''; // what couldn't be done to a selection
  for (const e of edits) {
    if (e.kind !== 'rebuild' && e.kind !== 'part') continue;
    const again = e.kind === 'rebuild';
    tell(again ? 'Rebuilding your selection' : 'Splitting it where you marked', 0.6);
    const yes = spotPoints(v, f, e.spots, Math.max(...bounds(v, f).size), e.loose);
    const r = (again ? renew : partHere)(v, f, yes);
    if (r) {
      ({ v, f } = fix.compact(r.v, r.f));
      settle();
      wanted = bounds(v, f).size;
      grew = true;
      step(again ? 'Rebuilt part' : 'Split', again ? `Gave the part you selected a new surface. Details smaller than about ${mm(r.cell)} mm are gone there, and the rest is as it was.` : `Cut a ${mm(r.gap)} mm gap where you marked it, and closed both sides.${r.pieces > 1 ? ` That makes ${many(r.pieces, 'piece')}.` : ''}`);
    } else missed = again ? 'We couldn’t rebuild a part you selected. Try selecting a little more around it, or rebuild the whole surface under More options.' : 'We couldn’t split it where you marked it. Brush a narrow band along the join. One side is enough.';
  }
  let sunk = 0; // solids inside others
  let fused = 0; // and ones that ran into each other
  if (o.inner && any) {
    const d = dropInner(v, f);
    if (d.dropped) { sunk = d.dropped; ({ v, f } = fix.compact(v, d.f)); }
    const j = openJoints(v, f);
    if (j) {
      const [old, was] = [{ v, f, wanted, grew, taller, filled: { ...filled }, base: { ...base }, tangle: { ...tangle }, facing: { ...facing }, removed, specks, twists }, measure(v, f)];
      const crossed = countCrossings(v, f, { seconds: 8 });
      f = j.f;
      settle();
      f = loft(v, f, 0.04 * Math.max(...was.size)).f;
      settle();
      for (let k = 0; k < 4 && closeAll(); k++) settle();
      const now = measure(v, f);
      const cut = countCrossings(v, f, { seconds: 8 });
      const size = now.size.every((x, k) => Math.abs(x - was.size[k]) <= Math.max(0.005 * was.size[k], 0.05));
      if (cut && crossed && cut.count < crossed.count && now.shells < was.shells && now.openEdges <= was.openEdges && size) fused = j.met;
      else ({ v, f, wanted, grew, taller, removed, specks, twists } = old, Object.assign(filled, old.filled), Object.assign(base, old.base), Object.assign(tangle, old.tangle), Object.assign(facing, old.facing));
    }
  }
  tell('Smoothing out overlaps', 0.62);
  uncross();
  step('Specks', !(o.specks > 0) ? 'Left alone, as you asked.' : removed ? `Removed ${many(removed, 'loose piece')} (${many(specks, 'triangle')}).${uncut.some((x, k) => Math.abs(x - alone[k]) > 0.05) ? ` Without them the model is ${alone.map(mm).join(' × ')} mm.` : ''}` : 'None.', removed > 0);
  step('Tangles', [tangle.parted && `Separated ${many(tangle.parted, 'edge')} where surfaces touched.`, tangle.crowded && `Fixed ${many(tangle.crowded, 'edge')} shared by three or more triangles, by removing ${many(tangle.removed, 'triangle')}.${trimmed}`, tangle.split && `Separated ${many(tangle.split, 'point')} where two surfaces touched.`].filter(Boolean).join(' ') || 'None.', Boolean(tangle.parted || tangle.crowded || tangle.split));
  step('Inside and out', [facing.agreed && `Flipped ${many(facing.agreed, 'triangle')} to match their neighbors.`, facing.turned && `Turned ${many(facing.turned, 'inside-out piece')} the right way.`, twists && `Took out ${many(twists, 'triangle')} where the surface twisted over itself.`].filter(Boolean).join(' ') || 'Already right.', Boolean(facing.agreed || facing.turned || twists));
  if (o.drops.length) step('Pieces', `Removed ${many(dropped, 'piece')} you chose.`, dropped > 0);
  if (floor !== null) step('Base', `Cut ${mm(o.cut)} mm off the bottom${base.added ? ' and closed it with a flat base' : ''}.`);
  const kept = holes.filter((h) => !h.close && chosen(o.picks, h)).length;
  step('Holes', !any ? 'Left open, as you asked.' : filled.holes ? `Closed ${many(filled.holes, 'hole')} with ${many(filled.added, 'new triangle')}.${filled.boxed ? ' The open underside got a flat base.' : ''}${filled.rounded ? ` ${filled.rounded === filled.holes ? (filled.holes === 1 ? 'It follows' : 'They follow') : `${n(filled.rounded)} of them ${filled.rounded === 1 ? 'follows' : 'follow'}`} the curve of the surface around ${filled.rounded === 1 ? 'it' : 'them'}.` : ''}${filled.sharp ? ` Carried sharp edges across ${filled.sharp === filled.holes ? (filled.holes === 1 ? 'it' : 'them') : `${n(filled.sharp)} of them`}.` : ''}${taller}${kept ? ` Left ${many(kept, 'other')} open, as you asked.` : ''}` : before.holes.length ? 'None small enough to close.' : 'None.', filled.holes > 0);

  if (sunk) step('Inside parts', `Took out ${many(sunk, 'solid')} that sat wholly inside another. It makes no difference to the print.`);
  if (fused) step('Merged parts', `Made one solid of ${n(fused)} that ran into each other, without the ends inside.`);
  if (layers) step('Second passes', `Trimmed ${many(layers, 'layer')} that lay on top of the same surface, and kept the parts that fill its holes.${ghost > 0.05 ? ` The scanner had lost its place, by up to ${mm(ghost)} mm, so we moved ${layers === 1 ? 'it' : 'them'} back first.` : ''}`);
  if (copied) step('Mirrored', 'Both sides of it match, so what was missing on one side was copied from the other.');
  if (o.trim) step('Edges', trims ? `Cut ${many(trims, 'ragged edge')} back to an even line.` : 'None were ragged.', trims > 0);
  if (joined) step('Gaps', `Joined ${many(joined, 'pair')} of edges that faced each other across a narrow gap.`);
  if (rebuilt) step('Overlaps', `Rebuilt ${many(rebuilt, 'triangle')} that cut through others or sat next to them.`);

  let skin = 0; // how fine the new skin is, if it got one
  if (o.rebuild) {
    tell('Rebuilding the surface', 0.64);
    const m = measure(v, f);
    const r = m.closed ? rebuild(v, f) : null;
    if (r) {
      ({ v, f } = r);
      skin = r.cell;
      const size = bounds(v, f).size;
      if (size.some((x, k) => Math.abs(x - wanted[k]) > 0.01)) { grew = true; wanted = size; }
      step('Rebuilt', `Wrapped the whole model in a new surface. Details smaller than about ${mm(skin)} mm are gone, and sharp edges are a little softer.`);
    } else step('Rebuilt', m.closed ? 'Left as it was. There was nothing solid to wrap.' : 'Left as it was, because it still has open holes.', false);
  }

  let traced = skin ? null : { v, f }; // the points where the scan had them, to tell its own triangles from ours
  const onFloor = (i) => floor !== null && Math.abs(v[3 * i + 2] - floor) <= ON;
  let rough = false; // smoothing was asked for and couldn't be done
  if (o.ripples) {
    tell('Looking for ripples', 0.645);
    const was = bounds(v, f).size;
    let found = null;
    const done = even(v, f, null, Math.max(...was), onFloor, (a, g) => { const c = calm(a, g); found = c?.found; return c ? c.v.map((x, i) => (onFloor((i / 3) | 0) ? a[i] : x)) : a; });
    if (done?.most > 1e-4) {
      v = done.moved;
      const size = bounds(v, f).size;
      if (size.some((x, k) => Math.abs(x - was[k]) > 0.01)) { grew = true; wanted = wanted.map((x, k) => x + size[k] - was[k]); }
    }
    step('Ripples', found && done ? `Took out ${found.map((w) => `waves ${mm(w.long)} mm apart and about ${mm(w.high)} mm high`).join(', and ')}. A pattern that belongs to the object can look the same, so check that nothing is missing.` : 'We found no even waves.', Boolean(found && done));
  }
  if (STRENGTHS[o.smooth] || o.smooth === 'auto') {
    tell('Smoothing', 0.65);
    const was = bounds(v, f).size;
    const auto = o.smooth === 'auto';
    let noisy = 0;
    const done = even(v, f, STRENGTHS[o.smooth], Math.max(...was), onFloor, auto ? (a, g, _, long, still) => { const r = suit(a, g, long, still); noisy = r.noisy; return r.v; } : smooth);
    if (done?.most > 1e-4) {
      v = done.moved;
      const size = bounds(v, f).size; // tips and corners get a little shorter, and that's meant
      const less = size.some((x, k) => Math.abs(x - was[k]) > Math.max(0.005 * was[k], 0.05));
      if (less) { grew = true; wanted = wanted.map((x, k) => x + size[k] - was[k]); }
      step('Smoothing', `${auto ? `${noisy > 0.01 ? `Found noise on ${Math.round(100 * noisy)}% of the surface, evened it out` : 'Found hardly any noise, so changed very little'}, and left clean detail alone.` : 'Evened out the surface and kept its edges.'} Half of it moved less than ${mm(Math.max(0.001, done.typical))} mm, and nothing moved more than ${mm(done.most)} mm.${less ? ` It’s now ${size.map(mm).join(' × ')} mm, not ${was.map(mm).join(' × ')} mm.` : ''}`);
    } else {
      rough = !done;
      step('Smoothing', done ? 'It was already smooth.' : 'Left as it was, because smoothing would have made the surface cut through itself.', false);
    }
  }

  let stuck = 0; // selections that couldn't be smoothed
  const soft = edits.filter((e) => e.kind === 'smooth');
  if (soft.length) {
    tell('Smoothing your selection', 0.655);
    const long = Math.max(...bounds(v, f).size);
    const was = bounds(v, f).size;
    let [points, far] = [0, 0];
    for (const e of soft) {
      const yes = spotPoints(traced ? traced.v : v, f, e.spots, long, e.loose || !traced);
      if (floor !== null) for (let i = 0; i < yes.length; i++) if (onFloor(i)) yes[i] = 0;
      const n1 = yes.reduce((s, x) => s + x, 0);
      if (!n1) continue;
      const done = even(v, f, null, long, null, (v1, f1) => smoothSpots(v1, f1, yes, long));
      if (!done) { stuck++; continue; }
      v = done.moved;
      points += n1;
      far = Math.max(far, done.most);
    }
    const size = bounds(v, f).size;
    if (size.some((x, k) => Math.abs(x - was[k]) > 0.01)) { grew = true; wanted = wanted.map((x, k) => x + size[k] - was[k]); }
    step('Smoothed parts', points ? `Evened out the ${soft.length > 1 ? `${soft.length} parts` : 'part'} you selected. Nothing moved more than ${mm(far)} mm.` : 'Left as they were.', points > 0);
  }

  if (o.target && f.length / 3 > o.target && simplify) {
    tell('Reducing triangles', 0.66);
    const from = f.length / 3;
    f = await simplify(v, f, o.target);
    ({ v, f } = fix.compact(v, f));
    settle();
    if (any && close()) settle();
    uncross();
    traced = null;
    step('Fewer triangles', `Went from ${n(from)} to ${n(f.length / 3)}.`);
  }
  if (o.thin) {
    tell('Tidying thin triangles', 0.67);
    const old = { v, f, traced, wanted, m: measure(v, f) };
    const crossed = countCrossings(v, f, { seconds: 8 });
    const t = tidy(v, f, 1e-4 * Math.max(...old.m.size));
    if (t.now < t.was) {
      ({ v, f } = fix.compact(v, t.f));
      settle();
      const m = measure(v, f);
      const then = countCrossings(v, f, { seconds: 8 });
      if (!crossed || !then || then.count > crossed.count || m.openEdges > old.m.openEdges || m.shells !== old.m.shells) { ({ v, f, traced, wanted } = old); t.now = t.was; } else traced = null;
    }
    step('Thin triangles', t.now < t.was ? `Tidied ${n(t.was - t.now)} of ${many(t.was, 'very thin triangle')}. The shape is the same.` : t.was ? `Left ${many(t.was, 'very thin triangle')}, because taking them out would change the shape.` : 'There were none.', t.now < t.was);
  }
  const notes = [];
  if (missed) notes.push(missed);
  if (stuck) notes.push('We couldn’t smooth a part you selected without making the surface cut through itself. Try selecting a little less.');
  if (o.thicken > 0) {
    tell('Thickening thin walls', 0.68);
    const share = (x) => (x === 0 ? 'None' : x < 0.001 ? 'Under 0.1%' : `${(100 * x).toFixed(x < 0.1 ? 1 : 0)}%`);
    const was = bounds(v, f).size;
    const r = thicken(v, f, o.thicken, onFloor);
    if (r && r.first > 0 && r.v !== v) {
      v = r.v;
      const size = bounds(v, f).size;
      if (size.some((x, k) => Math.abs(x - was[k]) > 0.01)) { grew = true; wanted = wanted.map((x, k) => x + size[k] - was[k]); }
      step('Thin walls', `${share(r.first)} of the surface was thinner than ${+o.thicken} mm. ${r.thin > 1e-4 ? `Now ${share(r.thin).toLowerCase()} is.` : 'Now none of it is.'} The thin parts were moved outward to make room.`);
      if (r.thin > 0.002) notes.push(`Some walls are still thinner than ${+o.thicken} mm. There wasn’t room to thicken them.`);
    } else step('Thin walls', r ? `Nothing was thinner than ${+o.thicken} mm.` : 'Left as they were. We ran out of time.', false);
  }
  // A round bottom loses its tip to a drain hole, and that's meant.
  const drilled = (was) => { const size = bounds(v, f).size; if (size.some((x, k) => Math.abs(x - was[k]) > 0.01)) { grew = true; wanted = wanted.map((x, k) => x + size[k] - was[k]); } };
  let trapped = pockets(v, f);
  const found = trapped.list;
  if (o.pockets && found.length) {
    tell(o.pockets === 'fill' ? 'Filling sealed spaces' : 'Draining sealed spaces', 0.69);
    const was = bounds(v, f).size;
    const inside = `${many(found.length, 'sealed space')} inside`;
    const d = o.pockets === 'drain' ? drain(v, f, trapped, { holes: Math.max(1, o.drains), wide: o.drainWide }) : { v, f: fillIn(f, trapped), holes: 0, sealed: 0 };
    const from = traced && d.v.slice();
    if (from) from.set(traced.v);
    ({ v, f } = fix.compact(d.v, d.f));
    if (from) traced = fix.compact(from, d.f);
    drilled(was);
    trapped = pockets(v, f);
    if (o.pockets === 'fill') step('Sealed spaces', `Filled in ${inside}, ${amount(found)} in all.`);
    else step('Sealed spaces', d.holes ? `Made ${many(d.holes, 'drain hole')}, ${+o.drainWide} mm across, into ${inside}.` : `Left ${inside} as ${found.length === 1 ? 'it was' : 'they were'}, because no ${+o.drainWide} mm drain hole fits.`, d.holes > 0);
    if (d.sealed) notes.push(`No ${+o.drainWide} mm drain hole fits ${d.sealed === 1 ? 'a sealed space' : `${n(d.sealed)} of the sealed spaces`}. Try a smaller hole, or fill it in.`);
  } else if (found.length) {
    const [it, holds] = found.length === 1 ? ['There’s a sealed space inside', 'It holds'] : [`There are ${n(found.length)} sealed spaces inside`, 'They hold'];
    notes.push(`${it}. ${holds} ${amount(found)}. ${o.process === 'filament' ? 'That’s fine for filament, but the slicer will leave it empty.' : `${{ resin: 'Resin', powder: 'Powder' }[o.process] || 'Resin or powder'} would be trapped in there. You can fill it in or add drain holes.`}`);
  }
  if (o.hollow > 0) {
    tell('Hollowing it out', 0.7);
    const m = measure(v, f);
    const solid = m.volume;
    const size = bounds(v, f).size;
    const h = m.closed && m.facing === 'outward' ? hollow(v, f, { wall: o.hollow, holes: o.drains, wide: o.drainWide }) : null;
    if (h) {
      const was = traced && h.v.slice();
      if (was) was.set(traced.v); // the lining is new, and the rest is still the scan
      ({ v, f } = fix.compact(h.v, h.f));
      if (was) traced = fix.compact(was, h.f);
      drilled(size);
      const saved = solid ? h.volume / solid : 0;
      step('Hollow', `Hollowed it out, with walls at least ${+o.hollow} mm thick. That takes ${(100 * saved).toFixed(0)}% less material.${h.holes ? ` Made ${many(h.holes, 'drain hole')}, ${+o.drainWide} mm across.` : ''}${h.sealed ? ` Left ${many(h.sealed, 'pocket')} solid, because no drain hole fits there.` : ''}`);
      if (!o.drains && o.process !== 'filament') notes.push(`It’s hollow, with no way in or out. ${o.process ? `Add a drain hole, or ${o.process} will be trapped inside.` : 'If you print in resin or powder, add a drain hole.'}`);
      else if (o.drains && h.holes < o.drains) notes.push(`Only ${many(h.holes, 'drain hole')} fit.`);
    } else {
      const why = m.closed ? `It isn’t thick enough to hollow out with ${+o.hollow} mm walls${o.drains ? ` and a ${+o.drainWide} mm drain hole` : ''}, so it’s still solid.` : 'It can’t be hollowed out until every hole is closed, so it’s still solid.';
      step('Hollow', why, false);
      notes.push(why);
    }
  }
  let look = null;
  let lowered = 0;
  if (o.color && file.paint) {
    tell('Putting the colors back', 0.72);
    look = repaint(whole, file.paint, traced || { v, f }, !traced);
    step('Colors', `${look.textured?.some((p) => p >= 0) ? 'Kept the scan’s picture on it.' : file.paint.uv ? 'Kept the scan’s colors, one for each point. The picture’s finest detail is lost, because the triangles are new.' : 'Kept the scan’s colors.'} New surface takes its color from around it.`);
  }
  if (o.bed) {
    const low = bounds(v, f).lo[2];
    v = v.map((x, i) => (i % 3 === 2 ? x - low : x));
    lowered = low;
    step('On the bed', `Moved it ${low > 0 ? 'down' : 'up'} ${mm(Math.abs(low))} mm so that it stands at zero.`, low !== 0);
  }

  tell('Writing the 3MF', 0.75);
  const bytes = await write(v, f, file.name, look);

  // From here on, only the file itself counts: read it back and measure that.
  tell('Reading it back', 0.85);
  const back = await threeMF(bytes);
  const after = inspect({ v: back.v, f: back.f });
  const exact = back.f.length === f.length && back.v.length === v.length && back.f.every((a, i) => a === f[i]) && back.v.every((x, i) => Math.fround(x) === Math.fround(v[i]));
  const slack = o.target ? 0.01 : 0.005;
  const sized = wanted.every((x, k) => Math.abs(x - after.size[k]) <= Math.max(slack * x, 0.05));
  const checks = [
    ['The file says exactly what we meant to write', exact && back.unit === 'mm'],
    [floor === null ? grew || filled.boxed || dropped ? 'It is the size it should be' : 'It is the same size as the scan, not counting specks' : 'It is the same size as the scan, not counting specks and what you cut off', sized],
    ['The surface is closed, with no holes', after.closed],
    ['No edge or point is tangled', !after.crowdedEdges && !after.pinchedVertices],
    ['The outside faces out', after.facing === 'outward'],
    ...(look ? [['The colors are the ones we meant to write', sameColors(look, f, back.paint)]] : []),
    ['The new surface doesn’t cut through the model', after.crossings !== null && after.crossings - (before.crossings || 0) <= Math.max(10, after.triangles / 5000)],
  ].map(([text, ok]) => ({ text, ok }));

  const left = [];
  const open = after.holes.filter((h) => { const p = chosen(o.picks, h); return !p || p.close; });
  const asked = after.holes.length - open.length;
  if (asked) left.push(`You left ${many(asked, 'hole')} open. The surface has no thickness there, so a slicer may close it or print it wrong.`);
  if (open.length) left.push(`${many(open.length, 'hole is', 'holes are')} still open. The widest is ${mm(open[0].span)} mm across. ${o.holes === Infinity ? 'They could not be closed.' : 'Click a hole to close it, or close them all.'}`);
  if (!checks.at(-1).ok && after.crossings) left.push(`The new surface cuts through the model in places (${n(after.crossings)} triangles), so it may print wrong. Cutting a little off the bottom often fixes this.`);
  else if (after.crossings) left.push(`${many(after.crossings, 'triangle cuts', 'triangles cut')} through others. Most slicers cope with this. Look at the slice preview before printing.`);
  if (after.crossings === null) left.push('We ran out of time looking for triangles that cut through each other.');
  if (after.slivers) left.push(`${many(after.slivers, 'triangle has', 'triangles have')} almost no area. Slicers ignore them.`);
  if (after.shells - after.cavities > 1) left.push(`It is in ${n(after.shells - after.cavities)} separate pieces. Pieces that don’t touch will print apart. Click a loose one on the model to remove it.`);
  for (const c of checks) if (!c.ok && c.text.startsWith('It is the s')) left.push(`The size changed from ${wanted.map(mm).join(' × ')} mm to ${after.size.map(mm).join(' × ')} mm.`);
  if (rough) left.push('We couldn’t smooth this one without making the surface cut through itself, so it isn’t smoothed.');
  left.push(...notes);
  if (file.lightened) left.push(file.lightened);
  let room = null; // how it goes on their printer
  if (o.plate?.every((x) => x > 0)) {
    room = fits(after.size, o.plate);
    const has = `Your printer has room for ${o.plate.map((x) => +x).join(' × ')} mm`;
    if (!room.how) left.push(`It’s too big for your printer. ${has}, and this is ${after.size.map(mm).join(' × ')} mm.${room.by >= 0.1 ? ` At ${(100 * room.by).toFixed(room.by > 0.99 ? 1 : 0)}% of its size it would fit.` : ''}`);
    else if (room.how === 'turned') left.push(`It only fits your printer turned at an angle on the bed. ${has}.`);
    else if (room.how === 'tipped') left.push(`It’s too tall or too wide for your printer as it stands, but it fits lying on another side. ${has}.`);
  }
  const invented = after.area ? filled.area / after.area : 0;

  tell('Done', 1);
  return { stitched: Boolean(joined || layers || copied),
    ready: checks.every((c) => c.ok), before, after, steps, checks, left, invented, bytes, scan, traced, look, lowered,
    room, pockets: trapped.list.map(({ volume, span, at }) => ({ volume, span, at: at.map((x, k) => (k === 2 ? x - lowered : x)) })), sealed: found.length,
    rebuilt: skin,
    base: after.area ? base.area / after.area : 0,
    holes: holes.sort((a, b) => b.span - a.span),
    mesh: { v: back.v, f: back.f }, unit: UNIT_NAMES[unit], notes: file.notes,
  };
}
