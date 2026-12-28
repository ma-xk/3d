// The last resort for a closed surface that cuts through itself: works out what
// is inside it on a fine grid, and wraps that in a new skin.
import { distances, surface } from './field.js';
import { bounds, keepFaces, shellVolumes, shells } from './mesh.js';
import { compact, dropBad, untangle } from './repair.js';

/** Returns the new skin and how fine it is, or null if there is nothing inside. */
export function rebuild(v, f, most = 1.6e7) {
  const long = Math.max(...bounds(v, f).size);
  const g = distances(v, f, long / 400, { most, folds: true });
  const s = surface(g, 0);
  if (!s.f.length) return null;
  s.v = s.v.map(Math.fround);
  const u = untangle(s.v, dropBad(s.f).f);
  // Crumbs where the old surface only just crossed itself aren't part of anything.
  const parts = shells(u.f, u.v.length / 3);
  const size = Array.from(shellVolumes(u.v, u.f, parts), Math.abs);
  const least = Math.max((4 * g.cell) ** 3, 1e-4 * Math.max(...size));
  const kept = compact(u.v, keepFaces(u.f, (t) => size[parts.of[t]] >= least));
  return { v: kept.v, f: kept.f, cell: g.cell };
}
