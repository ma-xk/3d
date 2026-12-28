// Reads STL, OBJ, PLY, 3MF and GLB. The shape comes back as points and triangles.
// A PLY or OBJ with only points in it, or a text file of them, is a point cloud, and
// its dots are joined into triangles here.
// Color, if there is any, comes back as `paint`, corner by corner:
//   rgb     three numbers from 0 to 255 for each corner, or null
//   uv      where each corner is on its picture, from the top left, or null
//   image   which picture each triangle uses, or -1
//   images  [{ bytes, type }], still packed as PNG or JPEG
import { joinDots } from './dots.js';
import { unzip } from './zip.js';

export const UNITS = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8, um: 0.001 };
export const UNIT_NAMES = { mm: 'millimeters', cm: 'centimeters', m: 'meters', in: 'inches', ft: 'feet', um: 'micrometers' };
const UNITS_3MF = { millimeter: 'mm', centimeter: 'cm', meter: 'm', inch: 'in', foot: 'ft', micron: 'um' };

export class ReadError extends Error {}
export const TOO_BIG = 'This file needs more memory than this browser can give it. Reduce the number of triangles in your scanning program, or save it as a binary STL, which we can read a piece at a time.';
const text = (bytes) => new TextDecoder().decode(bytes);

/** Returns { v, f, unit, soup, notes, paint }. unit is null when the file has none.
 * `beside` holds files that came with it, as [name, bytes], for an OBJ's pictures.
 * `tell` hears how far along the joining of dots is, from 0 to 1. */
export async function read(name, bytes, beside = [], tell = () => {}) {
  const kind = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  const reader = { stl, obj, ply, '3mf': threeMF, glb, xyz: list, pts: list, asc: list, csv: list, txt: list }[kind];
  if (!reader) throw new ReadError(/^(las|laz|e57|pcd|ptx)$/.test(kind) ? `We can’t open ${kind.toUpperCase()} point clouds. Save it as PLY or XYZ instead.` : 'Use an STL, OBJ, PLY, 3MF, GLB or XYZ file.');
  if (!bytes.length) throw new ReadError('The file is empty.');
  let out;
  try {
    out = await reader(bytes, beside, kind);
  } catch (e) {
    if (e instanceof ReadError) throw e;
    if (e instanceof RangeError && bytes.length > 2e8) throw new ReadError(TOO_BIG);
    throw new ReadError(`This ${kind.toUpperCase()} file is damaged or incomplete.`);
  }
  const { dots, ...rest } = out;
  const mesh = { unit: null, soup: false, notes: [], paint: null, ...rest, kind };
  if (dots) {
    const many = (dots.v.length / 3).toLocaleString('en-US');
    if (!dots.v.length) throw new ReadError('The file has no triangles or points in it.');
    const joined = joinDots(dots, { tell });
    if (!joined) throw new ReadError(`This file is a point cloud, and its ${many} ${dots.v.length === 3 ? 'dot doesn’t' : 'dots don’t'} make a surface.`);
    mesh.v = joined.v;
    mesh.f = joined.f;
    mesh.paint = joined.rgb && { rgb: joined.rgb, uv: null, image: null, images: [] };
    mesh.notes = [`This is a point cloud: ${many} dots with no surface between them. We joined them into one. Where dots are missing, it has holes to close.${joined.strays > 9 ? ` We left out ${joined.strays.toLocaleString('en-US')} stray dots that weren’t on any surface.` : ''}`];
  }
  if (!mesh.f.length) throw new ReadError('The file has no triangles in it.');
  const nv = mesh.v.length / 3;
  let bad = 0;
  const good = [];
  for (let t = 0; t < mesh.f.length; t += 3) {
    let fine = true;
    for (let k = 0; k < 3; k++) {
      const a = mesh.f[t + k];
      if (a >= nv) throw new ReadError('The file has triangles that point at corners that do not exist.');
      if (!Number.isFinite(mesh.v[3 * a] + mesh.v[3 * a + 1] + mesh.v[3 * a + 2])) fine = false;
    }
    if (!fine) bad++;
    if (bad) good.push(fine);
  }
  if (bad) {
    const from = mesh.f.length / 3 - good.length;
    const keep = (t) => t < from || good[t - from];
    mesh.f = mesh.f.filter((_, h) => keep((h / 3) | 0));
    if (mesh.paint) {
      const { rgb, uv, image } = mesh.paint;
      mesh.paint = { ...mesh.paint, rgb: rgb && rgb.filter((_, i) => keep((i / 9) | 0)), uv: uv && uv.filter((_, i) => keep((i / 6) | 0)), image: image && image.filter((_, t) => keep(t)) };
    }
    mesh.notes.push(`Skipped ${bad.toLocaleString('en-US')} triangles with impossible coordinates.`);
    if (!mesh.f.length) throw new ReadError('Every triangle in the file has impossible coordinates.');
  }
  return mesh;
}

