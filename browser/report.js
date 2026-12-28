// A PDF report, written by hand so that it works offline and nothing is sent anywhere.
import * as type from './type.js';

const W = 612;
const H = 792;
const EDGE = 46;
const INK = [0.125, 0.114, 0.102];
const QUIET = [0.384, 0.357, 0.329];
const LINE = [0.84, 0.804, 0.753];
const GREEN = [0.078, 0.443, 0.235];
const RED = [0.769, 0.071, 0.227];
const BLUE = [0.196, 0.408, 0.961];
const num = (x) => +x.toFixed(2);

async function squeeze(bytes) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
}

/** Text in letters this font has; anything else becomes a question mark. */
const known = (s, font) => [...String(s)].map((c) => (font.glyphs[c] ? c : c === '\u00a0' ? ' ' : '?'));
const width = (s, size, font) => (known(s, font).reduce((w, c) => w + font.glyphs[c][1], 0) * size) / 1000;

class Pages {
  constructor() { this.pages = []; this.images = []; this.links = []; }
  page() { this.ops = []; this.pages.push(this.ops); this.links.push([]); this.y = H - EDGE; }
  color(c, how) { this.ops.push(`${c.map(num).join(' ')} ${how}`); }
  box(x, y, w, h, c) { this.color(c, 'rg'); this.ops.push(`${num(x)} ${num(y)} ${num(w)} ${num(h)} re f`); }
  rule(x, y, w) { this.box(x, y, w, 0.6, LINE); }
  dot(x, y, r, c) {
    const k = 0.5523 * r;
    this.color(c, 'rg');
    this.ops.push(`${num(x + r)} ${num(y)} m ${num(x + r)} ${num(y + k)} ${num(x + k)} ${num(y + r)} ${num(x)} ${num(y + r)} c ${num(x - k)} ${num(y + r)} ${num(x - r)} ${num(y + k)} ${num(x - r)} ${num(y)} c ${num(x - r)} ${num(y - k)} ${num(x - k)} ${num(y - r)} ${num(x)} ${num(y - r)} c ${num(x + k)} ${num(y - r)} ${num(x + r)} ${num(y - k)} ${num(x + r)} ${num(y)} c f`);
  }
  text(s, x, y, { size = 9.5, bold = false, color = INK, right = false } = {}) {
    const font = bold ? type.bold : type.regular;
    if (right) x -= width(s, size, font);
    this.color(color, 'rg');
    this.ops.push(`BT /${bold ? 'B' : 'R'} ${size} Tf ${num(x)} ${num(y)} Td <${known(s, font).map((c) => font.glyphs[c][0].toString(16).padStart(4, '0')).join('')}> Tj ET`);
  }
  wrap(s, w, { size = 9.5, bold = false } = {}) {
    const font = bold ? type.bold : type.regular;
    const lines = [];
    let line = '';
    for (let word of String(s).split(/\s+/)) {
      while (width(word, size, font) > w) { // a word wider than the column, such as a long file name
        let k = word.length - 1;
        while (k > 1 && width(word.slice(0, k), size, font) > w) k--;
        if (line) lines.push(line);
        lines.push(word.slice(0, k));
        line = '';
        word = word.slice(k);
      }
      if (line && width(`${line} ${word}`, size, font) > w) { lines.push(line); line = word; } else line = line ? `${line} ${word}` : word;
    }
    if (line) lines.push(line);
    return lines;
  }
  image(bytes, pw, ph, x, y, w, h) { this.images.push({ bytes, pw, ph }); this.ops.push(`q ${num(w)} 0 0 ${num(h)} ${num(x)} ${num(y)} cm /I${this.images.length} Do Q`); }

