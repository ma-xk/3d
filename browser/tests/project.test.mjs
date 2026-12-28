// Saved projects: everything comes back, and a bad file does no harm.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pack, unpack } from '../engine/project.js';
import { zip } from '../engine/zip.js';

const bytes = (s) => new TextEncoder().encode(s);
const move = { R: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0.1, 0.2, 1 / 3] };
const whole = {
  name: 'doll.ply',
  scans: [{ name: 'dir/doll.obj', bytes: bytes('v 0 0 0'), beside: [['doll.mtl', bytes('kd')], ['skin.png', bytes('png')]] }, { name: 'doll.obj', bytes: bytes('other'), beside: [] }],
  laid: { unit: 'cm', tables: 1, moves: [move, null], sure: [true, false], hand: ['', ''], typical: 0.02, off: 0.05 },
  choices: { rule: 'all', smooth: 'light', picks: [{ center: [1, 2, 3], span: 4, close: true }] },
  parts: [{ kind: 'delete', spots: Float64Array.from({ length: 18 }, (_, i) => i / 7), loose: true }],
};
const file = (about, more = []) => zip([['project.json', bytes(typeof about === 'string' ? about : JSON.stringify(about))], ...more]);

test('a project comes back just as it was', async () => {
  const p = await unpack(await pack(whole));
  assert.equal(p.name, 'doll.ply');
  assert.deepEqual(p.choices, whole.choices);
  assert.deepEqual(p.scans, whole.scans);
  assert.deepEqual(p.parts, whole.parts);
  assert.deepEqual(p.laid.moves, whole.laid.moves);
  assert.equal(p.laid.unit, 'cm');
  assert.equal(p.laid.whole, true);
});

test('one scan with nothing chosen is fine too', async () => {
  const p = await unpack(await pack({ name: 'a.stl', scans: [whole.scans[1]], choices: {} }));
  assert.equal(p.laid, null);
  assert.deepEqual(p.parts, []);
});

test('parts that were rebuilt or split come back too', async () => {
  const parts = ['smooth', 'delete', 'rebuild', 'part'].map((kind) => ({ kind, spots: Float64Array.from({ length: 9 }, (_, i) => i / 3), loose: false }));
  const choices = { scanner: 'stripes', crack: '0.5', trim: true, ripples: true, inner: false };
  const p = await unpack(await pack({ ...whole, parts, choices }));
  assert.deepEqual(p.parts, parts);
  assert.deepEqual(p.choices, choices);
});

test('files that aren’t projects are refused in plain words', async () => {
  await assert.rejects(unpack(bytes('hello there, this is not a zip file at all')), /damaged, or Scanmender didn’t make it/);
  await assert.rejects(unpack(await zip([['a.txt', bytes('x')]])), /didn’t make it/);
  await assert.rejects(unpack(await file('{"app":')), /didn’t make it/);
  await assert.rejects(unpack(await file({ app: 'Scanmender', version: 2, scans: [] })), /newer Scanmender/);
  await assert.rejects(unpack(await file({ app: 'Scanmender', version: 1, scans: [] })), /damaged or incomplete/);
  await assert.rejects(unpack(await file({ app: 'Scanmender', version: 1, scans: [{ name: 'a.stl', path: 'gone' }] })), /damaged or incomplete/);
  const good = await pack(whole);
  await assert.rejects(unpack(good.slice(0, good.length - 40)), /damaged/);
});

test('nonsense inside one is dropped or refused, not used', async () => {
  const scans = [{ name: 'a.stl', path: 's' }, { name: 'b.stl', path: 's' }];
  const s = ['s', bytes('x')];
  const odd = await unpack(await file({ app: 'Scanmender', version: 1, scans, choices: 7, laid: { unit: 'parsec', moves: [{ R: [1, 2], t: 'x' }, move], sure: 'yes', hand: ['<b>'], typical: 'NaN', off: -4 } }, [s]));
  assert.deepEqual(odd.choices, {});
  assert.deepEqual(odd.laid, { whole: true, unit: null, tables: 0, moves: [null, move], sure: [false, false], hand: ['', ''], typical: 0, off: 0 });
  await assert.rejects(unpack(await file({ app: 'Scanmender', version: 1, scans, parts: [{ kind: 'run', path: 's' }] }, [s])), /damaged or incomplete/);
  await assert.rejects(unpack(await file({ app: 'Scanmender', version: 1, scans, parts: [{ kind: 'delete', path: 'p' }] }, [s, ['p', new Uint8Array(new Float64Array(9).fill(NaN).buffer)]])), /damaged or incomplete/);
});