function stl(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = bytes.length >= 84 ? view.getUint32(80, true) : 0;
  const plain = /^\s*solid/.test(text(bytes.subarray(0, 80))) && /facet|endsolid/.test(text(bytes.subarray(0, 2000)));
  if (n && bytes.length >= 84 + 50 * n && !(plain && bytes.length !== 84 + 50 * n)) {
    const v = new Float64Array(9 * n);
    for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) v[9 * t + k] = view.getFloat32(84 + 50 * t + 12 + 4 * k, true);
    return { v, f: Uint32Array.from({ length: 3 * n }, (_, i) => i), soup: true };
  }
  if (!plain) throw new ReadError('This STL file is damaged or incomplete.');
  const v = new Numbers();
  forLines(bytes, (line) => { if (/^\s*vertex\s/i.test(line)) { const p = line.trim().split(/\s+/); v.push(+p[1], +p[2], +p[3]); } });
  if (v.n % 9) throw new ReadError('This STL file is damaged or incomplete.');
  return { v: v.done(), f: Uint32Array.from({ length: v.n / 3 }, (_, i) => i), soup: true };
}

function obj(bytes, beside) {
  const v = new Numbers();
  const f = new Numbers();
  const ink = new Numbers(); // colors written after the points, as many scanners do
  const vt = new Numbers();
  const ft = new Numbers();
  const vn = new Numbers();
  const image = new Numbers();
  const pictures = [];
  let library = '';
  let use = -1;
  const named = new Map();
  const material = (name) => { if (!named.has(name)) named.set(name, named.size); return named.get(name); };
  forLines(bytes, (line) => {
    if (line.startsWith('v ') || line.startsWith('v\t')) {
      const p = line.trim().split(/\s+/);
      v.push(+p[1], +p[2], +p[3]);
      if (p.length >= 7) { while (ink.n < v.n - 3) ink.push(NaN); ink.push(+p[4], +p[5], +p[6]); }
    } else if (line.startsWith('vn ')) { const p = line.trim().split(/\s+/); vn.push(+p[1], +p[2], +p[3]); } else if (line.startsWith('vt ')) { const p = line.trim().split(/\s+/); vt.push(+p[1], 1 - p[2]); } else if (line.startsWith('usemtl')) use = material(line.slice(6).trim()); else if (line.startsWith('mtllib')) library = line.slice(6).trim(); else if (line.startsWith('f ') || line.startsWith('f\t')) {
      const corners = line.trim().split(/\s+/).slice(1);
      const ids = corners.map((x) => { const i = parseInt(x, 10); return i > 0 ? i - 1 : v.n / 3 + i; });
      if (ids.some((i) => !(i >= 0))) throw new ReadError('The file has triangles that point at corners that do not exist.');
      const at = beside.length ? corners.map((x) => { const i = parseInt(x.split('/')[1], 10); return i > 0 ? i - 1 : i < 0 ? vt.n / 2 + i : -1; }) : null;
      for (let k = 2; k < ids.length; k++) { f.push(ids[0], ids[k - 1], ids[k]); if (at) { ft.push(at[0], at[k - 1], at[k]); image.push(use); } }
    }
  });
  if (!f.n) { while (ink.n && ink.n < v.n) ink.push(NaN); return { v: v.done(), f: [], dots: cloud(v.done(), vn.n === v.n ? vn.done() : null, ink.n ? ink.done() : null) }; }
  const faces = Uint32Array.from(f.done());
  const plain = (name) => name.replace(/^.*[\\/]/, '').toLowerCase();
  const pick = (name) => beside.find(([n]) => plain(n) === plain(name));
  const notes = [];
  let paint = null;
  if (ink.n) {
    const top = ink.done().reduce((m, x) => (x > m ? x : m), 0);
    paint = { rgb: onCorners(faces, ink.done(), top > 1 ? 1 : 255), uv: null, image: null, images: [] };
  } else if (vt.n && beside.length) {
    const page = pick(library) || beside.find(([n]) => /\.mtl$/i.test(n));
    const to = new Map(); // which picture each material uses
    if (page) {
      let name = -1;
      forLines(page[1], (line) => {
        const [word, ...rest] = line.trim().split(/\s+/);
        if (word === 'newmtl') name = named.get(rest.join(' ')) ?? -1;
        else if (/^map_kd$/i.test(word)) { const file = pick(rest.join(' ')) || pick(rest[rest.length - 1]); if (file) to.set(name, file); }
      });
    } else { const only = beside.filter(([n]) => /\.(png|jpe?g)$/i.test(n)); if (only.length === 1) for (const i of [-1, ...named.values()]) to.set(i, only[0]); }
    const used = [...new Set(to.values())];
    for (const [, data] of used) pictures.push({ bytes: data, type: pictureType(data) });
    if (used.length) {
      const [t, w] = [ft.done(), vt.done()];
      const uv = new Float32Array(2 * t.length);
      const which = Int32Array.from(image.done(), (m) => used.indexOf(to.get(m)));
      t.forEach((a, h) => { if (a >= 0 && 2 * a + 1 < w.length) { uv[2 * h] = w[2 * a]; uv[2 * h + 1] = w[2 * a + 1]; } else which[(h / 3) | 0] = -1; });
      paint = { rgb: null, uv, image: which, images: pictures };
    }
  }
  if (!paint && vt.n && library) notes.push('This OBJ keeps its colors in other files. To keep them, open the OBJ together with its MTL file and pictures, or the ZIP they came in.');
  return { v: v.done(), f: faces, paint, notes };
}

