// Puts a scan's colors back on the repaired model. The repair only knows about
// shape, so this looks at each finished triangle and asks where it came from.
import { finder } from './hollow.js';
import { bounds, firstCopies, firstFaces, mix } from './mesh.js';
import { shareCorners } from './repair.js';

const GRAY = 190;
const wrap = (x) => (x >= 0 && x <= 1 ? x : x - Math.floor(x)); // pictures repeat, but their far edge is still theirs

/** The color at a place on one of the scan's own triangles, given as weights of its corners. */
export function sampler({ uv, image, images, rgb }) {
  return (t, a, b, c, out) => {
    const w = [a, b, c];
    let [R, G, B] = [255, 255, 255];
    if (rgb) { [R, G, B] = [0, 0, 0]; for (let k = 0; k < 3; k++) { const i = 9 * t + 3 * k; R += w[k] * rgb[i]; G += w[k] * rgb[i + 1]; B += w[k] * rgb[i + 2]; } }
    const pic = uv && image[t] >= 0 ? images[image[t]].pixels : null;
    if (pic) {
      let [x, y] = [0, 0];
      for (let k = 0; k < 3; k++) { x += w[k] * uv[6 * t + 2 * k]; y += w[k] * uv[6 * t + 2 * k + 1]; }
      x = wrap(x) * pic.w - 0.5;
      y = wrap(y) * pic.h - 0.5;
      const [x0, y0] = [Math.floor(x), Math.floor(y)];
      const sum = [0, 0, 0];
      for (const [p, q] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const s = (p ? x - x0 : 1 - x + x0) * (q ? y - y0 : 1 - y + y0);
        const i = 4 * (Math.min(pic.w - 1, Math.max(0, x0 + p)) + pic.w * Math.min(pic.h - 1, Math.max(0, y0 + q)));
        for (let k = 0; k < 3; k++) sum[k] += s * pic.data[i + k];
      }
      R *= sum[0] / 255; G *= sum[1] / 255; B *= sum[2] / 255;
    } else if (uv && image[t] >= 0 && !rgb) R = G = B = GRAY;
    out[0] = R; out[1] = G; out[2] = B;
  };
}

/** `scan` is the mesh the colors belong to, and `made` the finished one with its
 * points where the scan had them. With `loose`, no triangle is an original.
 * Gives a color for each point, and for each corner the scan's corner it came
 * from (or -1), which is what a picture hangs on. `textured` says which picture
 * each triangle shows, or -1 for the colors of its points. */
export function repaint(scan, paint, made, loose = false) {
  const nv = made.v.length / 3;
  const nt = made.f.length / 3;
  const old = scan.f.length / 3;
  const sample = sampler(paint);
  const from = new Int32Array(3 * nt).fill(-1);
  const sum = new Float64Array(3 * nv);
  const count = new Uint32Array(nv);
  const c = [0, 0, 0];
  if (!loose) {
    const all = new Float64Array(scan.v.length + made.v.length);
    all.set(Float32Array.from(scan.v));
    all.set(Float32Array.from(made.v), scan.v.length);
    const f = new Uint32Array(scan.f.length + made.f.length);
    f.set(scan.f);
    f.set(made.f.map((a) => a + scan.v.length / 3), scan.f.length);
    const g = shareCorners(all, f).f;
    const first = firstFaces(g);
    for (let t = 0; t < nt; t++) {
      const s = first[old + t];
      if (s >= old) continue;
      for (let k = 0; k < 3; k++) {
        const q = [0, 1, 2].find((x) => g[3 * s + x] === g[3 * (old + t) + k]);
        from[3 * t + k] = 3 * s + q;
        sample(s, q === 0 ? 1 : 0, q === 1 ? 1 : 0, q === 2 ? 1 : 0, c);
        const a = made.f[3 * t + k];
        count[a]++;
        for (let x = 0; x < 3; x++) sum[3 * a + x] += c[x];
      }
    }
  }
  if (count.includes(0)) { // new points, and ones that moved: the nearest place on the scan, if it's close
    const find = finder(scan.v, scan.f);
    const near = (loose ? 0.01 : 0.002) * Math.max(...bounds(scan.v, scan.f).size);
    for (let a = 0; a < nv; a++) {
      if (count[a]) continue;
      const p = [made.v[3 * a], made.v[3 * a + 1], made.v[3 * a + 2]];
      const q = find(...p, near);
      if (!q) continue;
      sample(q.t, ...weights(scan, q), c);
      count[a] = 1;
      for (let x = 0; x < 3; x++) sum[3 * a + x] = c[x];
    }
  }
  const color = new Float64Array(3 * nv);
  for (let a = 0; a < nv; a++) if (count[a]) for (let x = 0; x < 3; x++) color[3 * a + x] = sum[3 * a + x] / count[a];
  spread(made.f, nv, color, count);
  let textured = null;
  if (paint.uv) {
    textured = new Int32Array(nt).fill(-1);
    const white = (h) => !paint.rgb || Math.min(paint.rgb[3 * h], paint.rgb[3 * h + 1], paint.rgb[3 * h + 2]) >= 250; // a file can't tint a picture
    for (let t = 0; t < nt; t++) { const hs = [from[3 * t], from[3 * t + 1], from[3 * t + 2]]; if (hs.every((h) => h >= 0 && white(h))) textured[t] = paint.image[(hs[0] / 3) | 0]; }
  }
  return { paint, from, textured, rgb: Uint8ClampedArray.from(color, Math.round), known: count.reduce((s, x) => s + (x ? 1 : 0), 0) / (nv || 1) };
}

