// node --test color.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clean, prepare } from '../engine/clean.js';
import { colorOBJ, repaint, skin } from '../engine/paint.js';
import { read } from '../engine/read.js';

const bytes = (s) => new TextEncoder().encode(s);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]); // the engine never opens one itself
const tone = (x, y, z) => [x, y, z].map((c) => Math.round(127 + 6 * c));

/** A ball of radius 20 cut into rows and columns, with a hole near the top. */
function ball(hole = true, n = 24) {
  const v = [];
  const uv = [];
  const f = [];
  for (let i = 0; i <= n; i++) for (let j = 0; j <= 2 * n; j++) { const [a, b] = [(Math.PI * i) / n, (Math.PI * j) / n]; v.push([20 * Math.sin(a) * Math.cos(b % (2 * Math.PI)), 20 * Math.sin(a) * Math.sin(b % (2 * Math.PI)), 20 * Math.cos(a)].map((x) => +x.toFixed(5) + 0)); uv.push([j / (2 * n), i / n]); }
  for (let i = 0; i < n; i++) for (let j = 0; j < 2 * n; j++) {
    if (hole && i > 6 && i < 10 && j > 4 && j < 9) continue;
    const [a, b, c, d] = [i * (2 * n + 1) + j, (i + 1) * (2 * n + 1) + j, (i + 1) * (2 * n + 1) + j + 1, i * (2 * n + 1) + j + 1];
    if (i < n - 1) f.push([a, b, c]);
    if (i > 0) f.push([a, c, d]);
  }
  return { v, uv, f };
}
const inked = (b) => bytes([...b.v.map((p) => `v ${p.join(' ')} ${tone(...p).map((x) => x / 255).join(' ')}`), ...b.f.map((t) => `f ${t.map((a) => a + 1).join(' ')}`)].join('\n'));
const pictured = (b) => bytes([`mtllib a.mtl`, ...b.v.map((p) => `v ${p.join(' ')}`), ...b.uv.map(([x, y]) => `vt ${x} ${1 - y}`), 'usemtl skin', ...b.f.map((t) => `f ${t.map((a) => `${a + 1}/${a + 1}`).join(' ')}`)].join('\n'));
const file = async (name, data, beside) => ({ ...(await read(name, data, beside)), name });
/** How far the worst color on a mesh is from the one that belongs there. */
const worst = (v, rgb) => { let most = 0; for (let i = 0; i < v.length; i += 3) { const t = tone(v[i], v[i + 1], v[i + 2]); for (let k = 0; k < 3; k++) most = Math.max(most, Math.abs(rgb[i + k] - t[k])); } return most; };

test('reads colors from an OBJ, a PLY and a GLB', async () => {
  const o = await file('a.obj', bytes('v 0 0 0 1 0 0\nv 1 0 0 0 1 0\nv 0 1 0 0 0 1\nf 1 2 3'));
  assert.deepEqual([...o.paint.rgb], [255, 0, 0, 0, 255, 0, 0, 0, 255]);
  const head = 'ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nelement face 1\nproperty list uchar int vertex_indices\nend_header\n';
  assert.deepEqual([...(await file('a.ply', bytes(`${head}0 0 0 9 8 7\n1 0 0 6 5 4\n0 1 0 3 2 1\n3 0 1 2\n`))).paint.rgb], [9, 8, 7, 6, 5, 4, 3, 2, 1]);
  assert.equal((await file('a.ply', bytes(`${head}0 0 0 255 255 255\n1 0 0 255 255 255\n0 1 0 255 255 255\n3 0 1 2\n`))).paint, null, 'all white is no color');
  const doc = { scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }], materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }], textures: [{ source: 0 }], images: [{ bufferView: 2, mimeType: 'image/png' }], accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }, { bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' }], bufferViews: [{ byteLength: 36 }, { byteOffset: 36, byteLength: 24 }, { byteOffset: 60, byteLength: 7 }] };
  let json = JSON.stringify(doc);
  json = json.padEnd(4 * Math.ceil(json.length / 4));
  const out = new Uint8Array(28 + json.length + 68);
  const view = new DataView(out.buffer);
  [0x46546c67, 2, out.length, json.length, 0x4e4f534a].forEach((x, i) => view.setUint32(4 * i, x, true));
  out.set(bytes(json), 20);
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0.25, 0.5, 1, 0, 0, 1].forEach((x, i) => view.setFloat32(28 + json.length + 4 * i, x, true));
  out.set(PNG, 28 + json.length + 60);
  const g = (await file('a.glb', out)).paint;
  assert.deepEqual([[...g.uv], [...g.image], g.images[0].type, [...g.images[0].bytes]], [[0.25, 0.5, 1, 0, 0, 1], [0], 'image/png', [...PNG]]);
});

