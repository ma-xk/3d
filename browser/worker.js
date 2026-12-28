// Runs the engine off the page's main thread, so the page never freezes.
import { clean, guess, inspect, prepare } from './engine/clean.js';
import { findFloor, turnUp } from './engine/cut.js';
import { bounds, containers, firstFaces, measure, shellVolumes, shells } from './engine/mesh.js';
import { ReadError, TOO_BIG, UNITS, read } from './engine/read.js';
import { partTwins, shareCorners } from './engine/repair.js';
import { beside, byHand, combine } from './engine/combine.js';
import { compare } from './engine/compare.js';
import { hugeSTL, lighter, lightened } from './engine/huge.js';
import { pack, unpack as openProject } from './engine/project.js';
import { bands, thickness } from './engine/thick.js';
import { MeshoptSimplifier } from './vendor/meshopt_simplifier.js';
import { writeSTL } from './engine/write.js';
import { colorOBJ, repaint, skin } from './engine/paint.js';
import { unzip } from './engine/zip.js';

let file = null;
let scans = []; // each file that was opened, when one scan is made of several, with the page's `id` for it
let last = null; // the finished mesh

/** Opens the pictures, so that colors can be read off them. */
async function develop(paint) {
  for (const image of paint.images) {
    const small = await createImageBitmap(new Blob([image.bytes], { type: image.type }));
    const by = Math.min(1, 4096 / Math.max(small.width, small.height));
    const [w, h] = [Math.max(1, Math.round(small.width * by)), Math.max(1, Math.round(small.height * by))];
    const canvas = new OffscreenCanvas(w, h);
    const ink = canvas.getContext('2d', { willReadFrequently: true });
    ink.drawImage(small, 0, 0, w, h);
    small.close();
    image.pixels = { w, h, data: ink.getImageData(0, 0, w, h).data };
    if (image.type === 'image/webp') { // a 3MF can only hold PNG and JPEG
      image.bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 })).arrayBuffer());
      image.type = 'image/jpeg';
    }
  }
}

/** A ZIP from a scanning app: the scan in it, and what came along. */
async function unpack(name, bytes) {
  let files;
  try { files = await unzip(bytes); } catch { throw new ReadError('This ZIP file is damaged or incomplete.'); }
  const names = [...files.keys()].filter((n) => !/(^|\/)(\.|__MACOSX)/.test(n));
  const main = ['glb', 'obj', '3mf', 'ply', 'stl', 'xyz', 'pts', 'asc'].map((end) => names.find((n) => n.toLowerCase().endsWith(`.${end}`))).find(Boolean);
  if (!main) throw new ReadError('There is no STL, OBJ, PLY, 3MF, GLB or XYZ file in this ZIP.');
  const beside = [];
  for (const n of names) if (/\.(mtl|png|jpe?g|webp)$/i.test(n)) beside.push([n, await files.get(n)()]);
  return [main, await files.get(main)(), beside];
}

const buffers = (s) => (s ? [s.v.buffer, s.f.buffer, s.rgb.buffer, ...(s.uv ? [s.uv.buffer] : [])] : []);

