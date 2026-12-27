// The whole job: a scan goes in, a checked 3MF and a report come out.
import { bounds, keepFaces, measure } from './mesh.js';
import { countCrossings } from './cross.js';
import { fillHoles } from './fill.js';
import * as fix from './repair.js';
import { ReadError, UNITS, UNIT_NAMES, threeMF } from './read.js';
import { write } from './write.js';

export const DEFAULTS = {
  unit: null, // for files that don't say: mm, cm, m, in, ft or um
  weld: 0.001, // mm
  specks: 0.01, // drop pieces smaller than this share of the main one
  holes: 10, // mm across; Infinity closes every hole
  target: 0, // triangles to reduce to; 0 keeps them all
  bed: false, // move the lowest point to z = 0
};

const n = (x) => x.toLocaleString('en-US');
const many = (x, one, more = `${one}s`) => `${n(x)} ${x === 1 ? one : more}`;
const mm = (x) => (x >= 100 ? x.toFixed(0) : x >= 1 ? x.toFixed(1) : x.toPrecision(2));

/** Turns what was read into one mesh in millimeters. */
export function prepare(file, unit) {
  const used = unit || file.unit || 'mm';
  const mesh = file.soup ? fix.shareCorners(file.v, file.f) : { ...fix.compact(file.v, file.f), merged: 0 };
  const scale = UNITS[used];
  return { v: scale === 1 ? mesh.v : mesh.v.map((x) => x * scale), f: mesh.f, unit: used, merged: mesh.merged };
}

export function inspect(mesh) {
  const m = measure(mesh.v, mesh.f);
  m.crossings = countCrossings(mesh.v, mesh.f)?.count ?? null;
  return m;
}

