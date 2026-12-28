// Are rounder patches closer to the truth? Cuts holes in scans where the surface
// is known, closes them both ways, and measures how far each patch is from what
// was there.   node tests/real/punch.mjs [holes per scan and size]
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fillHoles } from '../../engine/fill.js';
import { Edges, bounds, keepFaces, shells } from '../../engine/mesh.js';
import { read } from '../../engine/read.js';
import { compact, dropBad, faceOutward, shareCorners, untangle } from '../../engine/repair.js';
import { scatter, toTriangle } from './apart.js';
import { fileURLToPath } from 'node:url';
import { fileOf, scans } from './list.mjs';

const each = +(process.argv[2] || 4);
const sizes = [0.04, 0.1, 0.2, 0.35]; // across, as a share of the scan's length
let seed = 11;
const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
/** The squared distances from points to a small surface, tried against every triangle. */
const off = (pts, v, f) => Array.from({ length: pts.length / 3 }, (_, i) => {
  let best = Infinity;
  for (let t = 0; t < f.length; t += 3) best = Math.min(best, toTriangle(pts[3 * i], pts[3 * i + 1], pts[3 * i + 2], v, 3 * f[t], 3 * f[t + 1], 3 * f[t + 2]));
  return best;
});
const total = (x) => x.reduce((s, y) => s + y, 0);
const median = (x) => [...x].sort((a, b) => a - b)[x.length >> 1];
const all = new Map(sizes.map((s) => [s, []]));
async function punch(scan) {
  const file = await read(scan.file.name, new Uint8Array(readFileSync(fileOf(scan, scan.file))));
  let { v, f } = shareCorners(file.v, file.f);
  if (f.length / 3 > 260000) return;
  ({ v, f } = untangle(v, dropBad(f).f));
  ({ f } = faceOutward(v, f));
  ({ v, f } = compact(v, f));
  const long = Math.max(...bounds(v, f).size);
  const was = new Edges(f, v.length / 3).rims().length;
  for (const size of sizes) for (let k = 0, tries = 0; k < each && tries < 12 * each; tries++) {
    const c = 3 * f[3 * Math.floor((random() * f.length) / 3)];
    const inside = (t) => [0, 1, 2].every((j) => { const a = 3 * f[3 * t + j]; return Math.hypot(v[a] - v[c], v[a + 1] - v[c + 1], v[a + 2] - v[c + 2]) < (size * long) / 2; });
    const gone = keepFaces(f, inside);
    if (gone.length < 120 || shells(gone, v.length / 3).n !== 1) continue;
    const rest = keepFaces(f, (t) => !inside(t));
    // Only a plain disc, away from the scan's own edges, has a known answer.
    const e = new Edges(gone, v.length / 3);
    const used = new Set(gone).size;
    if (used - e.n + gone.length / 3 !== 1) continue; // one disc
    if (new Edges(rest, v.length / 3).rims().length !== was + e.rims().length) continue;
    const mine = new Set(Array.from(gone));
    const errors = [];
    let rounded = 0;
    let sharp = 0;
    let ms = 0;
    for (const [round, crisp] of [[false, false], [true, false], [true, true]]) {
      const start = performance.now();
      const r = fillHoles(v, rest, (rim, ids) => ids.every((a) => mine.has(a)), null, () => round, false, crisp);
      if (round && !crisp) rounded = r.rounded;
      if (crisp) { ms = performance.now() - start; sharp = r.sharp; }
      const patch = r.f.slice(rest.length);
      if (!patch.length) { errors.push(NaN); continue; }
      const points = 400;
      errors.push(Math.sqrt((total(off(scatter(v, gone, points), r.v, patch)) + total(off(scatter(r.v, patch, points), v, gone))) / (2 * points)) / (size * long));
    }
    if (errors.some(Number.isNaN)) continue;
    all.get(size).push({ id: scan.id, film: errors[0], round: errors[1], crisp: errors[2], rounded, sharp, ms });
    k++;
  }
}
if (process.argv[3]) { // one scan, in a process of its own
  const scan = scans.find((s) => s.id === process.argv[3]);
  seed += 7919 * scans.indexOf(scan);
  await punch(scan);
  console.log(JSON.stringify([...all]));
  process.exit();
}
const jobs = scans.filter((s) => s.file.bytes < 25e6);
const next = async () => {
  for (let s; (s = jobs.shift());) await new Promise((done) => execFile(process.execPath, [fileURLToPath(import.meta.url), String(each), s.id], { timeout: 90000, maxBuffer: 1e8 }, (e, out) => { if (e) console.log('left out', s.id, e.killed ? 'took too long' : e.message.slice(0, 300)); else for (const [size, list] of JSON.parse(out)) all.get(size).push(...list); done(); }));
};
await Promise.all(Array.from({ length: 8 }, next));
console.log('hole size | holes | rounded | typical error, film > rounded | average error, film > rounded | rounded closer in | worst ratio | slowest');
for (const [size, list] of all) {
  const pc = (x) => `${(100 * x).toFixed(2)}%`;
  const mean = (x) => x.reduce((s, y) => s + y, 0) / x.length;
  const turned = list.filter((x) => x.rounded);
  console.log(`${100 * size}% | ${list.length} | ${turned.length} | ${pc(median(list.map((x) => x.film)))} > ${pc(median(list.map((x) => x.round)))} | ${pc(mean(list.map((x) => x.film)))} > ${pc(mean(list.map((x) => x.round)))} | ${turned.filter((x) => x.round < x.film).length} of ${turned.length} | ${Math.max(...turned.map((x) => x.round / x.film)).toFixed(1)} | ${Math.max(...list.map((x) => x.ms)).toFixed(0)} ms`);
  const cut = list.filter((x) => x.sharp);
  if (cut.length) console.log(`   sharp edges carried across ${cut.length}: typical error ${pc(median(cut.map((x) => x.round)))} > ${pc(median(cut.map((x) => x.crisp)))}, average ${pc(mean(cut.map((x) => x.round)))} > ${pc(mean(cut.map((x) => x.crisp)))}, closer in ${cut.filter((x) => x.crisp < x.round).length}, worst ratio ${Math.max(...cut.map((x) => x.crisp / x.round)).toFixed(1)}${process.env.WORST ? cut.sort((a, b) => b.crisp / b.round - a.crisp / a.round).map((x) => `\n     ${x.id} ${pc(x.round)} > ${pc(x.crisp)}`).join('') : ''}`);
  if (process.env.WORST) console.log(turned.sort((a, b) => b.round / b.film - a.round / a.film).slice(0, 5).map((x) => `   ${x.id} ${pc(x.film)} > ${pc(x.round)}`).join('\n'));
}