async function simplify(v, f, target, flags) {
  await MeshoptSimplifier.ready;
  return MeshoptSimplifier.simplify(f, Float32Array.from(v), 3, 3 * target, 1, flags)[0];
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
const reducedSTL = (s) => Boolean(s.full && s.kind === 'stl'); // a project keeps the reduced one, since the full one can be too big to save
/** The scans as they were matched, each in a color of its own. */
function matched(unit, up, scale) {
  const { v, f, rgb } = file.stack;
  const m = prepare({ v, f, soup: false }, unit, up, scale);
  const b = bounds(m.v, m.f);
  return show(m, { rims: new Float32Array(0), low: b.lo, size: b.size }, { skin: { v: Float32Array.from(m.v), f: Uint32Array.from(m.f), rgb: rgb.slice(), uv: null, parts: [{ image: -1, from: 0, n: m.f.length }] }, always: true });
}

/** Shows a scan that was just opened, or put together. */
function present(job, trouble = '', project = null) {
  file.size = bounds(file.v, file.f).size;
  const unit = file.unit || guess(file.size);
  const mesh = prepare(file, unit);
  const m = inspect(mesh);
  const real = prepare(file, 'mm'); // as the file has it, whatever the unit turns out to be
  file.floor = findFloor(real.v, real.f, m.rims.map((x) => x / UNITS[unit]));
  const picture = file.stack ? matched(unit) : show(mesh, m, file.paint ? { skin: skin(mesh.v, mesh.f, repaint(mesh, file.paint, mesh)) } : {});
  postMessage({ job, opened: { size: file.size, unit, told: file.told ?? Boolean(file.unit), notes: file.notes, trouble: trouble || file.trouble || '', ids: scans.map((s) => s.id), light: scans.map(reducedSTL), project, scans: file.placed || [{ name: file.name, used: true, sure: true }], before: light(m), ground: Boolean(file.floor?.sure), picture, images: file.paint && file.paint.images.map(({ bytes, type }) => ({ bytes, type })) } }, [picture.v.buffer, picture.f.buffer, ...buffers(picture.skin)]);
}

onmessage = async ({ data }) => {
  const { job } = data;
  try {
    if (data.files) {
      postMessage({ job, progress: 'Reading the file', done: 0.02 });
      last = null;
      const next = data.keep ? scans.filter((_, i) => data.keep.includes(i)) : [];
      const had = data.keep ? file : null;
      const old = had?.laid && { ...had.laid, moves: had.laid.moves.filter((_, i) => data.keep.includes(i)), sure: had.laid.sure.filter((_, i) => data.keep.includes(i)), hand: had.laid.hand.filter((_, i) => data.keep.includes(i)) };
      let laid = old?.hand.some(Boolean) && old.moves.some(Boolean) ? old : null; // whoever placed one by hand wants it to stay there
      let trouble = '';
      let project = null;
      let { files } = data;
      if (files.length === 1 && /\.scanmender$/i.test(files[0].name)) {
        const p = await openProject(files[0].bytes);
        files = p.scans.map((one, k) => ({ ...one, id: `${files[0].id}.${k}` }));
        laid = p.laid;
        project = { name: p.name, choices: p.choices, parts: p.parts, sources: files.map(({ id, name, bytes, beside: with_ }) => ({ id, name, file: new Blob([bytes]), beside: with_.map(([n, b]) => [n, new Blob([b])]) })) };
      }
      try {
        for (const one of files) {
          const [name, bytes, more] = /\.zip$/i.test(one.name) ? await unpack(one.name, one.bytes) : [one.name, one.bytes || one.file, one.beside];
          const huge = /\.stl$/i.test(name) && await hugeSTL(bytes, (x) => postMessage({ job, progress: 'Reading a very big file', done: 0.02 + 0.2 * x }));
          let got = { ...(huge || await read(name, bytes instanceof Blob ? new Uint8Array(await bytes.arrayBuffer()) : bytes, more, (x) => postMessage({ job, progress: 'Joining the dots', done: 0.03 + 0.4 * x }))), name: one.name.replace(/\.\w+$/, ''), id: one.id };
          if (got.paint) {
            postMessage({ job, progress: 'Reading the colors', done: 0.03 });
            try { await develop(got.paint); } catch { got.paint = null; got.notes.push('The scan’s picture couldn’t be opened, so its colors are left out.'); }
          }
          got = await lighter(got, simplify, (x) => postMessage({ job, progress: 'Reducing a very big scan', done: 0.22 + 0.2 * x }));
          if (one.full) got = { ...got, full: one.full, lightened: lightened(one.full, got.f.length / 3) }; // it was reduced before it was saved
          next.push(got);
        }
        file = next.length > 1 ? { ...combine(next, (progress, done) => postMessage({ job, progress, done }), laid), name: next[0].name } : next[0];
        scans = next;
      } catch (e) { // show what there was before, or the first scan on its own
        if (!(e instanceof ReadError) || !(had || next.length)) throw e;
        trouble = e.message;
        if (!had) { file = next[0]; scans = [next[0]]; }
      }
      present(job, trouble, project);
      return;
    }
    if (data.beside !== undefined) { // two pictures to click matching points on
      const two = beside(scans, file.laid, data.beside).map(({ v, f, rgb }) => {
        const b = bounds(v, f);
        const at = Float32Array.from(v);
        return show({ v: at, f }, { rims: new Float32Array(0), low: b.lo, size: b.size }, { skin: { v: at.slice(), f: f.slice(), rgb, uv: null, parts: [{ image: -1, from: 0, n: f.length }] }, always: true });
      });
      postMessage({ job, beside: { which: data.beside, two } }, two.flatMap((x) => [x.v.buffer, x.f.buffer, ...buffers(x.skin)]));
      return;
    }
    if (data.pins) { // and those points
      try {
        file = { ...byHand(scans, file.laid, data.pins.which, data.pins.pairs, (progress, done) => postMessage({ job, progress, done })), name: scans[0].name };
      } catch (e) {
        if (!(e instanceof ReadError)) throw e;
        postMessage({ job, unpinned: e.message });
        return;
      }
      last = null;
      present(job);
      return;
    }
    if (data.pack) { // the scans as they were opened, in the order they are in here
      const by = new Map(data.pack.files.map((x) => [x.id, x]));
      let bytes;
      try {
        bytes = await pack({ ...data.pack, scans: scans.map((s) => (reducedSTL(s) ? { name: s.name + '.stl', bytes: writeSTL(s.v, s.f), beside: [], full: s.full } : by.get(s.id))), laid: scans.length > 1 ? file.laid : null });
      } catch (e) {
        postMessage({ job, unpacked: 'This is too big to save as a project in this browser. Download the repaired model instead, or save a smaller scan.' });
        return;
      }
      postMessage({ job, packed: bytes }, [bytes.buffer]);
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
    if (data.heat) { // how far the model is from the scan, for the picture
      const { v, f, lowered, was, real, options: o } = last;
      const scan = file.stack ? prepare({ ...file.stack, soup: false }, o.unit, o.up, o.scale) : last.scan; // the scans themselves, not the blend of them
      const made = was && new Uint8Array(v.length / 3).fill(1);
      if (was) for (let h = 0; h < 3 * real; h++) made[f[h]] = 0;
      last.heat ||= compare(v, f, lowered ? { v: scan.v.map((x, i) => (i % 3 === 2 ? x - lowered : x)), f: scan.f } : scan, (x) => postMessage({ job, progress: 'Comparing it with the scan', done: 0.98 * x }), made);
      postMessage({ job, heat: last.heat });
      return;
    }
    if (data.edit) { // a selection, as places in the file
      const { v, f, was, real, options: o, lowered } = last;
      const { kind, chosen } = data.edit;
      const all = [];
      let ours = 0;
      chosen.forEach((x, t) => { if (!x) return; if (t < real) all.push(t); else { ours++; if (kind !== 'delete' || !was) all.push(t); } });
      let at = new Float64Array(9 * all.length);
      all.forEach((t, i) => { for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) at[9 * i + 3 * j + k] = was ? was[3 * f[3 * t + j] + k] : v[3 * f[3 * t + j] + k] + (k === 2 ? lowered : 0); });
      if (o.up) at = turnUp(at, o.up, true);
      at = at.map((x) => x / (UNITS[o.unit] * o.scale));
      postMessage({ job, edit: { kind, spots: at, loose: !was, ours } }, [at.buffer]);
      return;
    }
    if (data.obj) {
      const bytes = colorOBJ(last.v, last.f, last.rgb);
      postMessage({ job, obj: bytes }, [bytes.buffer]);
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
    const one = file.stack ? matched(data.options.unit, data.options.up, data.options.scale) : show(before, r.before, r.look ? { skin: skin(before.v, before.f, repaint(before, file.paint, before)) } : {});
    const two = show(r.mesh, r.after, r.look ? { ...order, skin: skin(r.mesh.v, r.mesh.f, r.look) } : order);
    last = { v: r.mesh.v, f: two.f.slice(), closed: r.after.closed, rgb: r.look?.rgb, scan: r.scan, was: r.traced?.v, real: two.made, options: data.options, lowered: r.lowered };
    const parts = pieces(r.mesh.v, two.f, r.traced?.v || r.mesh.v);
    two.of = parts.of;
    postMessage({ job, cleaned: { ...r, before: light(r.before), after: light(r.after), mesh: undefined, look: undefined, colored: Boolean(r.look), scan: undefined, traced: undefined, pictures: [one, two], pieces: parts.pieces, painted: !reduced } }, [one.v.buffer, one.f.buffer, two.v.buffer, two.f.buffer, two.of.buffer, r.bytes.buffer, ...buffers(one.skin), ...buffers(two.skin)]);
  } catch (e) {
    if (e instanceof ReadError) postMessage({ job, error: e.message });
    else if (e instanceof RangeError && /alloc|memory/i.test(e.message)) postMessage({ job, error: TOO_BIG });
    else postMessage({ job, error: `Something went wrong: ${e.message}`, unexpected: e.stack });
  }
};