/** A cloud's dots, which way each faces and its color, from 0 to 255, if they have any
 * worth keeping. */
function cloud(v, n, ink, by = 0) {
  if (!ink) return { v, n, rgb: null };
  const top = ink.reduce((m, x) => (x > m ? x : m), 0);
  const scale = by || (top > 1 ? 1 : 255);
  const dull = ink.every((x, i) => x === ink[i % 3]);
  return { v, n, rgb: dull ? null : ink.map((x) => (Number.isFinite(x) ? x * scale : 190)) };
}

/** A text file with a dot on each line: where it is, then its color, which way it
 * faces or how bright it was, in any order and told apart by what the numbers are. */
function list(bytes, beside, kind) {
  const all = new Numbers();
  let wide = 0;
  forLines(bytes, (line) => {
    const p = line.trim().split(/[\s,;]+/).map((x) => (x ? +x : NaN));
    if (p[p.length - 1] !== p[p.length - 1]) p.pop(); // the line ended with a comma
    if (p.length < 3 || p.some((x) => !Number.isFinite(x))) return; // a heading, or how many there are
    wide ||= Math.min(p.length, 16);
    if (p.length < wide) return;
    all.push(...p.slice(0, wide));
  });
  if (!all.n) throw new ReadError('We couldn’t find any points in this file. Each line should start with three numbers.');
  const count = all.n / wide;
  const take = (c) => { const out = new Float64Array(3 * count); for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) out[3 * i + k] = all.a[wide * i + c + k]; return out; };
  let [n, ink] = [null, null];
  for (let c = kind === 'pts' ? 4 : 3; c + 3 <= wide;) {
    const x = take(c);
    let [unit, tone] = [0, 0];
    for (let i = 0; i < x.length; i += 3) { if (Math.abs(Math.hypot(x[i], x[i + 1], x[i + 2]) - 1) < 0.02) unit++; if (Math.min(x[i], x[i + 1], x[i + 2]) >= 0 && Math.max(x[i], x[i + 1], x[i + 2]) <= 255) tone++; }
    if (!n && unit > 0.95 * count) { n = x; c += 3; } else if (!ink && tone === count) { ink = x; c += 3; } else c++;
  }
  return { v: take(0), f: [], dots: cloud(take(0), n, ink) };
}

