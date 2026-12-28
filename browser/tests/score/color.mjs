// Colors a known shape, damages it, repairs it, and measures how far the colors
// ended up from the ones that belong there.
import { clean } from '../../engine/clean.js';
import { finder } from '../../engine/hollow.js';
import { wreck } from './damage.mjs';
import { asFile, known } from './shapes.mjs';

/** Broad shades with stripes over them, a little like a real thing. */
const tone = (x, y, z) => [130 + 60 * Math.sin(x / 9) + 30 * Math.sin((y + z) / 3), 120 + 70 * Math.sin(y / 11 + 1), 110 + 60 * Math.cos(z / 8) + 25 * Math.sin((x - y) / 4)];

export async function color(name, options = {}, only = ['bites', 'tears', 'noise', 'rebuilt']) {
  const truth = await known(name);
  const out = [];
  for (const kind of only) {
    const hurt = wreck(truth, kind === 'rebuilt' ? 'bites' : kind, 211 + 7 * only.indexOf(kind) + name.length);
    const row = { part: 'color', name: `${name} ${kind}` };
    const start = performance.now();
    try {
      const file = asFile(hurt);
      const rgb = new Uint8ClampedArray(3 * file.f.length);
      for (let h = 0; h < file.f.length; h++) { const a = 3 * file.f[h]; rgb.set(tone(file.v[a], file.v[a + 1], file.v[a + 2]).map(Math.round), 3 * h); }
      file.paint = { rgb, uv: null, image: null, images: [] };
      const r = await clean(file, { holes: Infinity, rebuild: kind === 'rebuilt', ...options });
      const { v } = r.mesh;
      const find = finder(hurt.v, hurt.f);
      const sums = [0, 0, 0, 0]; // error and count: where there was a scan, and where there wasn't
      const every = Math.max(1, Math.floor(v.length / 3 / 8000));
      for (let i = 0; i < v.length / 3; i += every) {
        const p = [v[3 * i], v[3 * i + 1], v[3 * i + 2]];
        const t = tone(...p);
        const off = t.reduce((s, x, k) => s + Math.abs(Math.min(255, Math.max(0, x)) - r.look.rgb[3 * i + k]), 0) / 7.65; // percent
        const w = find(...p, 0.4) ? 0 : 2;
        sums[w] += off;
        sums[w + 1]++;
      }
      const seconds = (performance.now() - start) / 1000;
      out.push({ ...row, unpainted: r.checks.some((c) => !c.ok && c.text.startsWith('The colors')) ? 1 : 0, scanned: sums[0] / (sums[1] || 1), ...(sums[3] > 20 ? { made: sums[2] / sums[3] } : {}), seconds });
    } catch (e) { out.push({ ...row, broke: e.message }); }
  }
  return out;
}
