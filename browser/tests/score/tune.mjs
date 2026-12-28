// Tries other values for the numbers in the engine, one at a time, and keeps the
// ones that make better repairs. Works on a copy, so nothing here changes by itself.
//   node tests/score/tune.mjs            tries every number, and prints what to change
//   node tests/score/tune.mjs mirror     only the numbers in one file
// Damage 0 is what it tunes on. Damage 1 has a veto, and damage 2 is only used at
// the end, to see whether the gain is real.
import { execFile } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// file, a piece of code with the number as @, its value now, and what else to try
const knobs = [
  ['stitch', 'const most = @ * long; // the widest gap', 0.06, [0.04, 0.09]],
  ['stitch', 'if (look < @ || back <', 0.35, [0.2, 0.5]],
  ['stitch', 'e.n[2] * g.n[2] < @)', 0.3, [0, 0.55]],
  ['stitch', 'if (r.long < @ * wide)', 2.5, [1.5, 4]],
  ['stitch', 'const near = @ * Math.max(', 0.02, [0.012, 0.03]],
  ['stitch', 'if (d < @) continue; // the back', 0.5, [0.3, 0.7]],
  ['stitch', 'if (on < @ * area[s])', 0.3, [0.15, 0.5]],
  ['mirror', 'const MISS = @;', 0.006, [0.0045, 0.008]],
  ['mirror', 'if (g.match < @ || g.match', 0.4, [0.3, 0.5]],
  ['mirror', 'g.match < @ * g.gap', 1.5, [1.1, 2]],
  ['mirror', 'g.gap < @) continue;', 0.02, [0.01, 0.04]],
  ['mirror', 'b[5] - b[2]) > @ * long)', 0.08, [0.05, 0.12]],
  ['mirror', 'into[beside.get(add[3 * t])] > @ * wide', 0.25, [0.12, 0.5]],
  ['mirror', 'Math.exp(-least / (@ * long) ** 2)', 0.12, [0.07, 0.2]],
  ['clean', 'if (rim.span > @ * Math.max(...before.size)) around', 0.12, [0.08, 0.18]],
  ['clean', 'Math.max(50, @ * (f.length / 3))', 0.02, [0.01, 0.05]],
  ['fill', '/ 3 * @, target)', 1.2, [1, 1.5]],
  ['fill', 'rise < @ * rim.span)', 0.5, [0.35, 0.7]],
  ['fill', 'smooth[i] <= @ * p.curved', 0.01, [0.003, 0.03]],
  ['fill', 'now[i] > @ && p.rim.span', 10, [4, 25]],
  ['fill', 'boxed[i] > now[i] / @ &&', 3, [2, 6]],
];

const home = fileURLToPath(new URL('../../', import.meta.url));
const copy = mkdtempSync(join(tmpdir(), 'tune-'));
for (const part of ['engine', 'vendor', 'tests/score', 'package.json', 'tests/real/apart.js', 'tests/real/list.mjs', 'tests/real/scans.json', 'tests/real/fresh.json']) cpSync(join(home, part), join(copy, part), { recursive: true });
symlinkSync(join(home, 'tests/real/files'), join(copy, 'tests/real/files'));
const chosen = knobs.map((k) => k[2]);
const lay = (values) => { for (const name of new Set(knobs.map((k) => k[0]))) { let s = readFileSync(join(home, 'engine', `${name}.js`), 'utf8'); knobs.forEach(([file, code, was], i) => { if (file !== name) return; const from = code.replace('@', was); if (s.split(from).length !== 2) throw new Error(`Not there exactly once: ${from}`); s = s.replace(from, code.replace('@', values[i])); }); writeFileSync(join(copy, 'engine', `${name}.js`), s); } };
const run = (seed) => new Promise((done, no) => execFile(process.execPath, [join(copy, 'tests/score/score.mjs'), 'damage', JSON.stringify({ seed }), '--json'], { maxBuffer: 1e8, env: { ...process.env, AT_ONCE: 10 } }, (e, said) => { try { done(JSON.parse(said)); } catch { no(e); } }));
/** One number for a repair; lower is better. Ratios count, so an easy shape weighs as much as a hard one. */
const cost = (r) => 1.5 * r.unready + Math.log(r.off + 0.02) + 0.5 * Math.log(r.far + 0.05) + 0.5 * Math.log(r.volume + 0.05);
const mean = (rows) => rows.reduce((s, r) => s + cost(r), 0) / rows.length;
const say = (rows) => ['unready', 'off', 'far', 'volume'].map((k) => `${k} ${(rows.reduce((s, r) => s + r[k], 0) / rows.length).toFixed(4)}`).join('  ');

const only = process.argv[2];
lay(chosen);
const start = await run(2);
let [here, veto] = [mean(await run(0)), mean(await run(1))];
console.log(`Starting at ${here.toFixed(4)} and ${veto.toFixed(4)}`);
for (let i = 0; i < knobs.length; i++) {
  const [file, code, was, others] = knobs[i];
  if (only && file !== only) continue;
  const tried = [];
  for (const x of others) {
    const values = chosen.with(i, x);
    lay(values);
    const a = mean(await run(0));
    let note = '';
    if (a < here - 0.002) {
      const b = mean(await run(1));
      note = b <= veto + 0.001 ? ' kept' : ' vetoed';
      if (note === ' kept') { chosen[i] = x; [here, veto] = [a, b]; }
    }
    tried.push(`${x}: ${a.toFixed(4)}${note}`);
  }
  console.log(`${file.padEnd(7)}${code.replace('@', `[${was}]`).padEnd(62)}${tried.join('   ')}`);
}
lay(chosen);
const end = await run(2);
console.log(`\nChange:\n${knobs.map((k, i) => (chosen[i] !== k[2] ? `  ${k[0]}.js  ${k[1].replace('@', `${k[2]} -> ${chosen[i]}`)}` : '')).filter(Boolean).join('\n') || '  nothing'}`);
console.log(`\nOn damage it never saw: ${mean(start).toFixed(4)} -> ${mean(end).toFixed(4)}\n  before  ${say(start)}\n  after   ${say(end)}`);
rmSync(copy, { recursive: true, force: true });
