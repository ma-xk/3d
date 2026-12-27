// Runs the engine off the page's main thread, so the page never freezes.
import { clean, inspect, prepare } from './engine/clean.js';
import { bounds, firstFaces } from './engine/mesh.js';
import { ReadError, read } from './engine/read.js';
import { shareCorners } from './engine/repair.js';
import { MeshoptSimplifier } from './vendor/meshopt_simplifier.js';

let file = null;

async function simplify(v, f, target) {
  await MeshoptSimplifier.ready;
  return MeshoptSimplifier.simplify(f, Float32Array.from(v), 3, 3 * target, 1)[0];
}

/** Phones often measure in meters and don't say so. A 0.2 mm model is really 0.2 m. */
function guess(size) {
  const longest = Math.max(...size);
  if (longest >= 3 && longest <= 2000) return 'mm';
  return ['m', 'in', 'cm', 'um'].find((u) => { const x = longest * { m: 1000, in: 25.4, cm: 10, um: 0.001 }[u]; return x >= 10 && x <= 600; }) || 'mm';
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

const show = (mesh, m, extra = {}) => ({ v: Float32Array.from(mesh.v), f: Uint32Array.from(mesh.f), made: mesh.f.length / 3, rims: m.rims, low: m.low, size: m.size, ...extra });
const light = ({ rims, ...m }) => m;

onmessage = async ({ data }) => {
  const { job } = data;
  try {
    if (data.bytes) {
      postMessage({ job, progress: 'Reading the file', done: 0.02 });
      file = { ...(await read(data.name, data.bytes)), name: data.name.replace(/\.\w+$/, '') };
      file.size = bounds(file.v, file.f).size;
      const unit = file.unit || guess(file.size);
      const mesh = prepare(file, unit);
      const m = inspect(mesh);
      const picture = show(mesh, m);
      postMessage({ job, opened: { size: file.size, unit, told: Boolean(file.unit), notes: file.notes, before: light(m), picture } }, [picture.v.buffer, picture.f.buffer]);
      return;
    }
    const r = await clean(file, data.options, (progress, done) => postMessage({ job, progress, done }), simplify);
    const before = prepare(file, data.options.unit);
    const reduced = r.steps.some((s) => s.title === 'Fewer triangles'); // then no triangle is an original
    const order = reduced ? {} : sort(before, r.mesh);
    const one = show(before, r.before);
    const two = show(r.mesh, r.after, order);
    postMessage({ job, cleaned: { ...r, before: light(r.before), after: light(r.after), mesh: undefined, pictures: [one, two], painted: !reduced } }, [one.v.buffer, one.f.buffer, two.v.buffer, two.f.buffer, r.bytes.buffer]);
  } catch (e) {
    if (e instanceof ReadError) postMessage({ job, error: e.message });
    else postMessage({ job, error: `Something went wrong: ${e.message}`, unexpected: e.stack });
  }
};
