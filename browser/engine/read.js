// Reads STL, OBJ, PLY, 3MF and GLB. Shape only: colors and textures are ignored.
import { unzip } from './zip.js';

export const UNITS = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8, um: 0.001 };
export const UNIT_NAMES = { mm: 'millimeters', cm: 'centimeters', m: 'meters', in: 'inches', ft: 'feet', um: 'micrometers' };
const UNITS_3MF = { millimeter: 'mm', centimeter: 'cm', meter: 'm', inch: 'in', foot: 'ft', micron: 'um' };

export class ReadError extends Error {}
const text = (bytes) => new TextDecoder().decode(bytes);

/** Returns { v, f, unit, soup, notes }. unit is null when the file has none. */
export async function read(name, bytes) {
  const kind = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  const reader = { stl, obj, ply, '3mf': threeMF, glb }[kind];
  if (!reader) throw new ReadError('Use an STL, OBJ, PLY, 3MF or GLB file.');
  if (!bytes.length) throw new ReadError('The file is empty.');
  let out;
  try {
    out = await reader(bytes);
  } catch (e) {
    if (e instanceof ReadError) throw e;
    throw new ReadError(`This ${kind.toUpperCase()} file is damaged or incomplete.`);
  }
  const mesh = { unit: null, soup: false, notes: [], ...out, kind };
  if (!mesh.f.length) throw new ReadError('The file has no triangles. If it is a point cloud, turn it into a mesh in your scanning app first.');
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
    mesh.f = mesh.f.filter((_, h) => { const t = (h / 3) | 0; return t < from || good[t - from]; });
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

function obj(bytes) {
  const v = new Numbers();
  const f = new Numbers();
  forLines(bytes, (line) => {
    if (line.startsWith('v ') || line.startsWith('v\t')) { const p = line.trim().split(/\s+/); v.push(+p[1], +p[2], +p[3]); } else if (line.startsWith('f ') || line.startsWith('f\t')) {
      const ids = line.trim().split(/\s+/).slice(1).map((x) => { const i = parseInt(x, 10); return i > 0 ? i - 1 : v.n / 3 + i; });
      if (ids.some((i) => !(i >= 0))) throw new ReadError('The file has triangles that point at corners that do not exist.');
      for (let k = 2; k < ids.length; k++) f.push(ids[0], ids[k - 1], ids[k]);
    }
  });
  return { v: v.done(), f: Uint32Array.from(f.done()) };
}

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
  const f = new Numbers();
  for (const part of parts) {
    if (part.name === 'vertex') v = new Float64Array(3 * part.n);
    for (let i = 0; i < part.n; i++) {
      for (const p of part.props) {
        if (!p.count) {
          const x = take(p.type);
          const k = part.name === 'vertex' ? 'xyz'.indexOf(p.name) : -1;
          if (k !== -1) v[3 * i + k] = x;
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
  return { v, f: Uint32Array.from(f.done()) };
}

/** glTF is in meters with y up, as its standard says. Printing has z up. */
function glb(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) throw new ReadError('This GLB file is damaged or incomplete.');
  const size = view.getUint32(12, true);
  const doc = JSON.parse(text(bytes.subarray(20, 20 + size)));
  if ((doc.extensionsRequired || []).some((x) => /draco|meshopt/i.test(x))) throw new ReadError('This GLB file is compressed. Export it without compression, or as OBJ or STL.');
  const base = 20 + size + 8;
  const parts = { SCALAR: 1, VEC3: 3 };
  const types = { 5121: ['getUint8', 1], 5123: ['getUint16', 2], 5125: ['getUint32', 4], 5126: ['getFloat32', 4] };
  const list = (i) => {
    const a = doc.accessors[i];
    const b = doc.bufferViews[a.bufferView];
    const [get, width] = types[a.componentType];
    const n = parts[a.type];
    const step = b.byteStride || n * width;
    const from = base + (b.byteOffset || 0) + (a.byteOffset || 0);
    const out = new Float64Array(a.count * n);
    for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) out[k * n + c] = view[get](from + k * step + c * width, true);
    return out;
  };
  const v = new Numbers();
  const f = new Numbers();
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
    }
    for (const c of node.children || []) visit(c, m);
  };
  const same = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (const i of doc.scenes[doc.scene || 0].nodes) visit(i, same);
  return { v: v.done(), f: Uint32Array.from(f.done()), unit: 'm', soup: true };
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
  const load = async (path) => {
    path = path.replace(/^\//, '');
    if (!models.has(path)) {
      if (!files.has(path)) throw new ReadError('The 3MF file is missing part of its model.');
      models.set(path, scan(await files.get(path)()));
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
      objects++;
    }
    for (const part of o.parts) await visit(part.path || path, part.id, join(part.m, m), depth + 1);
  };
  for (const item of main.build) await visit(item.path || root.Target, item.id, item.m, 0);
  return { v: v.done(), f: Uint32Array.from(f.done()), unit: UNITS_3MF[main.unit], notes: objects > 1 ? [`Joined the ${objects} objects in this 3MF into one.`] : [] };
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
  const model = { unit: 'millimeter', objects: new Map(), build: [] };
  let o = null;
  let core = null;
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
        model.unit = attributes(more).unit || 'millimeter';
      }
      if (prefix !== core) continue;
      if (close) { if (name === 'object' && o) { o.v = o.v.done(); o.f = o.f.done(); model.objects.set(o.id, o); o = null; } continue; }
      if (name === 'vertex' && o) o.v.push(number(more, 'x'), number(more, 'y'), number(more, 'z'));
      else if (name === 'triangle' && o) o.f.push(number(more, 'v1'), number(more, 'v2'), number(more, 'v3'));
      else if (name === 'object') { const a = attributes(more); o = { id: a.id, type: a.type || 'model', v: new Numbers(), f: new Numbers(), parts: [] }; } else if (name === 'component' && o) { const a = attributes(more); o.parts.push({ id: a.objectid, path: a.path, m: matrix(a.transform) }); } else if (name === 'item') { const a = attributes(more); model.build.push({ id: a.objectid, path: a.path, m: matrix(a.transform) }); }
    }
    rest = rest.slice(upto);
  }
  return model;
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
