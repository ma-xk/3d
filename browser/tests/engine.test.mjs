// node --test engine.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clean, inspect, prepare } from '../engine/clean.js';
import { countCrossings } from '../engine/cross.js';
import { findFloor } from '../engine/cut.js';
import { writeSTL } from '../engine/write.js';
import { ReadError, read } from '../engine/read.js';
import { sample } from '../sample.js';
import { unzip, zip } from '../engine/zip.js';

const bytes = (s) => new TextEncoder().encode(s);
const open = async (name, data) => ({ ...(await read(name, typeof data === 'string' ? bytes(data) : data)), name });
const look = async (name, data) => { const file = await open(name, data); return inspect(prepare(file)); };

// A 10 x 20 x 30 box, corners numbered by bits x, y, z.
const corners = Array.from({ length: 8 }, (_, i) => [i & 1 ? 10 : 0, i & 2 ? 20 : 0, i & 4 ? 30 : 0]);
const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
const faces = quads.flatMap(([a, b, c, d]) => [[a, b, c], [a, c, d]]);
const obj = (qs = quads) => corners.map((c) => `v ${c.join(' ')}`).join('\n') + '\n' + qs.map((q) => `f ${q.map((i) => `${i + 1}/1/1`).join(' ')}`).join('\n');
const isBox = (m) => { assert.equal(m.closed, true); assert.equal(m.facing, 'outward'); assert.ok(Math.abs(m.volume - 6000) < 1e-3, `volume ${m.volume}`); assert.deepEqual(m.size.map((x) => Math.round(1e4 * x) / 1e4), [10, 20, 30]); };

function stl() {
  const out = new Uint8Array(84 + 50 * faces.length);
  out.set(bytes('solid but binary')); // some programs start binary files with the text word
  const view = new DataView(out.buffer);
  view.setUint32(80, faces.length, true);
  faces.forEach((f, t) => f.forEach((a, k) => corners[a].forEach((x, c) => view.setFloat32(84 + 50 * t + 12 + 12 * k + 4 * c, x, true))));
  return out;
}