/** The same thing for the 3D view, which wants one place on a picture for each
 * point, so points on a seam are split. Triangles are sorted by picture. */
export function skin(v, f, { paint, from, textured, rgb }) {
  if (!textured) return { v: Float32Array.from(v), f: Uint32Array.from(f), rgb: Uint8Array.from(rgb), uv: null, parts: [{ image: -1, from: 0, n: f.length }] };
  const { uv } = paint;
  const on = (h) => textured[(h / 3) | 0] >= 0;
  const first = firstCopies(f.length, (h) => mix(f[h], on(h) ? uv[2 * from[h]] * 1e6 : -1, on(h) ? uv[2 * from[h] + 1] * 1e6 : -1),
    (i, j) => f[i] === f[j] && on(i) === on(j) && (!on(i) || (uv[2 * from[i]] === uv[2 * from[j]] && uv[2 * from[i] + 1] === uv[2 * from[j] + 1])));
  const name = new Uint32Array(f.length);
  let n = 0;
  for (let h = 0; h < f.length; h++) name[h] = first[h] === h ? n++ : name[first[h]];
  const out = { v: new Float32Array(3 * n), rgb: new Uint8Array(3 * n), uv: new Float32Array(2 * n), f: new Uint32Array(f.length), parts: [] };
  for (let h = 0; h < f.length; h++) {
    if (first[h] !== h) continue;
    for (let k = 0; k < 3; k++) { out.v[3 * name[h] + k] = v[3 * f[h] + k]; out.rgb[3 * name[h] + k] = rgb[3 * f[h] + k]; }
    if (on(h)) for (let k = 0; k < 2; k++) out.uv[2 * name[h] + k] = uv[2 * from[h] + k];
  }
  let at = 0;
  for (let image = -1; image < paint.images.length; image++) {
    const start = at;
    for (let t = 0; t < textured.length; t++) if (textured[t] === image) for (let k = 0; k < 3; k++) out.f[at++] = name[3 * t + k];
    if (at > start) out.parts.push({ image, from: start, n: at - start });
  }
  return out;
}

