// Writes one solid in millimeters, as a 3MF or an STL.
import { firstCopies, len, mix, normal } from './mesh.js';
import { zip } from './zip.js';

const CORE = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
const TYPES = '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>';
const RELS = '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>';

// Names from the 3MF materials extension. A program that doesn't know it still reads the shape.
const MATERIAL = 'http://schemas.microsoft.com/3dmanufacturing/material/2015/02';
const PICTURE = 'http://schemas.microsoft.com/3dmanufacturing/2013/01/3dtexture';
const ENDS = { 'image/png': 'png', 'image/jpeg': 'jpeg' };

const escape = (s) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** The shortest number that a printer program will read as the same 32-bit value. */
function short(x) {
  x = Math.fround(x);
  for (let digits = 6; digits < 9; digits++) { const s = +x.toPrecision(digits); if (Math.fround(s) === x) return s; }
  return +x.toPrecision(9);
}

/** `look` is what repaint() gave back, if the scan had colors. */
export async function write(v, f, title, look = null) {
  const encoder = new TextEncoder();
  const chunks = [];
  let line = `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="${CORE}"${look ? ` xmlns:m="${MATERIAL}"` : ''}>\n<metadata name="Title">${escape(title)}</metadata>\n<metadata name="Application">Scanmender</metadata>\n<resources>\n`;
  const add = (s) => { line += s; if (line.length > 1 << 20) { chunks.push(encoder.encode(line)); line = ''; } };
  const pictures = [];
  let ink = null; // for each corner, which color or place on a picture
  let on = null; // and for each triangle, which list that's in
  if (look) {
    const { rgb, from, paint, textured } = look;
    const first = firstCopies(rgb.length / 3, (i) => mix(rgb[3 * i], rgb[3 * i + 1], rgb[3 * i + 2]), (i, j) => rgb[3 * i] === rgb[3 * j] && rgb[3 * i + 1] === rgb[3 * j + 1] && rgb[3 * i + 2] === rgb[3 * j + 2]);
    const name = new Uint32Array(first.length);
    let n = 0;
    add('<m:colorgroup id="2">\n');
    for (let i = 0; i < first.length; i++) {
      if (first[i] !== i) { name[i] = name[first[i]]; continue; }
      name[i] = n++;
      add(`<m:color color="#${[0, 1, 2].map((k) => rgb[3 * i + k].toString(16).padStart(2, '0')).join('').toUpperCase()}FF"/>\n`);
    }
    add('</m:colorgroup>\n');
    ink = Uint32Array.from(f, (a) => name[a]);
    on = new Uint32Array(f.length / 3).fill(2);
    if (textured) {
      const { uv } = paint;
      const same = firstCopies(from.length, (h) => (from[h] < 0 ? 0 : mix(uv[2 * from[h]] * 1e6, uv[2 * from[h] + 1] * 1e6, textured[(h / 3) | 0])), (i, j) => (from[i] < 0 || from[j] < 0 ? from[i] < 0 && from[j] < 0 : textured[(i / 3) | 0] === textured[(j / 3) | 0] && uv[2 * from[i]] === uv[2 * from[j]] && uv[2 * from[i] + 1] === uv[2 * from[j] + 1]));
      paint.images.forEach(({ bytes, type }, p) => {
        const [picture, places] = [3 + 2 * p, 4 + 2 * p];
        let m = 0;
        for (let h = 0; h < f.length; h++) {
          if (textured[(h / 3) | 0] !== p) continue;
          if (!m) {
            const path = `/3D/Textures/${p + 1}.${ENDS[type]}`;
            pictures.push([path, bytes]);
            add(`<m:texture2d id="${picture}" path="${path}" contenttype="${type}" tilestyleu="wrap" tilestylev="wrap"/>\n<m:texture2dgroup id="${places}" texid="${picture}">\n`);
          }
          on[(h / 3) | 0] = places;
          if (same[h] === h) { ink[h] = m++; add(`<m:tex2coord u="${short(uv[2 * from[h]])}" v="${short(1 - uv[2 * from[h] + 1])}"/>\n`); } else ink[h] = ink[same[h]];
        }
        if (m) add('</m:texture2dgroup>\n');
      });
    }
  }
  add(`<object id="1" type="model" name="${escape(title)}"${look ? ' pid="2" pindex="0"' : ''}>\n<mesh>\n<vertices>\n`);
  for (let i = 0; i < v.length; i += 3) add(`<vertex x="${short(v[i])}" y="${short(v[i + 1])}" z="${short(v[i + 2])}"/>\n`);
  add('</vertices>\n<triangles>\n');
  for (let i = 0; i < f.length; i += 3) add(`<triangle v1="${f[i]}" v2="${f[i + 1]}" v3="${f[i + 2]}"${on ? ` pid="${on[i / 3]}" p1="${ink[i]}" p2="${ink[i + 1]}" p3="${ink[i + 2]}"` : ''}/>\n`);
  add('</triangles>\n</mesh>\n</object>\n</resources>\n<build>\n<item objectid="1"/>\n</build>\n</model>\n');
  chunks.push(encoder.encode(line));
  const model = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0));
  let at = 0;
  for (const c of chunks) { model.set(c, at); at += c.length; }
  const kinds = [...new Set(pictures.map(([path]) => path.split('.').pop()))].map((end) => `<Default Extension="${end}" ContentType="image/${end}"/>`).join('');
  const files = [['[Content_Types].xml', encoder.encode(TYPES.replace('</Types>', `${kinds}</Types>`))], ['_rels/.rels', encoder.encode(RELS)], ['3D/3dmodel.model', model]];
  if (pictures.length) files.push(['3D/_rels/3dmodel.model.rels', encoder.encode(`<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${pictures.map(([path], i) => `<Relationship Target="${path}" Id="rel${i}" Type="${PICTURE}"/>`).join('')}</Relationships>`)], ...pictures.map(([path, bytes]) => [path.slice(1), bytes]));
  return zip(files);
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