function glb(node) {
  const bin = new Uint8Array(96 + 72);
  const view = new DataView(bin.buffer);
  // x, up, toward the viewer; in meters
  corners.forEach(([x, y, z], i) => [x, z, -y].forEach((c, k) => view.setFloat32(12 * i + 4 * k, c / 1000, true)));
  faces.flat().forEach((a, i) => view.setUint16(96 + 2 * i, a, true));
  const doc = { scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, ...node }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }], accessors: [{ bufferView: 0, componentType: 5126, count: 8, type: 'VEC3' }, { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' }], bufferViews: [{ byteLength: 96 }, { byteOffset: 96, byteLength: 72 }] };
  const json = bytes(JSON.stringify(doc).padEnd(4 * Math.ceil(JSON.stringify(doc).length / 4)));
  const out = new Uint8Array(28 + json.length + bin.length);
  const head = new DataView(out.buffer);
  [0x46546c67, 2, out.length, json.length, 0x4e4f534a].forEach((x, i) => head.setUint32(4 * i, x, true));
  out.set(json, 20);
  head.setUint32(20 + json.length, bin.length, true);
  head.setUint32(24 + json.length, 0x004e4942, true);
  out.set(bin, 28 + json.length);
  return out;
}

const mesh3 = `<mesh><vertices>${corners.map(([x, y, z]) => `<vertex x="${x}" y="${y}" z='${z}'/>`).join('')}</vertices><triangles>${faces.map((f) => `<triangle v1="${f[0]}" v2="${f[1]}" v3="${f[2]}"/>`).join('')}</triangles></mesh>`;
const core = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
const rels = '<Relationships><Relationship Id="r" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" Target="/3D/main.model"/></Relationships>';
const three = (main, more = []) => zip([['_rels/.rels', bytes(rels)], ['3D/main.model', bytes(main)], ...more]);

test('every format gives the same box', async () => {
  isBox(await look('a.stl', stl()));
  isBox(await look('a.obj', obj()));
  isBox(await look('a.obj', obj().replace(/f .*/g, (l) => l.replace(/(\d+)\/1\/1/g, (_, i) => `${i - 9}`)))); // counted from the end
  const plain = `solid x\n${faces.map((f) => `facet normal 0 0 0\nouter loop\n${f.map((a) => `vertex ${corners[a].join(' ')}`).join('\n')}\nendloop\nendfacet`).join('\r\n')}\nendsolid x`;
  isBox(await look('a.stl', plain));
  const ply = `ply\nformat ascii 1.0\ncomment made by hand\nelement vertex 8\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nelement face 6\nproperty list uchar int vertex_indices\nend_header\n${corners.map((c) => `${c.join(' ')} 9`).join('\n')}\n${quads.map((q) => `4 ${q.join(' ')}`).join('\n')}\n`;
  isBox(await look('a.ply', ply));
  isBox(await look('a.glb', glb()));
  isBox(await look('a.3mf', await three(`<model unit="millimeter" xmlns="${core}"><resources><object id="1">${mesh3}</object></resources><build><item objectid="1"/></build></model>`)));
});

test('binary PLY in both byte orders', async () => {
  for (const little of [true, false]) {
    const head = bytes(`ply\nformat binary_${little ? 'little' : 'big'}_endian 1.0\nelement vertex 8\nproperty double x\nproperty float y\nproperty short z\nelement face 6\nproperty uchar flags\nproperty list uchar uint vertex_index\nend_header\n`);
    const out = new Uint8Array(head.length + 8 * 14 + 6 * 18);
    out.set(head);
    const view = new DataView(out.buffer, head.length);
    corners.forEach(([x, y, z], i) => { view.setFloat64(14 * i, x, little); view.setFloat32(14 * i + 8, y, little); view.setInt16(14 * i + 12, z, little); });
    quads.forEach((q, i) => { view.setUint8(112 + 18 * i + 1, 4); q.forEach((a, k) => view.setUint32(112 + 18 * i + 2 + 4 * k, a, little)); });
    isBox(await look('a.ply', out));
  }
});

test('GLB node positions count', async () => {
  const m = await look('a.glb', glb({ translation: [0.1, 0, 0], scale: [2, 1, 1] }));
  assert.deepEqual(m.size.map(Math.round), [20, 20, 30]);
  assert.equal(Math.round(m.low[0]), 100);
});

test('3MF units, parts, mirrored parts and models split over files, as Bambu Studio writes them', async () => {
  const main = `<?xml version="1.0"?><!-- <vertex x="1" --><model unit="inch" xmlns="${core}" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06"><resources><object id="9" type="model"><components><component p:path="/3D/part.model" objectid="4"/><component p:path="/3D/part.model" objectid="4" transform="-1 0 0 0 1 0 0 0 1 -5 0 0"/></components></object></resources><build><item objectid="9" transform="1 0 0 0 1 0 0 0 1 0 0 7"/></build></model>`;
  const part = `<m:model unit="inch" xmlns:m="${core}"><m:resources><m:object id="4">${mesh3.replace(/<(\/?)(\w)/g, '<$1m:$2')}</m:object></m:resources><m:build/></m:model>`;
  const m = await look('a.3mf', await three(main, [['3D/part.model', bytes(part)]]));
  assert.equal(m.shells, 2);
  assert.equal(m.facing, 'outward');
  assert.deepEqual(m.size.map((x) => +(x / 25.4).toFixed(6)), [25, 20, 30]);
  assert.equal(+(m.low[2] / 25.4).toFixed(6), 7);
});

test('files that cannot work say why', async () => {
  const cases = [['a.stl', new Uint8Array(0), /empty/], ['a.fbx', 'x', /STL, OBJ/], ['a.stl', stl().subarray(0, 200), /damaged/], ['a.stl', 'hello', /damaged/], ['a.obj', 'v 0 0 0\nv 1 0 0\n', /point cloud, and its 2 dots/], ['a.obj', 'v 0 0 0\nf 1 2 3', /do not exist/], ['a.3mf', 'nope', /not a 3MF/], ['a.glb', 'nope', /damaged/], ['a.ply', 'ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nend_header\n1', /damaged/], ['a.obj', 'v nan 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3', /impossible/]];
  for (const [name, data, why] of cases) await assert.rejects(open(name, data), (e) => e instanceof ReadError && why.test(e.message), name + ' ' + why);
});

test('a missing side is left open or closed, as asked', async () => {
  const file = await open('a.obj', obj(quads.slice(1)));
  const left = await clean(file, { holes: 10 });
  assert.equal(left.ready, false);
  assert.equal(left.after.holes.length, 1);
  assert.match(left.left[0], /1 hole is still open/);
  const shut = await clean(file, { holes: Infinity });
  assert.equal(shut.ready, true);
  isBox(shut.after);
  assert.ok(Math.abs(shut.invented - 200 / 2200) < 1e-6);
});

test('units and the bed', async () => {
  const r = await clean(await open('a.obj', obj().replaceAll(' 30', ' 40').replaceAll(/ 0$/gm, ' 10')), { unit: 'cm', bed: true });
  assert.deepEqual(r.after.size.map(Math.round), [100, 200, 300]);
  assert.equal(r.after.low[2], 0);
});

test('crossings are found', () => {
  const v = Float64Array.from([0, 0, 0, 4, 0, 0, 0, 4, 0, 1, 1, -1, 1, 1, 1, 2, 1, 1, 9, 9, 9, 9, 8, 9, 8, 9, 9]);
  assert.equal(countCrossings(v, Uint32Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8])).count, 2);
});

