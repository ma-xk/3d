// Repairs one scan in a process of its own, the way the page does, and prints
// what happened as JSON.   node tests/real/one.mjs <id> <small | all> [folder for the 3MF]
import { readFileSync, writeFileSync } from 'node:fs';
import { clean, guess } from '../../engine/clean.js';
import { bounds, measure } from '../../engine/mesh.js';
import { read } from '../../engine/read.js';
import { partTwins, shareCorners } from '../../engine/repair.js';
import { writeSTL } from '../../engine/write.js';
import { apart, scatter, sum } from './apart.js';
import { fileOf, fresh, scans } from './list.mjs';

const [id, size, folder] = process.argv.slice(2);
const scan = [...scans, ...fresh].find((s) => s.id === id);
const out = { id, size };
const say = () => console.log(JSON.stringify(out));
const short = (m) => ({ triangles: m.triangles, holes: m.holes.length, widest: m.holes[0]?.span ?? 0, openEdges: m.openEdges, crowded: m.crowdedEdges, pieces: m.shells, crossings: m.crossings, closed: m.closed, size: m.size });
try {
  const bytes = new Uint8Array(readFileSync(fileOf(scan, scan.file)));
  const start = performance.now();
  const file = { ...(await read(scan.file.name, bytes)), name: id };
  file.size = bounds(file.v, file.f).size;
  const unit = file.unit || guess(file.size);
  out.read = (performance.now() - start) / 1000;
  const again = performance.now();
  const r = await clean(file, { unit, holes: size === 'all' ? Infinity : null });
  out.repair = (performance.now() - again) / 1000;
  out.memory = process.resourceUsage().maxRSS / 1024; // MB, everything the process used
  Object.assign(out, { unit, ready: r.ready, before: short(r.before), after: short(r.after), invented: r.invented, failed: r.checks.filter((c) => !c.ok).map((c) => c.text), left: r.left, steps: r.steps.filter((s) => s.changed).map((s) => `${s.title}: ${s.text}`) });
  if (folder) writeFileSync(`${folder}/${id}-${size}.3mf`, r.bytes);

  // The STL, read back.
  const stl = await read('back.stl', writeSTL(partTwins(r.mesh.v, r.mesh.f), r.mesh.f));
  const joined = shareCorners(stl.v, stl.f);
  out.stl = stl.f.length === r.mesh.f.length && measure(joined.v, joined.f).closed === r.after.closed;

  // How far the result is from the scan, and the scan from the result, as a share of its length.
  const long = Math.max(...r.before.size);
  const share = (d) => Object.fromEntries(Object.entries(sum(d)).map(([k, x]) => [k, x / long]));
  const points = 20000;
  const there = apart(scatter(r.mesh.v, r.mesh.f, points), r.scan.v, r.scan.f);
  out.moved = share(there);
  out.lost = share(apart(scatter(r.scan.v, r.scan.f, points), r.mesh.v, r.mesh.f));
  if (scan.filled) { // someone who knows the object closed these holes by hand
    const hand = await read(scan.filled.name, new Uint8Array(readFileSync(fileOf(scan, scan.filled))));
    const scale = long / Math.max(...file.size);
    const v = hand.v.map((x) => x * scale);
    out.byHand = { ours: share(apart(scatter(r.mesh.v, r.mesh.f, points), v, hand.f)), theirs: share(apart(scatter(v, hand.f, points), r.mesh.v, r.mesh.f)), closed: measure(hand.v, hand.f).closed };
  }
} catch (e) { out.error = e.message; out.stack = e.stack?.split('\n').slice(0, 5); }
say();
