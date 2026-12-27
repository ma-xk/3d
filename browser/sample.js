// A made-up scan with the usual problems: noise, gaps, a missing base, specks and a stray flap.
export function sample() {
  const rows = 260;
  const around = 420;
  const v = [];
  const f = [];
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const outline = (t) => { // a vase: height 0 to 1
    const belly = 24 + 13 * Math.sin(2.7 * t + 0.35) - 15 * t * t + 9 * Math.pow(Math.max(0, t - 0.72) / 0.28, 2);
    return belly;
  };
  for (let i = 0; i < rows; i++) {
    const t = i / (rows - 1);
    for (let j = 0; j < around; j++) {
      const a = (2 * Math.PI * j) / around;
      const r = outline(t) + 1.7 * Math.sin(12 * a + 7 * t) * Math.sin(Math.PI * t) + 0.09 * (random() - 0.5);
      v.push(r * Math.cos(a), r * Math.sin(a), 95 * t);
    }
  }
  // Close the top with a sunken lid, so the only big opening is the base.
  const top = (rows - 1) * around;
  let ring = Array.from({ length: around }, (_, j) => top + j);
  for (let k = 1; k <= 30; k++) {
    const next = [];
    for (let j = 0; j < around; j++) { const b = 3 * (top + j); const s = 1 - k / 31; next.push(v.length / 3); v.push(v[b] * s, v[b + 1] * s, 95 - 9 * Math.sin(Math.min(1, k / 9) * Math.PI / 2) + 0.05 * random()); }
    for (let j = 0; j < around; j++) { const m = (j + 1) % around; f.push(ring[j], ring[m], next[m], ring[j], next[m], next[j]); }
    ring = next;
  }
  const middle = v.length / 3;
  v.push(0, 0, 86);
  for (let j = 0; j < around; j++) f.push(ring[j], ring[(j + 1) % around], middle);
  for (let i = 0; i < rows - 1; i++) for (let j = 0; j < around; j++) { const m = (j + 1) % around; const a = i * around; f.push(a + j, a + m, a + around + m, a + j, a + around + m, a + around + j); }
  const gaps = [[0.55, 4.4, 4.2], [0.3, 5.2, 2.4], [0.72, 5.0, 1.6], [0.42, 3.9, 1.1], [0.2, 4.5, 3.1], [0.62, 1.2, 5]].map(([t, a, r]) => [outline(t) * Math.cos(a), outline(t) * Math.sin(a), 95 * t, r]);
  const kept = [];
  for (let i = 0; i < f.length; i += 3) {
    const [x, y, z] = [0, 1, 2].map((k) => (v[3 * f[i] + k] + v[3 * f[i + 1] + k] + v[3 * f[i + 2] + k]) / 3);
    if (gaps.some(([a, b, c, r]) => Math.hypot(x - a, y - b, z - c) < r * (0.85 + 0.3 * Math.sin(5 * Math.atan2(z - c, y - b))))) continue;
    kept.push(f[i], f[i + 1], f[i + 2]);
  }
  for (let s = 0; s < 9; s++) { // floating specks
    const at = v.length / 3;
    const a = 6.28 * random();
    const [x, y, z] = [46 * Math.cos(a), 46 * Math.sin(a), 90 * random()];
    v.push(x, y, z, x + 1.4, y, z, x, y + 1.4, z, x, y, z + 1.4);
    kept.push(at, at + 2, at + 1, at, at + 1, at + 3, at + 1, at + 2, at + 3, at, at + 3, at + 2);
  }
  const bytes = new Uint8Array(84 + (50 * kept.length) / 3);
  const view = new DataView(bytes.buffer);
  view.setUint32(80, kept.length / 3, true);
  kept.forEach((a, i) => { for (let k = 0; k < 3; k++) view.setFloat32(84 + 50 * Math.floor(i / 3) + 12 + 12 * (i % 3) + 4 * k, v[3 * a + k], true); });
  return bytes;
}