test('zip round trip', async () => {
  const files = await unzip(await zip([['a/é.txt', bytes('hello')], ['b', new Uint8Array(1e5)]]));
  assert.equal(new TextDecoder().decode(await files.get('a/é.txt')()), 'hello');
  assert.equal((await files.get('b')()).length, 1e5);
});

// A block of small squares: solid, or with a square shaft through it from top to bottom.
function block({ n = 12, size = 24, tall = 20, shaft = false, floor = 0, bump = () => 0 }) {
  const at = new Map();
  const v = [];
  const f = [];
  const p = (x, y, z) => { const k = `${x.toFixed(6)},${y.toFixed(6)},${z.toFixed(6)}`; if (!at.has(k)) { at.set(k, v.length); v.push([x, y, z]); } return at.get(k); };
  const quad = (a, b, c, d) => f.push([p(...a), p(...b), p(...c)], [p(...a), p(...c), p(...d)]);
  const s = size / n;
  const wall = (lo, hi, out) => { // four sides of a square tube
    const m = Math.round((hi - lo) / s);
    for (let i = 0; i < m; i++) for (let j = 0; j < tall / s; j++) {
      const [a, b, z, y] = [lo + i * s, lo + (i + 1) * s, j * s, (j + 1) * s];
      for (const q of [[[a, lo, z], [b, lo, z], [b, lo, y], [a, lo, y]], [[b, hi, z], [a, hi, z], [a, hi, y], [b, hi, y]], [[lo, b, z], [lo, a, z], [lo, a, y], [lo, b, y]], [[hi, a, z], [hi, b, z], [hi, b, y], [hi, a, y]]]) quad(...(out ? q : q.reverse()));
    }
  };
  const inside = (x, y) => shaft && x > size / 3 && x < (2 * size) / 3 && y > size / 3 && y < (2 * size) / 3;
  wall(0, size, true);
  if (shaft) wall(size / 3, (2 * size) / 3, false);
  for (let i = -floor; i < n + floor; i++) for (let j = -floor; j < n + floor; j++) {
    const [x, y] = [i * s, j * s];
    const on = i >= 0 && j >= 0 && i < n && j < n;
    if (on && !inside(x + s / 2, y + s / 2)) quad([x, y, tall], [x + s, y, tall], [x + s, y + s, tall], [x, y + s, tall]);
    if (floor && !on) quad([x, y, 0], [x + s, y, 0], [x + s, y + s, 0], [x, y + s, 0]);
  }
  return `${v.map(([x, y, z]) => `v ${x} ${y} ${z + bump(x, y, z)}`).join('\n')}\n${f.map((t) => `f ${t.map((a) => a + 1).join(' ')}`).join('\n')}`;
}

