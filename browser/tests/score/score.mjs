// One graded score for everything the engine does. Pass or fail can't tell a good
// repair from a slightly better one, so every number here is a distance or a share,
// and lower is better.
//   node tests/score/score.mjs                 every part, compared with best.json
//   node tests/score/score.mjs damage          just one part
//   node tests/score/score.mjs damage --keep   and make this the one to beat
//   node tests/score/score.mjs damage '{"only":["tears"]}'   one kind of damage, other damage ("seed":1), or any option of clean()
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { kinds } from './damage.mjs';
import { names, thin } from './shapes.mjs';
import { ways } from './together.mjs';

const some = names.filter((n) => n !== 'ball' && n !== 'box');
const parts = { color: names, damage: names, walls: names, thicker: [...names, ...thin], together: some, byhand: some }; // those two fit in many ways
const split = { damage: kinds, together: ways, byhand: ways }; // big ones, done a piece at a time
const load = { color: () => import('./color.mjs').then((m) => m.color), damage: () => import('./damage.mjs').then((m) => m.damage), walls: () => import('./walls.mjs').then((m) => m.walls), thicker: () => import('./walls.mjs').then((m) => m.thicker), together: () => import('./together.mjs').then((m) => m.together), byhand: () => import('./byhand.mjs').then((m) => m.byhand) };
const args = process.argv.slice(2);
if (args[0] === '--one') { // one shape in a process of its own
  const { only, seed, ...options } = JSON.parse(args[3] || '{}');
  console.log(JSON.stringify(await (await load[args[1]]())(args[2], options, only, seed)));
  process.exit();
}
const wanted = args.filter((a) => parts[a]);
const options = args.find((a) => a.startsWith('{')) || '{}';
const jobs = (wanted.length ? wanted : Object.keys(parts)).flatMap((p) => parts[p].flatMap((n) => (split[p] && !JSON.parse(options).only ? split[p].map((k) => [p, n, JSON.stringify({ ...JSON.parse(options), only: [k] })]) : [[p, n, options]])));
const rows = [];
const run = async () => { for (let j; (j = jobs.shift());) await new Promise((done) => execFile(process.execPath, [fileURLToPath(import.meta.url), '--one', ...j], { maxBuffer: 1e8 }, (e, said, cried) => { try { rows.push(...JSON.parse(said)); } catch { rows.push({ part: j[0], name: j[1], broke: cried.slice(-400) || String(e) }); } done(); })); };
await Promise.all(Array.from({ length: +process.env.AT_ONCE || 6 }, run));
rows.sort((a, b) => (a.part + a.name).localeCompare(b.part + b.name));

if (args.includes('--json')) { console.log(JSON.stringify(rows)); process.exit(); }
const file = new URL('best.json', import.meta.url);
const best = existsSync(file) ? JSON.parse(readFileSync(file)) : {};
const key = (r) => `${r.part}/${r.name}`;
const show = (x) => (x === undefined ? '' : x >= 100 ? x.toFixed(0) : x >= 1 ? x.toFixed(2) : x.toFixed(3));
const skip = new Set(['part', 'name', 'why', 'broke', 'seconds']);
for (const part of new Set(rows.map((r) => r.part))) {
  const mine = rows.filter((r) => r.part === part);
  const keys = [...new Set(mine.flatMap((r) => Object.keys(r)))].filter((k) => !skip.has(k));
  if (!args.includes('--short')) for (const r of mine) { const b = best[key(r)]; console.log(r.name.padEnd(20), r.broke ? `BROKE ${r.broke}` : keys.map((k) => { const w = b?.[k]; const d = w !== undefined && Math.abs(r[k] - w) > 0.02 * Math.max(w, 0.02) ? (r[k] < w ? '+' : '-') : ' '; return `${k} ${show(r[k])}${d}`.padEnd(16); }).join(''), r.seconds ? `${r.seconds.toFixed(1)} s` : '', r.why || ''); }
  // How much better or worse than the best so far: the usual ratio, not the usual
  // difference, so a small shape counts as much as a big one.
  console.log(`\n${part}:`, keys.map((k) => { const now = mine.filter((r) => r[k] !== undefined); const mean = now.reduce((s, r) => s + r[k], 0) / now.length; const pairs = now.filter((r) => best[key(r)]?.[k] !== undefined).map((r) => Math.log((r[k] + 0.01) / (best[key(r)][k] + 0.01))); const ratio = pairs.length ? Math.exp(pairs.reduce((s, x) => s + x, 0) / pairs.length) : null; return `${k} ${show(mean)}${ratio ? ` (x${ratio.toFixed(3)})` : ''}`; }).join(' | '), `| broke ${mine.filter((r) => r.broke).length} | ${mine.reduce((s, r) => s + (r.seconds || 0), 0).toFixed(0)} s of repairs\n`);
}
if (args.includes('--keep')) { for (const r of rows) if (!r.broke) best[key(r)] = Object.fromEntries(Object.entries(r).filter(([k]) => !skip.has(k)).map(([k, x]) => [k, +x.toFixed(5)])); writeFileSync(file, `${JSON.stringify(best, null, 1)}\n`); }
process.exitCode = rows.some((r) => r.broke) ? 1 : 0;