  async save(title) {
    const encoder = new TextEncoder();
    const parts = [Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])];
    const places = [];
    let at = parts[0].length;
    const put = (x) => { const b = typeof x === 'string' ? encoder.encode(x) : x; parts.push(b); at += b.length; };
    const object = (id, head, body) => {
      places[id] = at;
      put(`${id} 0 obj\n`);
      if (body) { put(`<< ${head} /Length ${body.length} >>\nstream\n`); put(body); put('\nendstream'); } else put(head);
      put('\nendobj\n');
    };
    let last = 3;
    const id = () => ++last;
    const fonts = {};
    for (const [key, name] of [['R', 'regular'], ['B', 'bold']]) {
      const font = type[name];
      const label = `DMSans-${name === 'bold' ? 'Bold' : 'Regular'}`;
      const [whole, child, about, file, words] = [id(), id(), id(), id(), id()];
      const raw = Uint8Array.from(atob(font.data), (c) => c.charCodeAt(0));
      const list = [...new Map(Object.entries(font.glyphs).map(([c, [g, w]]) => [g, [c, w]]))].sort((a, b) => a[0] - b[0]);
      const maps = [];
      for (let i = 0; i < list.length; i += 100) { const some = list.slice(i, i + 100); maps.push(`${some.length} beginbfchar\n${some.map(([g, [c]]) => `<${g.toString(16).padStart(4, '0')}> <${[...Array(c.length).keys()].map((k) => c.charCodeAt(k).toString(16).padStart(4, '0')).join('')}>`).join('\n')}\nendbfchar`); }
      object(whole, `<< /Type /Font /Subtype /Type0 /BaseFont /${label} /Encoding /Identity-H /DescendantFonts [${child} 0 R] /ToUnicode ${words} 0 R >>`);
      object(child, `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${label} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /CIDToGIDMap /Identity /FontDescriptor ${about} 0 R /DW 500 /W [${list.map(([g, [, w]]) => `${g} [${w}]`).join(' ')}] >>`);
      object(about, `<< /Type /FontDescriptor /FontName /${label} /Flags 4 /FontBBox [${font.box.join(' ')}] /ItalicAngle 0 /Ascent ${font.up} /Descent ${font.down} /CapHeight 700 /StemV ${name === 'bold' ? 140 : 80} /FontFile2 ${file} 0 R >>`);
      object(file, `/Filter /FlateDecode /Length1 ${raw.length}`, await squeeze(raw));
      object(words, '/Filter /FlateDecode', await squeeze(encoder.encode(`/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /X def /CMapType 2 def 1 begincodespacerange <0000> <ffff> endcodespacerange\n${maps.join('\n')}\nendcmap end end`)));
      fonts[key] = whole;
    }
    const images = this.images.map((m) => { const i = id(); object(i, `/Type /XObject /Subtype /Image /Width ${m.pw} /Height ${m.ph} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, m.bytes); return i; });
    const pages = [];
    for (const [k, ops] of this.pages.entries()) {
      const [page, body] = [id(), id()];
      const links = this.links[k].map(([x, y, w, h, to]) => `<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [${[x, y, x + w, y + h].map(num).join(' ')}] /A << /S /URI /URI (${to}) >> >>`);
      object(page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Contents ${body} 0 R /Annots [${links.join(' ')}] /Resources << /Font << /R ${fonts.R} 0 R /B ${fonts.B} 0 R >> /XObject << ${images.map((i, n) => `/I${n + 1} ${i} 0 R`).join(' ')} >> >> >>`);
      object(body, '/Filter /FlateDecode', await squeeze(encoder.encode(ops.join('\n'))));
      pages.push(page);
    }
    const hex = `<feff${[...Array(title.length).keys()].map((k) => title.charCodeAt(k).toString(16).padStart(4, '0')).join('')}>`;
    object(3, `<< /Title ${hex} /Producer (Scanmender) >>`);
    object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((p) => `${p} 0 R`).join(' ')}] >>`);
    object(1, '<< /Type /Catalog /Pages 2 0 R /Lang (en-US) /ViewerPreferences << /DisplayDocTitle true >> >>');
    const start = at;
    put(`xref\n0 ${last + 1}\n0000000000 65535 f \n${Array.from({ length: last }, (_, k) => `${String(places[k + 1]).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${last + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${start}\n%%EOF\n`);
    return new Blob(parts, { type: 'application/octet-stream' }); // called a PDF, an iPhone would show it in place of the page
  }
}

