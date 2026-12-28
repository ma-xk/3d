// A saved project: a ZIP with the scans just as they were opened, where each one
// goes, and every choice. It stays on the person's own device like everything else.
import { ReadError } from './read.js';
import { unzip, zip } from './zip.js';

const VERSION = 1;
const text = (x) => new TextEncoder().encode(x);

/** scans: [{ name, bytes, beside: [[name, bytes]] }], `laid` from `combine` if there
 * are several, `choices` from the page, and `parts`: [{ kind, spots, loose }]. */
export async function pack({ name, scans, laid = null, choices, parts = [] }) {
  const files = [];
  const about = {
    app: 'Scanmender', version: VERSION, name, laid, choices,
    scans: scans.map((s, i) => {
      const add = (n, bytes, k) => { const path = `scans/${i + 1}/${k}-${n.replace(/^.*[\\/]/, '')}`; files.push([path, bytes]); return { name: n, path }; };
      return { ...add(s.name, s.bytes, 0), full: s.full, beside: s.beside.map(([n, bytes], k) => add(n, bytes, k + 1)) };
    }),
    parts: parts.map(({ kind, spots, loose }, i) => {
      const path = `parts/${i + 1}`;
      files.push([path, new Uint8Array(Float64Array.from(spots).buffer)]);
      return { kind, loose: Boolean(loose), path };
    }),
  };
  return zip([['project.json', text(JSON.stringify(about))], ...files]);
}

const list = (x) => (Array.isArray(x) ? x : []);
const number = (x) => typeof x === 'number' && Number.isFinite(x);
const move = (m) => (m && list(m.R).length === 9 && list(m.t).length === 3 && [...m.R, ...m.t].every(number) ? { R: [...m.R], t: [...m.t] } : null);

/** Opens one again. Someone else may have made the file, so nothing in it is taken on trust. */
export async function unpack(bytes) {
  let about;
  const get = async (path) => { const f = files.get(path); if (!f) throw new Error('missing'); return f(); };
  let files;
  try {
    files = await unzip(bytes);
    about = JSON.parse(new TextDecoder().decode(await get('project.json')));
    if (about?.app !== 'Scanmender') throw new Error('not ours');
  } catch { throw new ReadError('This project file is damaged, or Scanmender didn’t make it.'); }
  if (!(about.version <= VERSION)) throw new ReadError('This project was saved by a newer Scanmender. Reload the page and open it again.');
  try {
    const scans = [];
    for (const s of list(about.scans).slice(0, 12)) {
      const beside = [];
      for (const b of list(s.beside)) beside.push([String(b.name), await get(b.path)]);
      const full = number(s.full?.had) && number(s.full?.by) && s.full.by >= 0 ? { had: s.full.had, by: s.full.by } : undefined;
      scans.push({ name: String(s.name), bytes: await get(s.path), beside, ...(full && { full }) });
    }
    if (!scans.length) throw new Error('empty');
    const parts = [];
    for (const p of list(about.parts)) {
      const raw = await get(p.path);
      const spots = new Float64Array(raw.slice().buffer);
      if (!['smooth', 'delete', 'rebuild', 'part'].includes(p.kind) || spots.length % 9 || !spots.every(Number.isFinite)) throw new Error('bad part');
      parts.push({ kind: p.kind, spots, loose: Boolean(p.loose) });
    }
    const l = about.laid;
    const moves = scans.map((_, i) => move(l?.moves?.[i]));
    const laid = l && scans.length > 1 && moves.some(Boolean) ? { whole: true, unit: ['mm', 'cm', 'm', 'in', 'ft', 'um'].includes(l.unit) ? l.unit : null, tables: 0, moves, sure: scans.map((_, i) => l.sure?.[i] === true), hand: scans.map((_, i) => (['fitted', 'points'].includes(l.hand?.[i]) ? l.hand[i] : '')), typical: number(l.typical) ? Math.max(0, l.typical) : 0, off: number(l.off) ? Math.max(0, l.off) : 0 } : null;
    return { name: String(about.name || scans[0].name), scans, parts, laid, choices: about.choices && typeof about.choices === 'object' ? about.choices : {} };
  } catch (e) {
    if (e instanceof ReadError) throw e;
    throw new ReadError('This project file is damaged or incomplete.');
  }
}
