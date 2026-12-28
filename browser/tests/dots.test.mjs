// Point clouds: dots with nothing between them, joined into a surface.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clean } from '../engine/clean.js';
import { joinDots } from '../engine/dots.js';
import { finder } from '../engine/hollow.js';
import { Edges, normal } from '../engine/mesh.js';
import { read } from '../engine/read.js';
import { bell, box, dice, known } from './score/shapes.mjs';

/** Dots scattered over a shape, `noise` mm off it. */
function scatter({ v, f }, many, noise = 0, seen = () => true) {
  const random = dice(3);
  const upto = [];
  let all = 0;
  for (let t = 0; t < f.length; t += 3) upto.push((all += Math.hypot(...normal(v, f[t], f[t + 1], f[t + 2]))));
  const out = [];
  while (out.length < 3 * many) {
    const x = random() * all;
    let [lo, hi] = [0, upto.length - 1];
    while (lo < hi) { const m = (lo + hi) >> 1; if (upto[m] < x) lo = m + 1; else hi = m; }
    let [a, b] = [random(), random()];
    if (a + b > 1) [a, b] = [1 - a, 1 - b];
    const [i, j, k] = [0, 1, 2].map((q) => 3 * f[3 * lo + q]);
    const p = [0, 1, 2].map((q) => v[i + q] + a * (v[j + q] - v[i + q]) + b * (v[k + q] - v[i + q]) + noise * bell(random));
    if (seen(p)) out.push(...p);
  }
  return Float64Array.from(out);
}
const volume = ({ v, f }) => { let s = 0; for (let t = 0; t < f.length; t += 3) { const [a, b, c] = [3 * f[t], 3 * f[t + 1], 3 * f[t + 2]]; s += (v[a] * (v[b + 1] * v[c + 2] - v[b + 2] * v[c + 1]) + v[a + 1] * (v[b + 2] * v[c] - v[b] * v[c + 2]) + v[a + 2] * (v[b] * v[c + 1] - v[b + 1] * v[c])) / 6; } return s; };
const worst = (shape, m) => { const find = finder(shape.v, shape.f); const d = []; for (let i = 0; i < m.v.length; i += 3) d.push(find(m.v[i], m.v[i + 1], m.v[i + 2]).d); return d.sort((a, b) => a - b)[Math.floor(0.99 * d.length)]; };
const rims = (m) => [...new Edges(m.f, m.v.length / 3).rims()].length;
const vase = await known('vase');
const bytes = (s) => new TextEncoder().encode(s);
const ball = scatter(await known('ball'), 3000);
const lines = (row) => Array.from({ length: ball.length / 3 }, (_, i) => row([...ball.subarray(3 * i, 3 * i + 3)].map((x) => x.toFixed(4)), i)).join('\n');

test('dots all over a vase become the vase, facing out', () => {
  const m = joinDots({ v: scatter(vase, 30000) });
  assert.ok(Math.abs(volume(m) / volume(vase) - 1) < 0.01, `${volume(m)} of ${volume(vase)}`);
  assert.ok(worst(vase, m) < 0.5 * m.apart);
});

test('dots that are a bit off still make a smooth vase', () => {
  const m = joinDots({ v: scatter(vase, 100000, 0.4) });
  assert.ok(Math.abs(volume(m) / volume(vase) - 1) < 0.02);
  assert.ok(worst(vase, m) < 0.5, `${worst(vase, m)}`);
});

test('where dots are missing there’s a hole, and it can be closed', async () => {
  const cube = box([40, 40, 40], 12);
  const top = Math.max(...cube.v.filter((_, i) => i % 3 === 2));
  const mid = [0, 1].map((k) => { const x = cube.v.filter((_, i) => i % 3 === k); return (Math.min(...x) + Math.max(...x)) / 2; });
  const dots = scatter(cube, 40000, 0, (p) => p[2] < top - 0.01 || Math.hypot(p[0] - mid[0], p[1] - mid[1]) > 8);
  const text = Array.from({ length: dots.length / 3 }, (_, i) => dots.subarray(3 * i, 3 * i + 3).join(' ')).join('\n');
  const file = { ...(await read('cube.xyz', bytes(text))), name: 'cube' };
  assert.match(file.notes.join(' '), /40,000 dots/);
  assert.ok(rims(file) > 20);
  const { mesh: done } = await clean(file, { unit: 'mm', holes: Infinity });
  assert.ok(Math.abs(volume(done) / 64000 - 1) < 0.02, `${volume(done)}`);
  assert.equal(rims(done), 0);
});

test('the same dots come out of every kind of file', async () => {
  const rows = { 'a.xyz': lines((p) => p.join(' ')), 'a.csv': `x,y,z\n${lines((p) => p.join(','))}`, 'a.pts': `3000\n${lines((p) => `${p.join(' ')} -900 10 20 ${p[0] > 0 ? 30 : 90}`)}`, 'a.obj': lines((p) => `v ${p.join(' ')}`), 'a.ply': `ply\nformat ascii 1.0\nelement vertex 3000\nproperty float x\nproperty float y\nproperty float z\nend_header\n${lines((p) => p.join(' '))}\n` };
  const sizes = [];
  for (const [name, text] of Object.entries(rows)) sizes.push((await read(name, bytes(text))).f.length);
  assert.ok(sizes[0] > 3000 && sizes.every((x) => x === sizes[0]), sizes.join(' '));
});

test('a cloud keeps its colors, and which way it faces isn’t mistaken for one', async () => {
  const mid = [0, 1, 2].map((k) => ball.filter((_, i) => i % 3 === k).reduce((a, b) => a + b) / 3000);
  const way = (p) => { const d = p.map((x, k) => x - mid[k]); const l = Math.hypot(...d); return d.map((x) => (x / l).toFixed(5)).join(' '); };
  for (const row of [(p) => `${p.join(' ')} ${p[0] > mid[0] ? '200 10 10' : '10 10 200'} ${way(p)}`, (p) => `${p.join(' ')} ${way(p)} ${p[0] > mid[0] ? '200 10 10' : '10 10 200'}`]) {
    const m = await read('a.txt', bytes(lines(row)));
    assert.ok(volume(m) > 0);
    let right = 0;
    for (let h = 0; h < m.f.length; h++) if ((m.paint.rgb[3 * h] > 105) === (m.v[3 * m.f[h]] > mid[0])) right++;
    assert.ok(right > 0.95 * m.f.length, `${right / m.f.length}`);
  }
});

test('a few dots, or a file with none, say so', async () => {
  for (const [name, text, says] of [['a.xyz', '0 0 0\n1 0 0\n0 1 0', /3 dots don’t make a surface/], ['a.txt', 'hello there', /couldn’t find any points/], ['a.las', 'LASF', /LAS point clouds/]]) await assert.rejects(read(name, bytes(text)), says);
});
