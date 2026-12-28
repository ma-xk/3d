// Tidies up needles and other very thin triangles, where that doesn't change the shape.
import { Edges, dist, dot, len, next, normal } from './mesh.js';
import { lookAround } from './creases.js';

const THIN = 0.12; // how high a triangle is for its longest side; an even one is 0.87

const shape = (v, a, b, c) => { const l = Math.max(dist(v, a, b), dist(v, b, c), dist(v, c, a)); return l ? len(normal(v, a, b, c)) / (l * l) : 0; };

/** Returns the triangles, and how many were too thin before and after. No surface moves further than `most`. */
export function tidy(v, f, most) {
  const nv = v.length / 3;
  const thin = (g) => { let n = 0; for (let t = 0; t < g.length; t += 3) if (shape(v, g[t], g[t + 1], g[t + 2]) < THIN) n++; return n; };
  const was = thin(f);
  let g = Uint32Array.from(f);
  for (let round = 0; round < 25; round++) {
    const edges = new Edges(g, nv);
    const rim = new Uint8Array(nv);
    for (const h of edges.rims()) rim[g[h]] = rim[g[next(h)]] = 1;
    const near = lookAround(v, g);
    const bad = [];
    for (let t = 0; t < g.length; t += 3) { const q = shape(v, g[t], g[t + 1], g[t + 2]); if (q < THIN) bad.push([q, t / 3]); }
    if (!bad.length) break;
    bad.sort((a, b) => a[0] - b[0]);
    const busy = new Uint8Array(nv);
    const gone = new Uint8Array(g.length / 3);
    const lock = (a) => { for (const t of near(a)) for (let k = 0; k < 3; k++) busy[g[3 * t + k]] = 1; };
    const free = (a) => { for (const t of near(a)) for (let k = 0; k < 3; k++) if (busy[g[3 * t + k]]) return false; return true; };
    let done = 0;

    /** Moves point a onto point b, if nothing much changes. */
    const merge = (a, b, q) => {
      if (rim[a] || !free(a) || !free(b)) return false;
      const mine = near(a);
      const others = new Set();
      for (const t of mine) for (let k = 0; k < 3; k++) others.add(g[3 * t + k]);
      const both = new Set();
      for (const t of near(b)) for (let k = 0; k < 3; k++) { const x = g[3 * t + k]; if (x !== a && x !== b && others.has(x)) both.add(x); }
      if (both.size !== 2) return false; // it would pinch the surface
      let least = Infinity;
      let off = Infinity;
      const P = [v[3 * a], v[3 * a + 1], v[3 * a + 2]];
      for (const t of mine) {
        const c = [g[3 * t], g[3 * t + 1], g[3 * t + 2]];
        if (c.includes(b)) continue;
        const old = normal(v, ...c);
        const d = c.map((x) => (x === a ? b : x));
        const now = normal(v, ...d);
        const l = len(now);
        if (!l) return false;
        const m = len(old);
        if (shape(v, ...c) > THIN && dot(old, now) < 0.94 * m * l) return false;
        least = Math.min(least, shape(v, ...d));
        off = Math.min(off, Math.abs(dot(now, P.map((x, k) => x - v[3 * b + k]))) / l);
        if (dot(now, facing(a)) < 0) return false;
      }
      if (off > most || least <= q) return false;
      lock(a);
      lock(b);
      for (const t of mine) { if ([0, 1, 2].some((k) => g[3 * t + k] === b)) gone[t] = 1; else for (let k = 0; k < 3; k++) if (g[3 * t + k] === a) g[3 * t + k] = b; }
      return true;
    };
    const facing = (a) => { const s = [0, 0, 0]; for (const t of near(a)) { const m = normal(v, g[3 * t], g[3 * t + 1], g[3 * t + 2]); for (let k = 0; k < 3; k++) s[k] += m[k]; } return s; };

    /** Turns the edge between two triangles the other way. */
    const turn = (a, b, c, t, q) => { // a-b is the longest side of t, and c the point across
      const o = [...near(a)].find((x) => x !== t && [0, 1, 2].some((k) => g[3 * x + k] === b && g[3 * x + ((k + 1) % 3)] === a));
      if (o === undefined || gone[o]) return false;
      const d = [0, 1, 2].map((k) => g[3 * o + k]).find((x) => x !== a && x !== b);
      if (d === c || ![a, b, c, d].every((x) => !busy[x])) return false;
      for (const x of near(c)) for (let k = 0; k < 3; k++) if (g[3 * x + k] === d) return false; // they're joined already
      const [m, n] = [normal(v, a, d, c), normal(v, d, b, c)];
      const [x, y] = [normal(v, a, b, c), normal(v, b, a, d)];
      const all = [0, 1, 2].map((k) => x[k] + y[k]);
      const big = len(y) > len(x) ? y : x;
      const [lm, ln, la, lb] = [len(m), len(n), len(all), len(big)];
      if (!lm || !ln || dot(m, all) < 0.94 * lm * la || dot(n, all) < 0.94 * ln * la) return false;
      const e = [0, 1, 2].map((k) => v[3 * (big === y ? c : d) + k] - v[3 * a + k]);
      if (Math.abs(dot(big, e)) / lb > most) return false;
      if (Math.min(shape(v, a, d, c), shape(v, d, b, c)) <= q) return false;
      g.set([a, d, c], 3 * t);
      g.set([d, b, c], 3 * o);
      busy[a] = busy[b] = busy[c] = busy[d] = 1;
      return true;
    };
    for (const [q, t] of bad) {
      if (gone[t]) continue;
      const c = [g[3 * t], g[3 * t + 1], g[3 * t + 2]];
      if (c.some((x) => busy[x])) continue;
      const l = [0, 1, 2].map((k) => dist(v, c[k], c[(k + 1) % 3]));
      const s = l.indexOf(Math.min(...l));
      const m = l.indexOf(Math.max(...l));
      if (merge(c[s], c[(s + 1) % 3], q) || merge(c[(s + 1) % 3], c[s], q) || turn(c[m], c[(m + 1) % 3], c[(m + 2) % 3], t, q)) done++;
    }
    if (!done) break;
    g = g.filter((_, h) => !gone[(h / 3) | 0]);
  }
  return { f: g, was, now: thin(g) };
}