test('a cut leaves a flat base, solid or hollow', async () => {
  for (const [shaft, area] of [[false, 576], [true, 512]]) {
    for (const cut of [3.3, 4]) { // through triangles, and exactly along a row of points
      const r = await clean(await open('a.obj', block({ shaft })), { cut });
      assert.equal(r.ready, true, JSON.stringify([shaft, cut, r.checks, r.left]));
      assert.ok(Math.abs(r.after.volume - area * (20 - cut)) < 1e-2, `${shaft} ${cut} ${r.after.volume}`);
      assert.ok(Math.abs(r.after.low[2] - cut) < 1e-6);
      assert.equal(r.after.crossings, 0);
      assert.equal(r.holes.length, 0);
      assert.equal(r.invented, 0);
      assert.ok(Math.abs(r.base * r.after.area - area) < 1e-2);
    }
  }
  await assert.rejects(clean(await open('a.obj', block({})), { cut: 25 }), /whole scan/);
});

test('a hole that reaches the cut gets a base and a patch', async () => {
  const lines = block({}).split('\n');
  const v = lines.filter((l) => l[0] === 'v').map((l) => l.split(' ').slice(1).map(Number));
  const gap = lines.filter((l) => l[0] === 'v' || !l.slice(2).split(' ').every((a) => { const [x, y, z] = v[a - 1]; return x === 0 && y >= 6 && y <= 14 && z <= 8; })).join('\n');
  const r = await clean(await open('a.obj', gap), { cut: 3, holes: Infinity });
  assert.equal(r.ready, true, JSON.stringify(r.checks));
  assert.ok(Math.abs(r.after.volume - 576 * 17) < 1, r.after.volume);
  assert.equal(r.holes.length, 1);
});

test('a floor is found and cut away, whichever way the scan lies', async () => {
  const bump = (x, y, z) => (z ? 0 : 0.06 * Math.sin(3 * x) * Math.cos(2 * y));
  const flat = block({ floor: 9, bump });
  const tipped = flat.replace(/^v (.*)$/gm, (_, s) => { const [x, y, z] = s.split(' ').map(Number); const [c, d] = [Math.cos(2), Math.sin(2)]; return `v ${c * x - d * z} ${y} ${d * x + c * z}`; });
  for (const data of [flat, tipped]) {
    const file = await open('a.obj', data);
    const found = findFloor(file.v, file.f);
    assert.ok(found, 'no floor found');
    const low = inspect(prepare(file, 'mm', found.up)).low[2];
    const r = await clean(file, { up: found.up, cut: found.height - low });
    assert.equal(r.ready, true, JSON.stringify([r.checks, r.left]));
    assert.equal(r.after.shells, 1);
    assert.ok(Math.abs(r.after.size[2] - 20) < 1 && Math.abs(r.after.volume / r.after.size[2] - 576) < 6, JSON.stringify(r.after.size));
  }
  for (const data of [obj(), block({})]) { const file = await open('a.obj', data); assert.equal(findFloor(file.v, file.f), null); }
  const vase = await open('v.stl', sample());
  assert.equal(findFloor(vase.v, vase.f), null);
});

test('STL says the same as the 3MF', async () => {
  const r = await clean(await open('a.obj', block({ shaft: true })), { cut: 3 });
  const m = await look('a.stl', writeSTL(r.mesh.v, r.mesh.f));
  assert.equal(m.closed, true);
  assert.equal(m.triangles, r.after.triangles);
  assert.ok(Math.abs(m.volume - r.after.volume) < 1e-3);
});
