// How thick the walls are. From the middle of each triangle a line goes straight
// in, to the wall on the other side.
import { tree } from './cross.js';
import { keepFaces, shells } from './mesh.js';

/** The thickness under each triangle, up to `most`; anything thicker, or with
 * nothing behind it, is Infinity. A wall is two sides that face apart, give or
 * take 60 degrees, so a plain corner isn't thin just because it comes to an edge. */
export function thickness(v, f, most, tell = () => {}) {
  const n = f.length / 3;
  const { list, from, to, left, hull } = tree(v, f);
  const N = new Float64Array(3 * n);
  const area = new Float64Array(n);
  for (let t = 0; t < n; t++) {
    const a = 3 * f[3 * t], b = 3 * f[3 * t + 1], c = 3 * f[3 * t + 2];
    const ux = v[b] - v[a], uy = v[b + 1] - v[a + 1], uz = v[b + 2] - v[a + 2];
    const wx = v[c] - v[a], wy = v[c + 1] - v[a + 1], wz = v[c + 2] - v[a + 2];
    const x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx;
    const l = Math.sqrt(x * x + y * y + z * z);
    area[t] = l / 2;
    if (l) { N[3 * t] = x / l; N[3 * t + 1] = y / l; N[3 * t + 2] = z / l; }
  }
  const stack = new Uint32Array(256);
  const probe = (px, py, pz, own) => {
    const dx = -N[3 * own], dy = -N[3 * own + 1], dz = -N[3 * own + 2];
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
    let near = most;
    let wall = Infinity;
    let top = 1;
    stack[0] = 0;
    while (top) {
      const i = stack[--top];
      const h = 6 * i;
      let lo = 0, hi = near;
      for (let k = 0; k < 3; k++) {
        const p = k === 0 ? px : k === 1 ? py : pz;
        const inv = k === 0 ? ix : k === 1 ? iy : iz;
        if (inv === Infinity || inv === -Infinity) { if (p < hull[h + k] || p > hull[h + 3 + k]) hi = -1; continue; }
        const a = (hull[h + k] - p) * inv, b = (hull[h + 3 + k] - p) * inv;
        if (a < b) { if (a > lo) lo = a; if (b < hi) hi = b; } else { if (b > lo) lo = b; if (a < hi) hi = a; }
      }
      if (lo > hi) continue;
      if (left[i]) { stack[top++] = left[i]; stack[top++] = left[i] + 1; continue; }
      for (let p = from[i]; p < to[i]; p++) {
        const o = list[p];
        const facing = dx * N[3 * o] + dy * N[3 * o + 1] + dz * N[3 * o + 2];
        if (o === own || facing <= 0) continue; // only a way out ends a wall
        const a = 3 * f[3 * o], b = 3 * f[3 * o + 1], c = 3 * f[3 * o + 2];
        const ex = v[b] - v[a], ey = v[b + 1] - v[a + 1], ez = v[b + 2] - v[a + 2];
        const gx = v[c] - v[a], gy = v[c + 1] - v[a + 1], gz = v[c + 2] - v[a + 2];
        const qx = dy * gz - dz * gy, qy = dz * gx - dx * gz, qz = dx * gy - dy * gx;
        const det = ex * qx + ey * qy + ez * qz;
        if (det === 0) continue;
        const sx = px - v[a], sy = py - v[a + 1], sz = pz - v[a + 2];
        const u = (sx * qx + sy * qy + sz * qz) / det;
        if (u < -1e-9 || u > 1 + 1e-9) continue;
        const rx = sy * ez - sz * ey, ry = sz * ex - sx * ez, rz = sx * ey - sy * ex;
        const w = (dx * rx + dy * ry + dz * rz) / det;
        if (w < -1e-9 || u + w > 1 + 1e-9) continue;
        const s = (gx * rx + gy * ry + gz * rz) / det;
        if (s > 0 && s < near) { near = s; wall = facing > 0.5 ? s * facing : Infinity; } // straight across, not along a slant
      }
    }
    return wall;
  };
  const usual = area.reduce((s, x) => s + x, 0) / (n || 1);
  const out = new Float32Array(n);
  for (let t = 0; t < n; t++) {
    if ((t & 65535) === 0) tell(t / n);
    const a = 3 * f[3 * t], b = 3 * f[3 * t + 1], c = 3 * f[3 * t + 2];
    const at = (x, y, z) => probe(x * v[a] + y * v[b] + z * v[c], x * v[a + 1] + y * v[b + 1] + z * v[c + 1], x * v[a + 2] + y * v[b + 2] + z * v[c + 2], t);
    if (!area[t]) { out[t] = Infinity; continue; }
    if (area[t] < 4 * usual) { out[t] = at(1 / 3, 1 / 3, 1 / 3); continue; }
    // A big triangle can lie over thick and thin. What most of it lies over counts.
    const some = [at(1 / 3, 1 / 3, 1 / 3), at(0.6, 0.2, 0.2), at(0.2, 0.6, 0.2), at(0.2, 0.2, 0.6), at(0.45, 0.45, 0.1), at(0.45, 0.1, 0.45), at(0.1, 0.45, 0.45)].sort((x, y) => x - y);
    out[t] = some[3];
  }
  return { wall: out, area };
}

/** Sorts triangles into thin (0), up to twice that (1) and the rest (2), and says
 * how much of the surface is thin. Specks smaller across than the limit are
 * noise in a crease more often than a wall, so they don't count as thin. */
export function bands(f, nv, { wall, area }, least) {
  const n = wall.length;
  const band = new Uint8Array(n);
  const low = [];
  for (let t = 0; t < n; t++) { band[t] = wall[t] < least ? 0 : wall[t] < 2 * least ? 1 : 2; if (!band[t]) low.push(t); }
  const parts = shells(keepFaces(f, (t) => !band[t]), nv);
  const size = new Float64Array(parts.n);
  low.forEach((t, i) => { size[parts.of[i]] += area[t]; });
  let thin = 0;
  low.forEach((t, i) => { if (size[parts.of[i]] < least * least) band[t] = 1; else thin += area[t]; });
  return { band, thin: thin / (area.reduce((s, x) => s + x, 0) || 1) };
}
