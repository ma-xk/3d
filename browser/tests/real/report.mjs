// Turns results into RESULTS.md, and fails if anything got worse.
//   node tests/real/report.mjs results.json          writes RESULTS.md and baseline.json
//   node tests/real/report.mjs results.json --check  compares with baseline.json instead
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { scans } from './list.mjs';

const results = JSON.parse(readFileSync(process.argv[2] || 'results.json'));
const here = (name) => new URL(name, import.meta.url);
const of = (s, size) => results.find((r) => r.id === s.id && r.size === size) || { error: 'Not run.' };
const pct = (x) => (x === undefined ? '' : x < 1e-6 ? '0' : `${(100 * x).toFixed(2)}%`);
const n = (x) => x.toLocaleString('en-US');
const key = (r) => `${r.id} ${r.size}`;
const grade = (r) => (r.error ? 0 : r.ready ? 2 : 1);

if (process.argv[3] === '--check') {
  const was = JSON.parse(readFileSync(here('baseline.json')));
  const worse = [];
  for (const r of results) {
    const b = was[key(r)];
    if (!b) continue;
    if (grade(r) < b.grade) worse.push(`${key(r)}: ${r.error || r.failed.join('; ')}`);
    else if (!r.error && (r.after.crossings ?? 1e9) > (b.crossings ?? 1e9) + 20) worse.push(`${key(r)}: ${b.crossings} triangles cutting through others is now ${r.after.crossings}`);
    else if (!r.error && r.lost.most > b.lost + 0.002) worse.push(`${key(r)}: lost more of the scan, ${pct(b.lost)} is now ${pct(r.lost.most)}`);
    else if (!r.error && b.stl && !r.stl) worse.push(`${key(r)}: the STL no longer comes back right`);
  }
  console.log(worse.length ? `WORSE\n${worse.join('\n')}` : `Nothing got worse in ${results.length} repairs.`);
  process.exit(worse.length ? 1 : 0);
}

const median = (xs) => [...xs].sort((a, b) => a - b)[xs.length >> 1];
const sum = (set, size) => { const r = scans.filter((s) => !set || s.set === set).map((s) => of(s, size)); return `${r.filter((x) => x.ready).length} of ${r.length}`; };
const ok = results.filter((r) => !r.error);
const broken = scans.filter((s) => { const b = of(s, 'all').before; return b && (!b.closed || b.crossings > 0 || b.pieces > 1); });
const open = scans.filter((s) => { const b = of(s, 'all').before; return b && !b.closed; });
const row = (s) => {
  const [a, r] = [of(s, 'small'), of(s, 'all')];
  if (r.error) return `| [${s.title.trim()}](${s.page}) | | | ${a.error ? 'failed' : a.ready ? 'ready' : 'not ready'} | **failed**: ${r.error} | | | | | |`;
  const { before: b, after: z } = r;
  return `| [${s.title.trim()}](${s.page}) | ${n(b.triangles)} | ${n(b.holes)} / ${n(b.pieces)} / ${b.crossings === null ? '?' : n(b.crossings)} | ${a.error ? 'failed' : a.ready ? 'ready' : 'not ready'} | ${r.ready ? 'ready' : '**not ready**'} | ${z.crossings === null ? '?' : n(z.crossings)} | ${pct(r.invented)} | ${pct(r.lost.most)} / ${pct(r.lost.worst)} | ${r.repair.toFixed(1)} s | ${n(Math.round(r.memory))} MB |`;
};
const head = '| Scan | Triangles | Holes / pieces / cut-throughs before | Small holes only | Every hole closed | Cut-throughs after | Surface made up | Scan moved or lost: 99% / worst | Repair | Memory |\n|---|--:|--:|---|---|--:|--:|--:|--:|--:|';
const why = existsSync(here('failures.md')) ? readFileSync(here('failures.md'), 'utf8').trim() : '';
const biggest = ok.reduce((a, b) => (b.before.triangles > a.before.triangles ? b : a));
writeFileSync(here('RESULTS.md'), `# How Scanmender does on real scans

${scans.length} scans made by other people with phones, cameras, laser and structured light scanners, each under an open license. ${broken.length} of them have something wrong: ${open.length} aren't closed, and the rest have loose pieces or triangles that cut through others. The others arrived clean, and are here to show that a good scan isn't harmed.

Half were used while fixing the engine. The other half were kept aside until the fixes were done, so their first score is the fairer one.

| Ready to slice | Used while fixing | Kept aside | All |
|---|---|---|---|
| Every hole closed | ${sum('tune', 'all')} | ${sum('held', 'all')} | ${sum(null, 'all')} |
| Small holes only, as the page starts out | ${sum('tune', 'small')} | ${sum('held', 'small')} | ${sum(null, 'small')} |

"Ready" means the saved file was read back and is closed, untangled, facing out, the right size, and not cut through by new surface. It doesn't mean printed: none of these has been.

- **Export:** ${ok.filter((r) => r.stl).length} of ${ok.length} finished repairs gave an STL that reads back the same. Every 3MF is read back and compared before it's offered.
- **Time:** half took under ${median(ok.map((r) => r.repair)).toFixed(1)} seconds. The biggest, ${n(biggest.before.triangles)} triangles, took ${biggest.repair.toFixed(0)}. Measured on a desktop Mac, five at a time.
- **Memory:** half used under ${n(Math.round(median(ok.map((r) => r.memory))))} MB, and the most was ${n(Math.round(Math.max(...ok.map((r) => r.memory))))} MB. That's Node's whole process; a browser differs.
- **Distance:** 20,000 points spread over the scan, each measured to the nearest point of the result, as a share of the scan's longest side.

${why}

## Used while fixing

${head}
${scans.filter((s) => s.set === 'tune').map(row).join('\n')}

## Kept aside

${head}
${scans.filter((s) => s.set === 'held').map(row).join('\n')}

## Where the scans come from

They aren't in this repository. \`node tests/real/fetch.mjs\` downloads them and checks each file.

${scans.map((s) => `- [${s.title.trim()}](${s.page}) by ${s.by}, ${s.license.toUpperCase()}`).join('\n')}
`);
writeFileSync(here('baseline.json'), `${JSON.stringify(Object.fromEntries(results.map((r) => [key(r), { grade: grade(r), crossings: r.after?.crossings, lost: r.lost?.most, stl: r.stl }])), null, 1)}\n`);
console.log('every hole:', sum(null, 'all'), '| kept aside', sum('held', 'all'), '| not closed to start', open.length, '| anything wrong', broken.length);
