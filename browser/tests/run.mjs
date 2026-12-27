// node run.mjs scan.stl out.3mf [holes] [target]
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { read } from '../engine/read.js';
import { clean } from '../engine/clean.js';
const [, , from, to, holes, target] = process.argv;
let t = performance.now();
const file = { ...(await read(from, new Uint8Array(readFileSync(from)))), name: basename(from) };
const read_s = performance.now() - t; t = performance.now();
let last = t; const times = [];
const r = await clean(file, { ...(holes ? { holes: +holes } : {}), target: +(target || 0) }, (m) => { const x = performance.now(); times.push(`${m} ${((x - last) / 1000).toFixed(2)}`); last = x; });
writeFileSync(to, r.bytes);
const brief = ({ rims, holes: h, ...m }) => ({ ...m, holes: h.length, spans: h.slice(0, 4).map((x) => +x.span.toFixed(1)), size: m.size.map((x) => +x.toFixed(2)) });
console.log(JSON.stringify({ ready: r.ready, read_s: +(read_s / 1000).toFixed(2), clean_s: +((performance.now() - t) / 1000).toFixed(2), before: brief(r.before), after: brief(r.after), steps: r.steps.map((s) => `${s.title}: ${s.text}`), failed: r.checks.filter((c) => !c.ok).map((c) => c.text), left: r.left, invented: r.invented, mb: +(r.bytes.length / 1e6).toFixed(2), times }, null, 1));
