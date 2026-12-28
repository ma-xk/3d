// Runs the engine off the page's main thread, so the page never freezes.
import { clean, guess, inspect, prepare } from './engine/clean.js';
import { findFloor, turnUp } from './engine/cut.js';
import { bounds, containers, firstFaces, measure, shellVolumes, shells } from './engine/mesh.js';
import { ReadError, UNITS, read } from './engine/read.js';
import { partTwins, shareCorners } from './engine/repair.js';
import { bands, thickness } from './engine/thick.js';
import { MeshoptSimplifier } from './vendor/meshopt_simplifier.js';
import { writeSTL } from './engine/write.js';

let file = null;
let last = null; // the finished mesh

async function simplify(v, f, target) {
  await MeshoptSimplifier.ready;
  return MeshoptSimplifier.simplify(f, Float32Array.from(v), 3, 3 * target, 1)[0];
}

/** Puts the triangles we made up after the ones that came from the scan. */
function sort(before, after) {
  const v = Float32Array.from(before.v);
  const all = new Float64Array(before.v.length + after.v.length);
  all.set(v);
  all.set(Float32Array.from(after.v), before.v.length); // the file holds decimals of 32-bit numbers
  const f = new Uint32Array(before.f.length + after.f.length);
  f.set(before.f);
  f.set(after.f.map((a) => a + before.v.length / 3), before.f.length);
  const first = firstFaces(shareCorners(all, f).f);
  const old = before.f.length / 3;
  const real = [];
  const made = [];
  for (let t = 0; t < after.f.length / 3; t++) (first[old + t] < old ? real : made).push(after.f[3 * t], after.f[3 * t + 1], after.f[3 * t + 2]);
  return { f: Uint32Array.from([real, made].flatMap((x) => x)), made: real.length / 3 };
}

/** The separate pieces, largest first: how long each is and one of its points,
 * given as it was before smoothing, since a repair looks for it there. */
function pieces(v, f, was) {
  const parts = shells(f, v.length / 3);
  if (parts.n > 1) { // the inside of a hollow piece belongs to it
    const vol = shellVolumes(v, f, parts);
    const within = containers(v, f, parts, vol);
    const to = Array.from(vol, (x, i) => (x < 0 && within[i] >= 0 ? within[i] : i));
    const left = [...new Set(to)];
    parts.of = parts.of.map((i) => left.indexOf(to[i]));
    parts.size = left.map((i) => to.reduce((s, x, j) => s + (x === i ? parts.size[j] : 0), 0));
  }
  const all = Array.from(parts.size, (triangles) => ({ triangles, first: Infinity, lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] }));
  for (let h = 0; h < f.length; h++) {
    const p = all[parts.of[(h / 3) | 0]];
    if (f[h] < p.first) p.first = f[h]; // the lowest numbers are the scan's own points
    for (let k = 0; k < 3; k++) { const x = v[3 * f[h] + k]; if (x < p.lo[k]) p.lo[k] = x; if (x > p.hi[k]) p.hi[k] = x; }
  }
  const order = all.map((_, i) => i).sort((a, b) => all[b].triangles - all[a].triangles);
  const rank = [];
  order.forEach((i, k) => { rank[i] = k; });
  return { of: parts.of.map((i) => rank[i]), pieces: order.map((i) => ({ span: Math.hypot(...all[i].hi.map((x, k) => x - all[i].lo[k])), at: [0, 1, 2].map((k) => was[3 * all[i].first + k]) })) };
}

const show = (mesh, m, extra = {}) => ({ v: Float32Array.from(mesh.v), f: Uint32Array.from(mesh.f), made: mesh.f.length / 3, rims: m.rims, low: m.low, size: m.size, ...extra });
const light = ({ rims, ...m }) => m;

