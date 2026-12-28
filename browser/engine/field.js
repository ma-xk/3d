// A grid of distances to a surface, and the surface at any depth inside it.
import { bounds } from './mesh.js';

/** The nearest point to p on a triangle (Ericson, Real-Time Collision Detection 5.1.5). */
export function nearest(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz, out) {
  const ux = bx - ax, uy = by - ay, uz = bz - az, wx = cx - ax, wy = cy - ay, wz = cz - az;
  const put = (s, t) => { out[0] = ax + s * ux + t * wx; out[1] = ay + s * uy + t * wy; out[2] = az + s * uz + t * wz; return (px - out[0]) ** 2 + (py - out[1]) ** 2 + (pz - out[2]) ** 2; };
  const d1 = ux * (px - ax) + uy * (py - ay) + uz * (pz - az), d2 = wx * (px - ax) + wy * (py - ay) + wz * (pz - az);
  if (d1 <= 0 && d2 <= 0) return put(0, 0);
  const d3 = ux * (px - bx) + uy * (py - by) + uz * (pz - bz), d4 = wx * (px - bx) + wy * (py - by) + wz * (pz - bz);
  if (d3 >= 0 && d4 <= d3) return put(1, 0);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return put(d1 / (d1 - d3 || 1), 0);
  const d5 = ux * (px - cx) + uy * (py - cy) + uz * (pz - cz), d6 = wx * (px - cx) + wy * (py - cy) + wz * (pz - cz);
  if (d6 >= 0 && d5 <= d6) return put(0, 1);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return put(0, d2 / (d2 - d6 || 1));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + (d5 - d6) || 1); return put(1 - w, w); }
  const s = va + vb + vc || 1;
  return put(vb / s, vc / s);
}

/** Distances from the points of a grid to a closed surface: below zero inside,
 * above zero outside. The grid has at most `most` points. Within a cell of the
 * surface they are exact. Further off they may be up to a quarter of a cell too
 * large, and never too small. With `folds`, pockets that are inside out where the
 * surface passes through itself count as inside too. `part`, { lo, size }, keeps the
 * grid to one place, though the whole surface still says what is inside. */
