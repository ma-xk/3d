// Sealed spaces inside a closed model. Resin or powder shut in there can't get out.
import { vent } from './hollow.js';
import { Edges, bounds, containers, keepFaces, shellVolumes, shells } from './mesh.js';

const LEAST = 1; // mm³; a smaller bubble holds nothing worth letting out

/** Finds them, largest first: how much each holds in mm³, how long it is and where
 * its middle is. `of` says which shell each triangle is in, `shell` which one is
 * the space itself, and `within` which ones are gone if it's filled in: the space,
 * and anything that floats in it. `whole` is the volume of the largest piece. A piece with a hole in it has no inside yet. */
export function pockets(v, f) {
  const parts = shells(f, v.length / 3);
  if (parts.n < 2) return { of: parts.of, list: [], whole: 0 };
  // Only so many can be told apart in a sensible time, and big ones matter most.
  const big = new Set(Array.from(parts.size, (x, i) => [x, i]).sort((a, b) => b[0] - a[0]).slice(0, 40).map((x) => x[1]));
  const g = parts.n > 40 ? keepFaces(f, (t) => big.has(parts.of[t])) : f;
  const some = parts.n > 40 ? shells(g, v.length / 3) : parts;
  const name = new Map(); // the number each of these has among all of them
  let k = 0;
  for (let t = 0; t < parts.of.length; t++) if (g === f || big.has(parts.of[t])) name.set(some.of[k++], parts.of[t]);
  const vol = shellVolumes(v, g, some);
  const inside = containers(v, g, some, vol);
  const open = new Set(new Edges(g, v.length / 3).rims().map((h) => some.of[(h / 3) | 0]));
  const list = [];
  for (let s = 0; s < some.n; s++) {
    if (inside[s] < 0 || open.has(s) || open.has(inside[s]) || !(vol[s] < 0 && vol[inside[s]] > 0)) continue;
    const within = [];
    for (let o = 0; o < some.n; o++) for (let q = o; q >= 0; q = inside[q]) if (q === s) { within.push(o); break; }
    const floats = within.reduce((sum, o) => sum + (inside[o] === s ? vol[o] : 0), 0);
    const box = bounds(v, keepFaces(g, (t) => some.of[t] === s));
    list.push({ shell: name.get(s), within: within.map((o) => name.get(o)), volume: -vol[s] - floats, span: Math.max(...box.size), at: box.lo.map((x, i) => x + box.size[i] / 2) });
  }
  return { of: parts.of, list: list.filter((p) => p.volume >= LEAST).sort((a, b) => b.volume - a.volume), whole: vol.reduce((a, b) => Math.max(a, b), 0) };
}

/** The triangles that are left when those spaces are made solid. */
export function fillIn(f, { of, list }) {
  const gone = new Set(list.flatMap((p) => p.within));
  return keepFaces(f, (t) => !gone.has(of[t]));
}

/** Drills into each of them, `holes` times if they fit. The points that were there
 * stay where they are in v, and new ones follow. */
export function drain(v, f, { of, list }, { holes, wide }) {
  const rooms = new Set(list.map((p) => p.shell));
  const afloat = new Set(list.flatMap((p) => p.within)); // what floats in one isn't the way out
  const order = [keepFaces(f, (t) => !afloat.has(of[t])), keepFaces(f, (t) => rooms.has(of[t])), keepFaces(f, (t) => afloat.has(of[t]) && !rooms.has(of[t]))];
  const g = new Uint32Array(f.length);
  let at = 0;
  for (const part of order) { g.set(part, at); at += part.length; }
  // `vent` wants the rooms' points on their own, at the end.
  const ids = [...new Set(order[1])];
  const to = new Map(ids.map((a, i) => [a, i]));
  const inside = { v: new Float64Array(3 * ids.length), f: order[1].map((a) => to.get(a)) };
  ids.forEach((a, i) => { for (let k = 0; k < 3; k++) inside.v[3 * i + k] = v[3 * a + k]; });
  const r = vent(v, g, order[0].length / 3, inside, { holes, wide, most: Infinity });
  return { v: r.v, f: r.f, holes: r.holes, sealed: r.sealed.length };
}