/** d: { name, date, ready, size, before, after, logo (pictures), rows, checks, steps, left, surface } */
export async function report(d) {
  const p = new Pages();
  const wide = W - 2 * EDGE;
  p.page();
  p.box(0, H - 62, W, 62, INK);
  p.image(d.logo.bytes, d.logo.w, d.logo.h, EDGE, H - 42, (22 * d.logo.w) / d.logo.h, 22);
  p.text('Repair report', W - EDGE, H - 35, { size: 12, color: [1, 1, 1], right: true });
  p.y = H - 98;
  for (const line of p.wrap(d.name, wide, { size: 21, bold: true }).slice(0, 2)) { p.text(line, EDGE, p.y, { size: 21, bold: true }); p.y -= 25; }
  p.text(d.ready ? 'Ready for your slicer' : 'Not ready to print yet', EDGE, p.y + 3, { size: 11.5, bold: true, color: d.ready ? GREEN : RED });
  p.text(`${d.size}   ·   ${d.date}`, W - EDGE, p.y + 3, { size: 9.5, color: QUIET, right: true });
  p.y -= 12;

  const half = (wide - 14) / 2;
  const tall = (half * d.before.h) / d.before.w;
  [d.before, d.after].forEach((m, k) => {
    const x = EDGE + k * (half + 14);
    p.image(m.bytes, m.w, m.h, x, p.y - tall, half, tall);
    p.text(k ? 'Repaired' : 'Original', x + 10, p.y - 17, { size: 10, bold: true });
  });
  p.y -= tall + 15;
  if (d.painted) { p.dot(EDGE + half + 18, p.y + 3, 3, BLUE); p.text('Blue is new surface, not scanned', EDGE + half + 26, p.y, { size: 8.5, color: QUIET }); }
  p.dot(EDGE + 4, p.y + 3, 3, RED);
  p.text('Red lines are open edges', EDGE + 12, p.y, { size: 8.5, color: QUIET });
  p.y -= 27;

  const left = (wide - 24) * 0.56;
  const x2 = EDGE + left + 24;
  const top = p.y;
  p.text('Before and after', EDGE, p.y, { size: 13, bold: true });
  const [c1, c2] = [EDGE + left * 0.66, EDGE + left];
  p.y -= 18;
  p.text('Before', c1, p.y, { size: 8.5, color: QUIET, right: true });
  p.text('After', c2, p.y, { size: 8.5, color: QUIET, right: true });
  p.y -= 6;
  for (const [name, a, b, state] of d.rows) {
    p.rule(EDGE, p.y, left);
    p.y -= 12.5;
    const small = EDGE + width(name, 8.8, type.regular) + 8 > c1 - width(a, 8.8, type.regular) || width(b, 8.8, type.bold) + 8 > c2 - c1;
    if (small) { p.text(name, EDGE, p.y, { size: 8.8 }); p.text(`${a}  to`, c2, p.y, { size: 8.8, right: true }); p.y -= 11.5; p.text(b, c2, p.y, { size: 8.8, right: true, bold: true }); } else {
      p.text(name, EDGE, p.y, { size: 8.8 });
      p.text(a, c1, p.y, { size: 8.8, right: true });
      p.text(b, c2, p.y, { size: 8.8, right: true, bold: true, color: state === 'fixed' ? GREEN : state === 'still' ? RED : INK });
    }
    p.y -= 5.5;
  }
  const end = p.y;
  p.y = top;
  p.text('Checked in the finished file', x2, p.y, { size: 13, bold: true });
  p.y -= 24;
  for (const c of d.checks) {
    p.rule(x2, p.y, W - EDGE - x2);
    p.y -= 12.5;
    p.text(c.ok ? 'Yes' : 'No', W - EDGE, p.y, { size: 8.8, bold: true, color: c.ok ? GREEN : RED, right: true });
    for (const line of p.wrap(c.text, W - EDGE - x2 - 30, { size: 8.8 })) { p.text(line, x2, p.y, { size: 8.8 }); p.y -= 11.5; }
    p.y += 6;
  }
  p.y -= 20;
  p.text('Where the surface came from', x2, p.y, { size: 13, bold: true });
  p.y -= 12;
  for (const [name, share] of d.surface) {
    p.rule(x2, p.y, W - EDGE - x2);
    p.y -= 12.5;
    if (name) { p.text(name, x2, p.y, { size: 8.8 }); p.text(share, W - EDGE, p.y, { size: 8.8, bold: true, right: true }); p.y -= 5.5; } else for (const line of p.wrap(share, W - EDGE - x2, { size: 8.8 })) { p.text(line, x2, p.y, { size: 8.8 }); p.y -= 11.5; }
  }
  p.y = Math.min(end, p.y) - 24;

  const room = (h) => { if (p.y - h < 54) { p.page(); p.y -= 10; } };
  const list = (title, items) => {
    if (!items.length) return;
    room(50);
    p.text(title, EDGE, p.y, { size: 13, bold: true });
    p.y -= 19;
    for (const [name, text] of items) {
      const lines = p.wrap(text, wide - (name ? 118 : 0), { size: 9.2 });
      room(12.5 * lines.length);
      if (name) p.text(name, EDGE, p.y, { size: 9.2, bold: true });
      for (const line of lines) { p.text(line, EDGE + (name ? 118 : 0), p.y, { size: 9.2 }); p.y -= 12.5; }
      p.y -= 3;
    }
    p.y -= 13;
  };
  list('What was changed', d.steps);
  list('Worth knowing', d.left.map((t) => ['', t]));
  list('Not checked', [['', `Whether your printer can manage the thin parts, where it needs supports, ${d.fits ? '' : 'whether it fits your printer, '}and how close the scan is to the real thing.`]]);
  p.pages.forEach((ops, k) => {
    p.ops = ops;
    p.rule(EDGE, 44, wide);
    p.text('Made with Scanmender, on this device. The scan was not uploaded.', EDGE, 30, { size: 8.2, color: QUIET });
    const foot = p.pages.length > 1 ? `scanmender.com   ·   ${k + 1} of ${p.pages.length}` : 'scanmender.com';
    p.text(foot, W - EDGE, 30, { size: 8.2, color: QUIET, right: true });
    const w = width(foot, 8.2, type.regular);
    p.links[k].push([W - EDGE - w, 26, width('scanmender.com', 8.2, type.regular), 14, 'https://scanmender.com']);
  });
  return p.save(`Repair report: ${d.name}`);
}