export function distances(v, f, cell, { most = 9e6, pad = 2, folds = false, part = null } = {}) {
  const { lo, size } = part || bounds(v, f);
  const fit = (c) => size.map((s) => Math.ceil(s / c) + 2 * pad + 1);
  while (fit(cell).reduce((a, b) => a * b, 1) > most) cell *= 1.03;
  const dim = fit(cell);
  // Off the round numbers, so flat sides don't fall exactly on the grid.
  const from = lo.map((x, k) => x - (pad + [0.137, 0.241, 0.193][k]) * cell);
  const [nx, ny, nz] = dim;
  const n = nx * ny * nz;
  const near = [new Float32Array(n), new Float32Array(n), new Float32Array(n)]; // the closest point of the surface
  const d2 = new Float32Array(n).fill(Infinity);
  const out = [0, 0, 0];
  const inside = new Int8Array(n);

  // Next to the surface: straight from the triangles, big ones in pieces.
  const lay = (ax, ay, az, bx, by, bz, cx, cy, cz) => {
    const long = Math.max(Math.abs(ax - bx), Math.abs(ay - by), Math.abs(az - bz), Math.abs(bx - cx), Math.abs(by - cy), Math.abs(bz - cz), Math.abs(cx - ax), Math.abs(cy - ay), Math.abs(cz - az));
    if (long > 6 * cell) {
      const px = (ax + bx) / 2, py = (ay + by) / 2, pz = (az + bz) / 2, qx = (bx + cx) / 2, qy = (by + cy) / 2, qz = (bz + cz) / 2, rx = (cx + ax) / 2, ry = (cy + ay) / 2, rz = (cz + az) / 2;
      lay(ax, ay, az, px, py, pz, rx, ry, rz); lay(px, py, pz, bx, by, bz, qx, qy, qz); lay(rx, ry, rz, qx, qy, qz, cx, cy, cz); lay(px, py, pz, qx, qy, qz, rx, ry, rz);
      return;
    }
    const x0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - from[0]) / cell - 1)), x1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - from[0]) / cell + 1));
    const y0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - from[1]) / cell - 1)), y1 = Math.min(ny - 1, Math.floor((Math.max(ay, by, cy) - from[1]) / cell + 1));
    const z0 = Math.max(0, Math.ceil((Math.min(az, bz, cz) - from[2]) / cell - 1)), z1 = Math.min(nz - 1, Math.floor((Math.max(az, bz, cz) - from[2]) / cell + 1));
    for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = x + nx * (y + ny * z);
      const d = nearest(from[0] + x * cell, from[1] + y * cell, from[2] + z * cell, ax, ay, az, bx, by, bz, cx, cy, cz, out);
      if (d < d2[i]) { d2[i] = d; near[0][i] = out[0]; near[1][i] = out[1]; near[2][i] = out[2]; }
    }
  };
  const turns = new Map(); // where each row along x goes in or out
  for (let t = 0; t < f.length; t += 3) {
    const a = 3 * f[t], b = 3 * f[t + 1], c = 3 * f[t + 2];
    lay(v[a], v[a + 1], v[a + 2], v[b], v[b + 1], v[b + 2], v[c], v[c + 1], v[c + 2]);
    const y0 = Math.max(0, Math.ceil((Math.min(v[a + 1], v[b + 1], v[c + 1]) - from[1]) / cell)), y1 = Math.min(ny - 1, Math.floor((Math.max(v[a + 1], v[b + 1], v[c + 1]) - from[1]) / cell));
    const z0 = Math.max(0, Math.ceil((Math.min(v[a + 2], v[b + 2], v[c + 2]) - from[2]) / cell)), z1 = Math.min(nz - 1, Math.floor((Math.max(v[a + 2], v[b + 2], v[c + 2]) - from[2]) / cell));
    for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) {
      const [Y, Z] = [from[1] + y * cell, from[2] + z * cell];
      // Which side of an edge the row is on, worked out the same way for both triangles that share it.
      const edge = (p, q) => { const l = v[p + 1] < v[q + 1] || (v[p + 1] === v[q + 1] && v[p + 2] < v[q + 2]); const [i, j] = l ? [p, q] : [q, p]; const s = (v[j + 1] - v[i + 1]) * (Z - v[i + 2]) - (v[j + 2] - v[i + 2]) * (Y - v[i + 1]); return l ? s : -s; };
      const wa = edge(b, c), wb = edge(c, a), wc = edge(a, b);
      const up = wa > 0 && wb > 0 && wc > 0;
      if (!up && !(wa < 0 && wb < 0 && wc < 0)) continue;
      const X = (wa * v[a] + wb * v[b] + wc * v[c]) / (wa + wb + wc);
      const row = y + ny * z;
      if (!turns.has(row)) turns.set(row, []);
      turns.get(row).push([(X - from[0]) / cell, up ? -1 : 1]);
    }
  }
  for (const [row, list] of turns) {
    list.sort((p, q) => p[0] - q[0]);
    let deep = 0;
    for (let k = 0; k + 1 < list.length; k++) { deep += list[k][1]; if (folds ? deep : deep > 0) for (let x = Math.ceil(list[k][0]); x <= Math.min(nx - 1, Math.floor(list[k + 1][0])); x++) if (x >= 0) inside[x + nx * row] = 1; }
  }

  // Further off: each point tries its neighbours' closest points, in sweeps both ways along each axis.
  const step = [1, nx, nx * ny];
  for (let turn = 0; turn < 2; turn++) for (let way = 0; way < 8; way++) {
    const [sx, sy, sz] = [way & 1 ? -1 : 1, way & 2 ? -1 : 1, way & 4 ? -1 : 1];
    for (let zi = 0; zi < nz; zi++) {
      const z = sz > 0 ? zi : nz - 1 - zi;
      const pz = from[2] + z * cell;
      for (let yi = 0; yi < ny; yi++) {
        const y = sy > 0 ? yi : ny - 1 - yi;
        const py = from[1] + y * cell;
        for (let xi = 0; xi < nx; xi++) {
          const x = sx > 0 ? xi : nx - 1 - xi;
          const i = x + nx * (y + ny * z);
          const px = from[0] + x * cell;
          for (let k = 0; k < 3; k++) {
            if ((k === 0 ? xi : k === 1 ? yi : zi) === 0) continue;
            const j = i - step[k] * (k === 0 ? sx : k === 1 ? sy : sz);
            if (d2[j] === Infinity) continue;
            const qx = near[0][j], qy = near[1][j], qz = near[2][j];
            const d = (px - qx) ** 2 + (py - qy) ** 2 + (pz - qz) ** 2;
            if (d < d2[i]) { d2[i] = d; near[0][i] = qx; near[1][i] = qy; near[2][i] = qz; }
          }
        }
      }
    }
  }
  const d = d2;
  for (let i = 0; i < n; i++) d[i] = inside[i] ? -Math.sqrt(d[i]) : Math.sqrt(d[i]);
  return { d, dim, from, cell, near };
}