test('an OBJ finds its picture through its MTL, and says so when it can’t', async () => {
  const b = ball();
  const one = await file('a.obj', pictured(b), [['x/a.mtl', bytes('newmtl skin\nmap_Kd skin.png\n')], ['x/Skin.png', PNG]]);
  assert.equal(one.paint.images.length, 1);
  assert.ok(one.paint.image.every((i) => i === 0));
  const alone = await file('a.obj', pictured(b));
  assert.equal(alone.paint, null);
  assert.match(alone.notes[0], /MTL/);
});

test('colors stay where they were, and a patch takes its color from around it', async () => {
  const r = await clean(await file('ball.obj', inked(ball())), { unit: 'mm', holes: Infinity, bed: true, cut: 3 });
  assert.ok(r.ready, JSON.stringify(r.checks));
  const v = r.mesh.v.map((x, i) => (i % 3 === 2 ? x - 17 : x));
  const flat = (i) => v[3 * i + 2] > -16.9; // the cut has a new flat bottom, with colors from its rim
  let most = 0;
  for (let i = 0; i < v.length / 3; i++) if (flat(i)) most = Math.max(most, worst(v.subarray(3 * i, 3 * i + 3), r.look.rgb.subarray(3 * i, 3 * i + 3)));
  assert.ok(most < 14, `${most} of 255`);
  const back = await read('b.3mf', r.bytes);
  assert.equal(back.paint.rgb.length, 3 * back.f.length);
});

test('a picture stays on the scan’s own triangles', async () => {
  const f = await file('ball.obj', pictured(ball()), [['a.mtl', bytes('newmtl skin\nmap_Kd skin.png')], ['skin.png', PNG]]);
  const [w, h] = [512, 256];
  const data = new Uint8ClampedArray(4 * w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [a, b] = [(Math.PI * (y + 0.5)) / h, (2 * Math.PI * (x + 0.5)) / w]; data.set([...tone(20 * Math.sin(a) * Math.cos(b), 20 * Math.sin(a) * Math.sin(b), 20 * Math.cos(a)), 255], 4 * (y * w + x)); }
  f.paint.images[0].pixels = { w, h, data };
  const r = await clean(f, { unit: 'mm', holes: Infinity });
  assert.ok(r.ready, JSON.stringify(r.checks));
  const kept = r.look.textured.filter((p) => p === 0).length;
  assert.equal(kept, f.f.length / 3);
  assert.ok(worst(r.mesh.v, r.look.rgb) < 14, `${worst(r.mesh.v, r.look.rgb)} of 255`);
  const back = await read('b.3mf', r.bytes);
  assert.deepEqual([...back.paint.images[0].bytes], [...PNG]);
  const s = skin(r.mesh.v, r.mesh.f, r.look);
  assert.equal(s.parts.reduce((n, p) => n + p.n, 0), r.mesh.f.length);
});

test('a rebuilt model gets its colors from the scan next to it', async () => {
  const f = await file('ball.obj', inked(ball()));
  const r = await clean(f, { unit: 'mm', holes: Infinity, rebuild: true });
  assert.ok(r.rebuilt && r.ready);
  assert.ok(worst(r.mesh.v, r.look.rgb) < 16, `${worst(r.mesh.v, r.look.rgb)} of 255`);
});

test('a color OBJ reads back the same', async () => {
  const f = await file('ball.obj', inked(ball(false)));
  const m = prepare(f);
  const look = repaint(m, f.paint, m);
  const back = await read('c.obj', colorOBJ(m.v, m.f, look.rgb));
  assert.ok(back.f.every((a, i) => a === m.f[i]));
  assert.ok(back.paint.rgb.every((x, i) => x === look.rgb[3 * m.f[(i / 3) | 0] + (i % 3)]));
});

test('leaving colors out gives a plain file', async () => {
  const f = await file('ball.obj', inked(ball()));
  const r = await clean(f, { unit: 'mm', holes: Infinity, color: false });
  assert.equal((await read('b.3mf', r.bytes)).paint, null);
});