function weights({ v, f }, { x, y, z, t }) {
  const [a, b, c] = [3 * f[3 * t], 3 * f[3 * t + 1], 3 * f[3 * t + 2]];
  const area = (p, q, r) => Math.hypot((q[1] - p[1]) * (r[2] - p[2]) - (q[2] - p[2]) * (r[1] - p[1]), (q[2] - p[2]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[2] - p[2]), (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  const [p, A, B, C] = [[x, y, z], ...[a, b, c].map((i) => [v[i], v[i + 1], v[i + 2]])];
  const w = [area(p, B, C), area(p, C, A), area(p, A, B)];
  const all = w[0] + w[1] + w[2];
  return all ? w.map((s) => s / all) : [1, 0, 0];
}

/** Points without a color get one from around them, as if it soaked in from the edges. */
function spread(f, nv, color, count) {
  const start = new Uint32Array(nv + 1);
  const wants = (a) => count[a] === 0;
  for (let h = 0; h < f.length; h++) if (wants(f[h])) start[f[h] + 1] += 2;
  for (let a = 0; a < nv; a++) start[a + 1] += start[a];
  const at = start.slice();
  const near = new Uint32Array(start[nv]);
  for (let t = 0; t < f.length; t += 3) for (let k = 0; k < 3; k++) { const a = f[t + k]; if (wants(a)) { near[at[a]++] = f[t + ((k + 1) % 3)]; near[at[a]++] = f[t + ((k + 2) % 3)]; } }
  const has = Uint8Array.from(count, (x) => (x ? 1 : 0));
  let ring = [];
  for (let a = 0; a < nv; a++) if (!has[a] && start[a] < start[a + 1]) ring.push(a);
  const order = [];
  while (ring.length) { // from the edge inward
    const [now, later] = [[], []];
    for (const a of ring) { let any = false; for (let i = start[a]; i < start[a + 1]; i++) if (has[near[i]]) { any = true; break; } (any ? now : later).push(a); }
    if (!now.length) { for (const a of later) for (let k = 0; k < 3; k++) color[3 * a + k] = GRAY; break; } // a part with no color anywhere on it
    for (const a of now) blend(a);
    for (const a of now) { has[a] = 1; order.push(a); }
    ring = later;
  }
  for (let turn = 0; turn < 40; turn++) { for (let i = 0; i < order.length; i++) blend(order[turn & 1 ? order.length - 1 - i : i]); }
  function blend(a) {
    let [r, g, b, n] = [0, 0, 0, 0];
    for (let i = start[a]; i < start[a + 1]; i++) { const q = near[i]; if (!has[q]) continue; r += color[3 * q]; g += color[3 * q + 1]; b += color[3 * q + 2]; n++; }
    if (n) { color[3 * a] = r / n; color[3 * a + 1] = g / n; color[3 * a + 2] = b / n; }
  }
}

/** Whether what was read back from a file has the colors that were meant for it. */
export function sameColors({ from, textured, rgb, paint }, f, back) {
  if (!back || back.rgb.length !== 3 * f.length) return false;
  for (let h = 0; h < f.length; h++) {
    const picture = textured ? textured[(h / 3) | 0] : -1;
    if (picture >= 0 !== (back.image ? back.image[(h / 3) | 0] >= 0 : false)) return false;
    if (picture < 0) { for (let k = 0; k < 3; k++) if (back.rgb[3 * h + k] !== rgb[3 * f[h] + k]) return false; } else {
      if (back.images[back.image[(h / 3) | 0]].bytes.length !== paint.images[picture].bytes.length) return false;
      for (let k = 0; k < 2; k++) if (Math.abs(back.uv[2 * h + k] - paint.uv[2 * from[h] + k]) > 1e-5 * Math.max(1, Math.abs(back.uv[2 * h + k]))) return false;
    }
  }
  return true;
}

/** An OBJ with a color on every point, for programs that take color from one. */
export function colorOBJ(v, f, rgb) {
  const encoder = new TextEncoder();
  const chunks = [];
  let line = '# Scanmender, in millimeters\n';
  const add = (s) => { line += s; if (line.length > 1 << 20) { chunks.push(encoder.encode(line)); line = ''; } };
  for (let i = 0; i < v.length; i += 3) add(`v ${+v[i].toPrecision(9)} ${+v[i + 1].toPrecision(9)} ${+v[i + 2].toPrecision(9)} ${(rgb[i] / 255).toFixed(4)} ${(rgb[i + 1] / 255).toFixed(4)} ${(rgb[i + 2] / 255).toFixed(4)}\n`);
  for (let i = 0; i < f.length; i += 3) add(`f ${f[i] + 1} ${f[i + 1] + 1} ${f[i + 2] + 1}\n`);
  chunks.push(encoder.encode(line));
  const out = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0));
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}