/** The surface where the grid's values reach `level`, facing the higher side.
 * One point per cell the surface passes through, in the middle of where it crosses.
 * Where a value is NaN nothing is known, and the surface stops. */
export function surface({ d, dim, from, cell }, level) {
  const [nx, ny, nz] = dim;
  const at = new Int32Array(nx * ny * nz).fill(-1);
  const v = [];
  const f = [];
  const corner = [0, 1, nx, nx + 1, nx * ny, nx * ny + 1, nx * ny + nx, nx * ny + nx + 1];
  const pairs = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let z = 0; z + 1 < nz; z++) for (let y = 0; y + 1 < ny; y++) for (let x = 0; x + 1 < nx; x++) {
    const i = x + nx * (y + ny * z);
    let [low, high] = [0, 0];
    for (let c = 0; c < 8; c++) { const e = d[i + corner[c]]; if (e < level) low++; else if (e >= level) high++; }
    if (!low || !high || low + high < 8) continue;
    let [px, py, pz, n] = [0, 0, 0, 0];
    for (const [a, b] of pairs) {
      const p = d[i + corner[a]] - level, q = d[i + corner[b]] - level;
      if (p < 0 === q < 0) continue;
      const s = p / (p - q);
      px += (a & 1) + s * ((b & 1) - (a & 1)); py += ((a >> 1) & 1) + s * (((b >> 1) & 1) - ((a >> 1) & 1)); pz += (a >> 2) + s * ((b >> 2) - (a >> 2));
      n++;
    }
    at[i] = v.length / 3;
    v.push(from[0] + cell * (x + px / n), from[1] + cell * (y + py / n), from[2] + cell * (z + pz / n));
  }
  const step = [1, nx, nx * ny];
  for (let z = 1; z + 1 < nz; z++) for (let y = 1; y + 1 < ny; y++) for (let x = 1; x + 1 < nx; x++) {
    const i = x + nx * (y + ny * z);
    for (let k = 0; k < 3; k++) {
      const [p, q] = [d[i] < level, d[i + step[k]] < level];
      if (p === q) continue;
      const [u, w] = [step[(k + 1) % 3], step[(k + 2) % 3]];
      const c = [at[i - u - w], at[i - w], at[i], at[i - u]];
      if (c[0] < 0 || c[1] < 0 || c[2] < 0 || c[3] < 0) continue;
      if (!p) c.reverse();
      f.push(c[0], c[1], c[2], c[0], c[2], c[3]);
    }
  }
  return { v: Float64Array.from(v), f: Uint32Array.from(f) };
}