/** Colors by point, laid out by corner. */
function onCorners(f, ink, by = 1) {
  const rgb = new Uint8ClampedArray(3 * f.length);
  for (let h = 0; h < f.length; h++) for (let k = 0; k < 3; k++) { const x = ink[3 * f[h] + k]; rgb[3 * h + k] = Number.isFinite(x) ? Math.round(x * by) : 190; }
  return rgb;
}

const pictureType = (b) => (b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b[0] === 0x52 && b[8] === 0x57 ? 'image/webp' : '');

function ply(bytes) {
  const end = text(bytes.subarray(0, 65536)).match(/^ply[^]*?end_header\r?\n/);
  if (!end) throw new ReadError('This PLY file is damaged or incomplete.');
  const lines = end[0].split(/\r?\n/).map((x) => x.trim().split(/\s+/));
  const format = lines.find((x) => x[0] === 'format')[1];
  const parts = [];
  for (const x of lines) {
    if (x[0] === 'element') parts.push({ name: x[1], n: +x[2], props: [] });
    if (x[0] === 'property') parts[parts.length - 1].props.push(x[1] === 'list' ? { name: x[4], count: x[2], type: x[3] } : { name: x[2], type: x[1] });
  }
  const kinds = { char: 'Int8', uchar: 'Uint8', short: 'Int16', ushort: 'Uint16', int: 'Int32', uint: 'Uint32', float: 'Float32', double: 'Float64' };
  for (const [name, bits] of [['int8', 'Int8'], ['uint8', 'Uint8'], ['int16', 'Int16'], ['uint16', 'Uint16'], ['int32', 'Int32'], ['uint32', 'Uint32'], ['float32', 'Float32'], ['float64', 'Float64']]) kinds[name] = bits;
  const start = new TextEncoder().encode(end[0]).length;
  let take;
  if (format === 'ascii') {
    let at = start;
    take = () => {
      while (bytes[at] <= 32) at++;
      const from = at;
      while (at < bytes.length && bytes[at] > 32) at++;
      if (from === at) throw new ReadError('This PLY file is damaged or incomplete.');
      return +String.fromCharCode(...bytes.subarray(from, at));
    };
  } else {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const little = format === 'binary_little_endian';
    const readers = Object.fromEntries(Object.entries(kinds).map(([k, bits]) => [k, [(at) => view[`get${bits}`](at, little), parseInt(bits.replace(/\D+/, ''), 10) / 8]]));
    let at = start;
    take = (type) => { const [get, size] = readers[type]; const x = get(at); at += size; return x; };
  }
  let v = new Float64Array(0);
  let ink = null;
  let ways = null;
  let by = 1;
  const f = new Numbers();
  const tone = (name) => ['red', 'green', 'blue'].indexOf(name.replace(/^diffuse_/, ''));
  for (const part of parts) {
    if (part.name === 'vertex') {
      v = new Float64Array(3 * part.n);
      if (part.props.some((p) => p.name === 'nx')) ways = new Float64Array(3 * part.n);
      const red = part.props.find((p) => tone(p.name) === 0);
      if (red) { ink = new Float64Array(3 * part.n); by = { Float32: 255, Float64: 255, Uint16: 1 / 257 }[kinds[red.type]] || 1; }
    }
    for (let i = 0; i < part.n; i++) {
      for (const p of part.props) {
        if (!p.count) {
          const x = take(p.type);
          const k = part.name === 'vertex' ? 'xyz'.indexOf(p.name) : -1;
          if (k !== -1) v[3 * i + k] = x;
          else if (ink && part.name === 'vertex' && tone(p.name) !== -1) ink[3 * i + tone(p.name)] = x;
          else if (ways && part.name === 'vertex' && 'nx ny nz'.includes(p.name)) ways[3 * i + 'xyz'.indexOf(p.name[1])] = x;
          continue;
        }
        const n = take(p.count);
        const wanted = part.name === 'face' && /^vertex_ind/.test(p.name);
        let a = 0;
        let b = 0;
        for (let k = 0; k < n; k++) { const x = take(p.type); if (wanted) { if (k > 1) f.push(a, b, x); if (!k) a = x; b = x; } }
      }
    }
  }
  if (!f.n) return { v, f: [], dots: cloud(v, ways, ink, by) };
  const faces = Uint32Array.from(f.done());
  // Some programs write a color on every point and leave it all white or all black.
  const plain = ink && ink.every((x, i) => x === ink[i % 3]) && ink[0] === ink[1] && ink[1] === ink[2] && (ink[0] === 0 || ink[0] * by === 255);
  return { v, f: faces, paint: ink && !plain ? { rgb: onCorners(faces, ink, by), uv: null, image: null, images: [] } : null };
}

