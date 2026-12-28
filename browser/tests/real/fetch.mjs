// Downloads the scans in scans.json and fresh.json into files/ and checks each one.
//   node tests/real/fetch.mjs
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileOf, fresh, scans } from './list.mjs';

mkdirSync(new URL('files/', import.meta.url), { recursive: true });
const wanted = [...scans, ...fresh].flatMap((s) => [s.file, s.filled].filter(Boolean).map((f) => [fileOf(s, f), f]));
const right = (bytes, f) => createHash('md5').update(bytes).digest('hex') === f.md5;
let failed = 0;
const next = async () => {
  for (let job; (job = wanted.shift());) {
    const [path, f] = job;
    if (existsSync(path) && right(readFileSync(path), f)) continue;
    let ok = false;
    for (let k = 0; k < 4 && !ok; k++) {
      if (k) await new Promise((r) => setTimeout(r, 5000 * k));
      const bytes = await fetch(f.url, { headers: { 'User-Agent': 'mesh-test-suite/1.0' } }).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
      if (bytes && right(new Uint8Array(bytes), f)) { writeFileSync(path, new Uint8Array(bytes)); ok = true; }
    }
    console.log(ok ? 'got' : 'FAILED', f.name);
    if (!ok) failed++;
  }
};
await Promise.all([next(), next(), next()]);
console.log(failed ? `${failed} files are missing` : 'All files are here.');
process.exitCode = failed ? 1 : 0;
