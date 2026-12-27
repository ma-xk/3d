// Just enough zip to open and write a 3MF. The browser does the compression.

async function through(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

/** Returns a map from file name to a function that unpacks it. */
export async function unzip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip');
  const files = new Map();
  let at = view.getUint32(end + 16, true);
  for (let i = view.getUint16(end + 10, true); i > 0; i--) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('broken zip');
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const name = view.getUint16(at + 28, true);
    const from = view.getUint32(at + 42, true);
    files.set(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + name)), async () => {
      const start = from + 30 + view.getUint16(from + 26, true) + view.getUint16(from + 28, true);
      const packed = bytes.subarray(start, start + size);
      if (method === 0) return packed;
      if (method !== 8) throw new Error('unknown compression');
      return through(packed, new DecompressionStream('deflate-raw'));
    });
    at += 46 + name + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return files;
}

const table = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1; return n; });
function checksum(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Packs [name, bytes] pairs. */
export async function zip(entries) {
  const out = [];
  const index = [];
  let at = 0;
  for (const [name, bytes] of entries) {
    const title = new TextEncoder().encode(name);
    const packed = await through(bytes, new CompressionStream('deflate-raw'));
    const facts = [20, 0x0800, 8, 0, 0x21, checksum(bytes), packed.length, bytes.length, title.length, 0];
    const widths = [2, 2, 2, 2, 2, 4, 4, 4, 2, 2];
    const head = row([0x04034b50, ...facts], [4, ...widths]);
    index.push(row([0x02014b50, 20, ...facts, 0, 0, 0, 0, at], [4, 2, ...widths, 2, 2, 2, 4, 4]), title);
    out.push(head, title, packed);
    at += head.length + title.length + packed.length;
  }
  const size = index.reduce((s, x) => s + x.length, 0);
  const all = [...out, ...index, row([0x06054b50, 0, 0, entries.length, entries.length, size, at, 0], [4, 2, 2, 2, 2, 4, 4, 2])];
  const file = new Uint8Array(at + size + 22);
  let p = 0;
  for (const x of all) { file.set(x, p); p += x.length; }
  return file;
}

function row(values, widths) {
  const view = new DataView(new ArrayBuffer(widths.reduce((a, b) => a + b, 0)));
  let p = 0;
  values.forEach((x, i) => { if (widths[i] === 4) view.setUint32(p, x, true); else view.setUint16(p, x, true); p += widths[i]; });
  return new Uint8Array(view.buffer);
}