/** glTF is in meters with y up, as its standard says. Printing has z up. */
function glb(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) throw new ReadError('This GLB file is damaged or incomplete.');
  const size = view.getUint32(12, true);
  const doc = JSON.parse(text(bytes.subarray(20, 20 + size)));
  if ((doc.extensionsRequired || []).some((x) => /draco|meshopt/i.test(x))) throw new ReadError('This GLB file is compressed. Export it without compression, or as OBJ or STL.');
  const base = 20 + size + 8;
  const parts = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
  const types = { 5121: ['getUint8', 1], 5123: ['getUint16', 2], 5125: ['getUint32', 4], 5126: ['getFloat32', 4] };
  const list = (i) => {
    const a = doc.accessors[i];
    const b = doc.bufferViews[a.bufferView];
    const [get, width] = types[a.componentType];
    const n = parts[a.type];
    const step = b.byteStride || n * width;
    const from = base + (b.byteOffset || 0) + (a.byteOffset || 0);
    const out = new Float64Array(a.count * n);
    const most = a.normalized ? { 5121: 255, 5123: 65535 }[a.componentType] || 1 : 1;
    for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) out[k * n + c] = view[get](from + k * step + c * width, true) / most;
    return out;
  };
  const v = new Numbers();
  const f = new Numbers();
  const images = [];
  const known = new Map();
  let odd = false; // a picture of a kind we can't open
  const picture = (index) => {
    const tex = doc.textures?.[index];
    const source = tex && (tex.source ?? tex.extensions?.EXT_texture_webp?.source);
    if (source === undefined) { odd ||= Boolean(tex); return -1; }
    if (!known.has(source)) {
      const b = doc.bufferViews[doc.images[source].bufferView];
      const data = b && bytes.slice(base + (b.byteOffset || 0), base + (b.byteOffset || 0) + b.byteLength);
      const type = data ? pictureType(data) : '';
      odd ||= !type;
      known.set(source, type ? images.push({ bytes: data, type }) - 1 : -1);
    }
    return known.get(source);
  };
  const [rgb, uv, image] = [new Numbers(), new Numbers(), new Numbers()];
  let [inked, dressed] = [false, false];
  const screen = (x) => 255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.max(0, Math.min(1, x)) ** (1 / 2.4) - 0.055); // glTF keeps these in linear light
  const visit = (i, up) => {
    const node = doc.nodes[i];
    const m = times(up, node.matrix || compose(node));
    for (const p of node.mesh === undefined ? [] : doc.meshes[node.mesh].primitives) {
      if ((p.mode ?? 4) !== 4) continue;
      const xyz = list(p.attributes.POSITION);
      const start = v.n / 3;
      for (let k = 0; k < xyz.length; k += 3) {
        const [x, y, z] = [0, 1, 2].map((r) => m[r] * xyz[k] + m[r + 4] * xyz[k + 1] + m[r + 8] * xyz[k + 2] + m[r + 12]);
        v.push(x, -z, y);
      }
      const ids = p.indices === undefined ? Array.from({ length: xyz.length / 3 }, (_, k) => k) : list(p.indices);
      for (let k = 0; k + 2 < ids.length; k += 3) f.push(start + ids[k], start + ids[k + 1], start + ids[k + 2]);
      const m2 = doc.materials?.[p.material] || {};
      const old = m2.extensions?.KHR_materials_pbrSpecularGlossiness;
      const skin = m2.pbrMetallicRoughness?.baseColorTexture || old?.diffuseTexture;
      const tint = (m2.pbrMetallicRoughness?.baseColorFactor || old?.diffuseFactor || [1, 1, 1]).slice(0, 3);
      const move = { offset: [0, 0], scale: [1, 1], rotation: 0, ...skin?.extensions?.KHR_texture_transform };
      const st = skin && p.attributes[`TEXCOORD_${move.texCoord ?? skin.texCoord ?? 0}`];
      const which = st === undefined ? -1 : picture(skin.index);
      const at = which >= 0 ? list(st) : null;
      const ink = p.attributes.COLOR_0 === undefined ? null : list(p.attributes.COLOR_0);
      const wide = ink && parts[doc.accessors[p.attributes.COLOR_0].type];
      inked ||= Boolean(ink) || tint.some((x) => x !== 1);
      dressed ||= which >= 0;
      const [cos, sin] = [Math.cos(move.rotation), Math.sin(move.rotation)];
      for (let k = 0; k + 2 < ids.length; k += 3) {
        image.push(which);
        for (let j = 0; j < 3; j++) {
          const a = ids[k + j];
          for (let c = 0; c < 3; c++) rgb.push(screen(tint[c] * (ink ? ink[wide * a + c] : 1)));
          if (at) { const [x, y] = [at[2 * a] * move.scale[0], at[2 * a + 1] * move.scale[1]]; uv.push(cos * x + sin * y + move.offset[0], cos * y - sin * x + move.offset[1]); } else uv.push(0, 0);
        }
      }
    }
    for (const c of node.children || []) visit(c, m);
  };
  const same = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (const i of doc.scenes[doc.scene || 0].nodes) visit(i, same);
  const tones = rgb.done();
  const dull = tones.every((x, i) => x === tones[i % 3]); // one color all over isn't a scan's
  const paint = dressed || (inked && !dull) ? { rgb: inked ? Uint8ClampedArray.from(tones, Math.round) : null, uv: dressed ? Float32Array.from(uv.done()) : null, image: dressed ? Int32Array.from(image.done()) : null, images } : null;
  return { v: v.done(), f: Uint32Array.from(f.done()), unit: 'm', soup: true, paint, notes: odd && !dressed ? ['The scan’s picture is of a kind we can’t open, so its colors are left out.'] : [] };
}

