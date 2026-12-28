// Runs every scan twice: as the page starts out, and with every hole closed.
//   node tests/real/bench.mjs [tune|held|all|fresh] [out.json] [folder for the 3MFs]
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fresh, scans } from './list.mjs';

const [set = 'all', to = 'results.json', folder = ''] = process.argv.slice(2);
if (folder) mkdirSync(folder, { recursive: true });
const LIMIT = 150; // seconds for one repair and its measuring
const jobs = (set === 'fresh' ? fresh : scans).filter((s) => set === 'all' || s.set === set).flatMap((s) => ['small', 'all'].map((size) => [s, size])).sort((a, b) => b[0].file.bytes - a[0].file.bytes);
const results = [];
const run = (s, size) => new Promise((done) => {
  const child = spawn(process.execPath, [fileURLToPath(new URL('one.mjs', import.meta.url)), s.id, size, ...(folder ? [folder] : [])]);
  let said = '';
  let cried = '';
  const late = setTimeout(() => { child.kill('SIGKILL'); }, 1000 * LIMIT);
  child.stdout.on('data', (x) => { said += x; });
  child.stderr.on('data', (x) => { cried += x; });
  child.on('close', (code, signal) => {
    clearTimeout(late);
    let r;
    try { r = JSON.parse(said); } catch { r = { id: s.id, size, error: signal === 'SIGKILL' ? `Gave up after ${LIMIT} seconds.` : `The process died: ${cried.slice(-300)}` }; }
    results.push(r);
    const b = r.before;
    console.log(r.error ? 'ERROR' : r.ready ? 'ready' : 'open ', s.id, size.padStart(5), s.title.slice(0, 34).padEnd(34), r.error ? r.error.slice(0, 120) : `${b.triangles} tri, holes ${b.holes}>${r.after.holes}, pieces ${b.pieces}>${r.after.pieces}, cross ${b.crossings}>${r.after.crossings}, ${r.repair.toFixed(1)} s, ${Math.round(r.memory)} MB, made ${(100 * r.invented).toFixed(1)}%, moved ${(100 * r.moved.most).toFixed(2)}%, lost ${(100 * r.lost.most).toFixed(2)}%${r.stl ? '' : ', STL BAD'}${r.failed.length ? ` | ${r.failed.join('; ')}` : ''}`);
    done();
  });
});
const worker = async () => { for (let j; (j = jobs.shift());) await run(...j); };
await Promise.all(Array.from({ length: 5 }, worker));
results.sort((a, b) => a.id - b.id || a.size.localeCompare(b.size));
writeFileSync(to, JSON.stringify(results, null, 1));
for (const size of ['small', 'all']) { const r = results.filter((x) => x.size === size); console.log(size, 'ready', r.filter((x) => x.ready).length, 'of', r.length, 'errors', r.filter((x) => x.error).length); }