export async function clean(file, options = {}, tell = () => {}, simplify = null) {
  const o = { ...DEFAULTS, ...options };
  const steps = [];
  const step = (title, text, changed = true) => steps.push({ title, text, changed });
  tell('Measuring the scan', 0.05);
  let { v, f, unit, merged } = prepare(file, o.unit);
  const before = inspect({ v, f });

  tell('Closing cracks', 0.2);
  const rims = fix.weldRims(v, f, o.weld);
  const short = fix.collapseShort(v, rims.f, o.weld);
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
    const s = fix.dropSmallShells(v, f, o.specks);
    f = s.f;
    removed += s.removed;
    specks += s.triangles;
  };
  sweep();
  if (!f.length) throw new ReadError('Nothing is left after removing broken triangles.');
  ({ v, f } = fix.compact(v, f));
  let wanted = bounds(v, f).size;
  const alone = wanted;
  let trimmed = '';

  tell('Untangling the surface', 0.42);
  const tangle = { crowded: 0, removed: 0, split: 0 };
  const facing = { agreed: 0, turned: 0 };
  const filled = { holes: 0, added: 0, area: 0 };
  const settle = () => {
    const u = fix.untangle(v, f);
    v = u.v;
    f = fix.dropBad(u.f).f;
    for (const k in tangle) tangle[k] += u[k];
    if (u.removed || u.split) sweep();
    ({ v, f } = fix.compact(v, f));
    const t = fix.faceOutward(v, f);
    f = t.f;
    return t;
  };
  const close = () => {
    const filling = fillHoles(v, f, (rim) => rim.span <= o.holes);
    v = filling.v;
    f = filling.f;
    filled.holes += filling.filled;
    filled.added += filling.added;
    filled.area += filling.invented;
    return filling.filled;
  };
  for (let round = 0; round < 4; round++) {
    const t = settle();
    if (round === 0 && tangle.removed) { // loose flaps can stick out, so removing them may change the size
      const size = bounds(v, f).size;
      if (size.some((x, k) => Math.abs(x - wanted[k]) > Math.max(0.005 * wanted[k], 0.05))) trimmed = ` Loose flaps stuck out of the model. Without them it is ${size.map(mm).join(' × ')} mm, not ${wanted.map(mm).join(' × ')} mm.`;
      wanted = size;
    }
    facing.agreed += t.agreed;
    facing.turned += t.turned;
    tell('Closing holes', 0.5 + 0.03 * round);
    if (!(o.holes > 0) || !close()) break;
  }
  settle();

  // Closing a ragged hole can leave triangles that cut through each other. Take
  // out a small patch around each and close it again, if that leaves fewer.
  let rebuilt = 0;
  const uncross = () => {
    if (!(o.holes > 0)) return;
    let now = countCrossings(v, f, { seconds: 8 });
    for (const reach of [0, 1, 2, 3]) {
      if (!now?.count || now.count > Math.max(50, 0.02 * (f.length / 3))) return;
      const old = { v, f, holes: measure(v, f), filled: { ...filled }, tangle: { ...tangle }, removed, specks };
      let out = now.hit;
      for (let k = 0; k <= reach; k++) out = fix.spread(f, v.length / 3, out);
      f = keepFaces(f, (t) => !out[t]);
      const taken = old.f.length / 3 - f.length / 3;
      settle();
      for (let k = 0; k < 3 && close(); k++) settle();
      const m = measure(v, f);
      const then = countCrossings(v, f, { seconds: 8 });
      const size = m.size.every((x, k) => Math.abs(x - old.holes.size[k]) <= Math.max(0.002 * old.holes.size[k], 0.02));
      if (then && then.count < now.count && m.holes.length <= old.holes.holes.length && m.openEdges <= old.holes.openEdges + 4 && m.shells <= old.holes.shells && size) { now = then; rebuilt += taken; } else ({ v, f, removed, specks } = old, Object.assign(filled, old.filled), Object.assign(tangle, old.tangle));
    }
  };
  tell('Smoothing out overlaps', 0.62);
  uncross();
  step('Specks', !(o.specks > 0) ? 'Left alone, as you asked.' : removed ? `Removed ${many(removed, 'loose piece')} (${many(specks, 'triangle')}).${before.size.some((x, k) => Math.abs(x - alone[k]) > 0.05) ? ` Without them the model is ${alone.map(mm).join(' × ')} mm.` : ''}` : 'None.', removed > 0);
  step('Tangles', [tangle.crowded && `Fixed ${many(tangle.crowded, 'edge')} shared by three or more triangles, by removing ${many(tangle.removed, 'triangle')}.${trimmed}`, tangle.split && `Separated ${many(tangle.split, 'point')} where two surfaces touched.`].filter(Boolean).join(' ') || 'None.', Boolean(tangle.crowded || tangle.split));
  step('Inside and out', [facing.agreed && `Flipped ${many(facing.agreed, 'triangle')} to match their neighbors.`, facing.turned && `Turned ${many(facing.turned, 'inside-out piece')} the right way.`].filter(Boolean).join(' ') || 'Already right.', Boolean(facing.agreed || facing.turned));
  step('Holes', !(o.holes > 0) ? 'Left open, as you asked.' : filled.holes ? `Closed ${many(filled.holes, 'hole')} with ${many(filled.added, 'new triangle')}.` : before.holes.length ? 'None small enough to close.' : 'None.', filled.holes > 0);

  if (rebuilt) step('Overlaps', `Rebuilt ${many(rebuilt, 'triangle')} that cut through others or sat next to them.`);

  if (o.target && f.length / 3 > o.target && simplify) {
    tell('Reducing triangles', 0.66);
    const from = f.length / 3;
    f = await simplify(v, f, o.target);
    ({ v, f } = fix.compact(v, f));
    settle();
    if (o.holes > 0 && close()) settle();
    uncross();
    step('Fewer triangles', `Went from ${n(from)} to ${n(f.length / 3)}.`);
  }
  if (o.bed) {
    const low = bounds(v, f).lo[2];
    v = v.map((x, i) => (i % 3 === 2 ? x - low : x));
    step('On the bed', `Moved it ${low > 0 ? 'down' : 'up'} ${mm(Math.abs(low))} mm so that it stands at zero.`, low !== 0);
  }

  tell('Writing the 3MF', 0.75);
  const bytes = await write(v, f, file.name);

  // From here on, only the file itself counts: read it back and measure that.
  tell('Reading it back', 0.85);
  const back = await threeMF(bytes);
  const after = inspect({ v: back.v, f: back.f });
  const exact = back.f.length === f.length && back.v.length === v.length && back.f.every((a, i) => a === f[i]) && back.v.every((x, i) => Math.fround(x) === Math.fround(v[i]));
  const slack = o.target ? 0.01 : 0.005;
  const sized = wanted.every((x, k) => Math.abs(x - after.size[k]) <= Math.max(slack * x, 0.05));
  const checks = [
    ['The file says exactly what we meant to write', exact && back.unit === 'mm'],
    ['It is the same size as the scan, not counting specks', sized],
    ['The surface is closed, with no holes', after.closed],
    ['No edge or point is tangled', !after.crowdedEdges && !after.pinchedVertices],
    ['The outside faces out', after.facing === 'outward'],
  ].map(([text, ok]) => ({ text, ok }));

  const left = [];
  if (after.holes.length) left.push(`${many(after.holes.length, 'hole is', 'holes are')} still open. The widest is ${mm(after.holes[0].span)} mm across. ${o.holes === Infinity ? 'They could not be closed.' : 'Choose “Close every hole” to cover them.'}`);
  if (after.crossings) left.push(`${many(after.crossings, 'triangle cuts', 'triangles cut')} through others. Most slicers cope with this. Look at the slice preview before printing.`);
  if (after.crossings === null) left.push('We ran out of time looking for triangles that cut through each other.');
  if (after.slivers) left.push(`${many(after.slivers, 'triangle has', 'triangles have')} almost no area. Slicers ignore them.`);
  if (after.shells - after.cavities > 1) left.push(`It is in ${n(after.shells - after.cavities)} separate pieces. Pieces that don’t touch will print apart.`);
  for (const c of checks) if (!c.ok && c.text.startsWith('It is the same')) left.push(`The size changed from ${wanted.map(mm).join(' × ')} mm to ${after.size.map(mm).join(' × ')} mm.`);
  const invented = after.area ? filled.area / after.area : 0;

  tell('Done', 1);
  return {
    ready: checks.every((c) => c.ok), before, after, steps, checks, left, invented, bytes,
    mesh: { v: back.v, f: back.f }, unit: UNIT_NAMES[unit], notes: file.notes,
  };
}