onmessage = async ({ data }) => {
  const { job } = data;
  try {
    if (data.bytes) {
      postMessage({ job, progress: 'Reading the file', done: 0.02 });
      last = null;
      file = { ...(await read(data.name, data.bytes)), name: data.name.replace(/\.\w+$/, '') };
      file.size = bounds(file.v, file.f).size;
      const unit = file.unit || guess(file.size);
      const mesh = prepare(file, unit);
      const m = inspect(mesh);
      const real = prepare(file, 'mm'); // as the file has it, whatever the unit turns out to be
      file.floor = findFloor(real.v, real.f, m.rims.map((x) => x / UNITS[unit]));
      const picture = show(mesh, m);
      postMessage({ job, opened: { size: file.size, unit, told: Boolean(file.unit), notes: file.notes, before: light(m), ground: Boolean(file.floor?.sure), picture } }, [picture.v.buffer, picture.f.buffer]);
      return;
    }
    if (data.floor) {
      const found = file.floor;
      const low = found && bounds(turnUp(file.v, found.up), file.f).lo[2];
      postMessage({ job, floor: found && { up: found.up, cut: (found.height - low) * UNITS[data.unit] * data.scale } });
      return;
    }
    if (data.thin) { // how thick the walls are, for the picture
      const { v, f } = last;
      const long = Math.max(...bounds(v, f).size);
      const most = Math.min(long, Math.max(10, 4 * data.thin));
      if (!last.walls || last.walls.most < most) last.walls = { ...thickness(v, f, most, (x) => postMessage({ job, progress: 'Measuring the walls', done: 0.98 * x })), most };
      const { band, thin } = bands(f, v.length / 3, last.walls, data.thin);
      const from = [0, 0, 0, 0];
      for (const b of band) from[b + 1] += 3;
      for (let b = 1; b < 4; b++) from[b] += from[b - 1];
      const at = from.slice();
      const g = new Uint32Array(f.length);
      band.forEach((b, t) => { for (let k = 0; k < 3; k++) g[at[b]++] = f[3 * t + k]; });
      const wall = last.walls.wall.slice();
      postMessage({ job, walls: { f: g, from, wall, thin, least: data.thin, most: last.walls.most } }, [g.buffer, wall.buffer]);
      return;
    }
    if (data.stl) {
      const v = partTwins(last.v, last.f);
      const bytes = writeSTL(v, last.f);
      const back = await read('check.stl', bytes); // read it back, as with the 3MF
      let same = back.f.length === last.f.length;
      for (let h = 0; same && h < last.f.length; h++) for (let k = 0; k < 3; k++) if (back.v[3 * back.f[h] + k] !== Math.fround(v[3 * last.f[h] + k])) same = false;
      const m = same && last.closed && measure(...Object.values(shareCorners(back.v, back.f)).slice(0, 2));
      if (!same || (m && !m.closed)) throw new ReadError('The STL didn’t come out right. Use the 3MF instead.');
      postMessage({ job, stl: bytes }, [bytes.buffer]);
      return;
    }
    const r = await clean(file, data.options, (progress, done) => postMessage({ job, progress, done }), simplify);
    const before = prepare(file, data.options.unit, data.options.up, data.options.scale);
    const reduced = !r.traced; // then no triangle is an original
    const order = reduced ? { whole: true } : sort(r.scan, r.traced);
    const one = show(before, r.before);
    const two = show(r.mesh, r.after, order);
    last = { v: r.mesh.v, f: two.f.slice(), closed: r.after.closed };
    const parts = pieces(r.mesh.v, two.f, r.traced?.v || r.mesh.v);
    two.of = parts.of;
    postMessage({ job, cleaned: { ...r, before: light(r.before), after: light(r.after), mesh: undefined, scan: undefined, traced: undefined, pictures: [one, two], pieces: parts.pieces, painted: !reduced } }, [one.v.buffer, one.f.buffer, two.v.buffer, two.f.buffer, two.of.buffer, r.bytes.buffer]);
  } catch (e) {
    if (e instanceof ReadError) postMessage({ job, error: e.message });
    else postMessage({ job, error: `Something went wrong: ${e.message}`, unexpected: e.stack });
  }
};
