// node batch.mjs folder: cleans every scan in a folder, closing every hole, and writes results.json next to them.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { read } from '../engine/read.js';
import { clean, prepare, inspect } from '../engine/clean.js';
const dir = process.argv[2];
const out = {};
for (const name of readdirSync(dir).filter((x) => /\.(stl|obj|ply|3mf|glb)$/.test(x) && !x.startsWith('out-')).sort()) {
  const t = performance.now();
  try {
    const file = { ...(await read(name, new Uint8Array(readFileSync(`${dir}/${name}`)))), name };
    const r = await clean(file, { holes: Infinity });
    writeFileSync(`${dir}/out-${name}.3mf`, r.bytes);
    const flat = ({ rims, holes, ...m }) => ({ ...m, holes: holes.length, spans: holes.map((h) => h.span) });
    out[name] = { ready: r.ready, before: flat(r.before), after: flat(r.after), left: r.left, failed: r.checks.filter((c) => !c.ok).map((c) => c.text), steps: r.steps.filter((s) => s.changed).map((s) => s.text), ms: Math.round(performance.now() - t) };
  } catch (e) { out[name] = { error: e.stack.split('\n').slice(0, 3).join(' ') }; }
}
writeFileSync(`${dir}/results.json`, JSON.stringify(out, null, 1));
