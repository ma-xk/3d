// Writes one solid in millimeters, as a 3MF or an STL.
import { len, normal } from './mesh.js';
import { zip } from './zip.js';

const CORE = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
const TYPES = '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>';
const RELS = '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>';

const escape = (s) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** The shortest number that a printer program will read as the same 32-bit value. */
function short(x) {
  x = Math.fround(x);
  for (let digits = 6; digits < 9; digits++) { const s = +x.toPrecision(digits); if (Math.fround(s) === x) return s; }
  return +x.toPrecision(9);
}

export async function write(v, f, title) {
  const encoder = new TextEncoder();
  const chunks = [];
  let line = `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="${CORE}">\n<metadata name="Title">${escape(title)}</metadata>\n<metadata name="Application">Scanmender</metadata>\n<resources>\n<object id="1" type="model" name="${escape(title)}">\n<mesh>\n<vertices>\n`;
  const add = (s) => { line += s; if (line.length > 1 << 20) { chunks.push(encoder.encode(line)); line = ''; } };
  for (let i = 0; i < v.length; i += 3) add(`<vertex x="${short(v[i])}" y="${short(v[i + 1])}" z="${short(v[i + 2])}"/>\n`);
  add('</vertices>\n<triangles>\n');
  for (let i = 0; i < f.length; i += 3) add(`<triangle v1="${f[i]}" v2="${f[i + 1]}" v3="${f[i + 2]}"/>\n`);
  add('</triangles>\n</mesh>\n</object>\n</resources>\n<build>\n<item objectid="1"/>\n</build>\n</model>\n');
  chunks.push(encoder.encode(line));
  const model = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0));
  let at = 0;
  for (const c of chunks) { model.set(c, at); at += c.length; }
  return zip([['[Content_Types].xml', encoder.encode(TYPES)], ['_rels/.rels', encoder.encode(RELS)], ['3D/3dmodel.model', model]]);
}

/** A binary STL. It has no room for units, so millimeters has to be understood. */
export function writeSTL(v, f) {
  const out = new Uint8Array(84 + (50 * f.length) / 3);
  out.set(new TextEncoder().encode('Scanmender, in millimeters'));
  const view = new DataView(out.buffer);
  view.setUint32(80, f.length / 3, true);
  for (let t = 0, at = 84; t < f.length; t += 3, at += 50) {
    const n = normal(v, f[t], f[t + 1], f[t + 2]);
    const l = len(n) || 1;
    for (let k = 0; k < 3; k++) {
      view.setFloat32(at + 4 * k, n[k] / l, true);
      for (let c = 0; c < 3; c++) view.setFloat32(at + 12 + 12 * k + 4 * c, v[3 * f[t + k] + c], true);
    }
  }
  return out;
}