function times(a, b) {
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[4 * c + r] += a[4 * k + r] * b[4 * c + k];
  return out;
}

function compose({ translation: t = [0, 0, 0], rotation: q = [0, 0, 0, 1], scale: s = [1, 1, 1] }) {
  const [x, y, z, w] = q;
  return [
    (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
    2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
    2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
    t[0], t[1], t[2], 1];
}

/** 3MF is a zip of XML. Models may be split over several files inside it. */
export async function threeMF(bytes) {
  const files = await unzip(bytes).catch(() => { throw new ReadError('This is not a 3MF file.'); });
  const rels = files.get('_rels/.rels');
  if (!rels) throw new ReadError('This is not a 3MF file.');
  const root = [...text(await rels()).matchAll(/<(?:\w+:)?Relationship\b[^>]*>/g)].map((m) => attributes(m[0]))
    .find((a) => /3dmodel$/.test(a.Type || ''));
  if (!root) throw new ReadError('The 3MF file has no model in it.');
  const models = new Map();
  const images = [];
  const [rgb, uv, image] = [new Numbers(), new Numbers(), new Numbers()];
  let [inked, dressed] = [false, false];
  const load = async (path) => {
    path = path.replace(/^\//, '');
    if (!models.has(path)) {
      if (!files.has(path)) throw new ReadError('The 3MF file is missing part of its model.');
      const model = scan(await files.get(path)());
      for (const p of model.pictures.values()) {
        const file = files.get((p.path || '').replace(/^\//, ''));
        const data = file && await file();
        if (data && pictureType(data)) p.at = images.push({ bytes: data, type: pictureType(data) }) - 1;
      }
      models.set(path, model);
    }
    return models.get(path);
  };
  const main = await load(root.Target);
  if (!UNITS_3MF[main.unit]) throw new ReadError(`The 3MF file uses a unit we don't know: ${main.unit}.`);
  const v = new Numbers();
  const f = new Numbers();
  let objects = 0;
  const visit = async (path, id, m, depth) => {
    const model = await load(path);
    const o = model.objects.get(id);
    if (!o || depth > 32) throw new ReadError('The 3MF file points at a part that does not exist.');
    if (!['model', 'solidsupport'].includes(o.type)) return;
    if (o.f.length) {
      const start = v.n / 3;
      for (let k = 0; k < o.v.length; k += 3) for (let c = 0; c < 3; c++) v.push(o.v[k] * m[c] + o.v[k + 1] * m[3 + c] + o.v[k + 2] * m[6 + c] + m[9 + c]);
      const mirrored = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]) < 0;
      for (let k = 0; k < o.f.length; k += 3) f.push(start + o.f[k], start + o.f[k + (mirrored ? 2 : 1)], start + o.f[k + (mirrored ? 1 : 2)]);
      const [ink, spare] = [o.ink?.done(), model.inks.get(o.pid)];
      for (let k = 0; k < o.f.length; k += 3) {
        const t = (4 * k) / 3;
        const group = ink && ink[t] >= 0 ? model.inks.get(String(ink[t])) : null;
        const list = group || spare;
        const pic = list?.texid !== undefined ? model.pictures.get(list.texid)?.at ?? -1 : -1;
        image.push(pic);
        for (const j of mirrored ? [0, 2, 1] : [0, 1, 2]) {
          const i = group ? (Number.isNaN(ink[t + 1 + j]) ? ink[t + 1] : ink[t + 1 + j]) : o.pindex;
          if (pic >= 0) { uv.push(list.at.a[2 * i], 1 - list.at.a[2 * i + 1]); rgb.push(255, 255, 255); dressed = true; } else {
            uv.push(0, 0);
            const c = list && !list.texid ? 3 * i : -1;
            if (c >= 0 && c < list.at.n) { rgb.push(list.at.a[c], list.at.a[c + 1], list.at.a[c + 2]); inked = true; } else rgb.push(190, 190, 190);
          }
        }
      }
      objects++;
    }
    for (const part of o.parts) await visit(part.path || path, part.id, join(part.m, m), depth + 1);
  };
  for (const item of main.build) await visit(item.path || root.Target, item.id, item.m, 0);
  const paint = inked || dressed ? { rgb: Uint8ClampedArray.from(rgb.done()), uv: dressed ? Float32Array.from(uv.done()) : null, image: dressed ? Int32Array.from(image.done()) : null, images } : null;
  return { v: v.done(), f: Uint32Array.from(f.done()), paint, unit: UNITS_3MF[main.unit], notes: objects > 1 ? [`Joined the ${objects} objects in this 3MF into one.`] : [] };
}

const attributes = (tag) => Object.fromEntries([...tag.matchAll(/([\w:]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => [m[1].replace(/^.*:/, ''), m[2] ?? m[3]]));

function matrix(t) {
  if (!t) return [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  const m = t.trim().split(/\s+/).map(Number);
  if (m.length !== 12 || m.some((x) => !Number.isFinite(x))) throw new ReadError('The 3MF file has a broken position in it.');
  return m;
}

function join(a, b) {
  const out = [];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) out.push(a[3 * r] * b[c] + a[3 * r + 1] * b[3 + c] + a[3 * r + 2] * b[6 + c] + (r === 3 ? b[9 + c] : 0));
  return out;
}

/** Walks the XML tag by tag. A model can hold millions, so nothing is kept but numbers. */
function scan(bytes) {
  const model = { unit: 'millimeter', objects: new Map(), build: [], inks: new Map(), pictures: new Map() };
  let o = null;
  let core = null;
  let extra = null; // what this file calls the materials extension
  let ink = null;
  const step = 4 << 20;
  const decoder = new TextDecoder();
  let rest = '';
  for (let from = 0; from < bytes.length; from += step) {
    const last = from + step >= bytes.length;
    rest += decoder.decode(bytes.subarray(from, from + step), { stream: !last });
    if (from === 0) rest = rest.replace(/<!--[^]*?-->/g, '');
    const upto = last ? rest.length : rest.lastIndexOf('<');
    const tags = /<(\/?)(?:([\w.-]+):)?([\w.-]+)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
    const here = rest.slice(0, upto);
    for (let m; (m = tags.exec(here));) {
      const [, close, prefix = '', name, more] = m;
      if (name === 'model' && !close) {
        const ns = [...more.matchAll(/xmlns(?::([\w.-]+))?\s*=\s*["']([^"']+)["']/g)].find((x) => x[2].endsWith('/core/2015/02'));
        core = ns ? ns[1] || '' : '';
        extra = [...more.matchAll(/xmlns:([\w.-]+)\s*=\s*["']([^"']+)["']/g)].find((x) => x[2].endsWith('/material/2015/02'))?.[1] ?? null;
        model.unit = attributes(more).unit || 'millimeter';
      }
      if (prefix === extra && !close) {
        if (name === 'color' && ink) ink.at.push(...tones(attributes(more).color));
        else if (name === 'tex2coord' && ink) ink.at.push(number(more, 'u'), number(more, 'v'));
        else if (name === 'colorgroup' || name === 'texture2dgroup') { const a = attributes(more); ink = { at: new Numbers(), texid: a.texid }; model.inks.set(a.id, ink); } else if (name === 'texture2d') { const a = attributes(more); model.pictures.set(a.id, { path: a.path }); }
      }
      if (prefix !== core) continue;
      if (name === 'basematerials' && !close) { ink = { at: new Numbers() }; model.inks.set(attributes(more).id, ink); } else if (name === 'base' && ink) ink.at.push(...tones(attributes(more).displaycolor));
      if (close) { if (name === 'object' && o) { o.v = o.v.done(); o.f = o.f.done(); model.objects.set(o.id, o); o = null; } continue; }
      if (name === 'vertex' && o) o.v.push(number(more, 'x'), number(more, 'y'), number(more, 'z'));
      else if (name === 'triangle' && o) {
        o.f.push(number(more, 'v1'), number(more, 'v2'), number(more, 'v3'));
        const own = more.includes('p1=');
        if (own && !o.ink) { o.ink = new Numbers(); for (let i = o.f.n / 3 - 1; i > 0; i--) o.ink.push(-1, 0, 0, 0); }
        if (o.ink) { const pid = number(more, 'pid'); if (own) o.ink.push(Number.isNaN(pid) ? +o.pid : pid, number(more, 'p1'), number(more, 'p2'), number(more, 'p3')); else o.ink.push(-1, 0, 0, 0); }
      }
      else if (name === 'object') { const a = attributes(more); o = { id: a.id, type: a.type || 'model', pid: a.pid, pindex: +(a.pindex || 0), v: new Numbers(), f: new Numbers(), parts: [] }; } else if (name === 'component' && o) { const a = attributes(more); o.parts.push({ id: a.objectid, path: a.path, m: matrix(a.transform) }); } else if (name === 'item') { const a = attributes(more); model.build.push({ id: a.objectid, path: a.path, m: matrix(a.transform) }); }
    }
    rest = rest.slice(upto);
  }
  return model;
}

/** '#RRGGBB', maybe with how see-through it is after that. */
function tones(s = '') {
  const x = parseInt(s.slice(1, 7), 16);
  return Number.isNaN(x) ? [190, 190, 190] : [x >> 16, (x >> 8) & 255, x & 255];
}

function number(more, name) {
  for (let at = more.indexOf(`${name}=`); at !== -1; at = more.indexOf(`${name}=`, at + 1)) {
    if (more.charCodeAt(at - 1) > 32) continue;
    const from = at + name.length + 2;
    return +more.slice(from, more.indexOf(more[from - 1], from));
  }
  return NaN;
}

function forLines(bytes, each) {
  const decoder = new TextDecoder();
  let rest = '';
  for (let from = 0; from < bytes.length; from += 4 << 20) {
    const last = from + (4 << 20) >= bytes.length;
    const lines = (rest + decoder.decode(bytes.subarray(from, from + (4 << 20)), { stream: !last })).split(/\r\n|\n|\r/);
    rest = last ? '' : lines.pop();
    lines.forEach(each);
  }
}

/** A list of numbers that grows without filling memory with boxes. */
class Numbers {
  constructor() { this.a = new Float64Array(1024); this.n = 0; }
  push(...xs) {
    if (this.n + xs.length > this.a.length) { const b = new Float64Array(2 * this.a.length + xs.length); b.set(this.a); this.a = b; }
    for (const x of xs) this.a[this.n++] = x;
  }
  done() { return this.a.slice(0, this.n); }
}
