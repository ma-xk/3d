// What different ways of printing need, and whether a model fits on a printer.

/** Starting points, not rules: every printer and material has its own guide.
 * thin: walls under this often fail. thickto: what to thicken them to. wall: how
 * thick to leave the walls of a hollow model. drains, drainwide: the holes to let
 * out what would be trapped. (All but `drains` in mm.) */
export const PROCESSES = {
  filament: { thin: 0.8, thickto: 1.2, wall: 2, drains: 0, drainwide: 4 }, // two and three lines of a 0.4 mm nozzle
  resin: { thin: 0.5, thickto: 1, wall: 2, drains: 2, drainwide: 3.5 },
  powder: { thin: 0.8, thickto: 1, wall: 2, drains: 2, drainwide: 4 },
};

/** Whether a rectangle fits in another when it may be turned any way. (Carver, 1957.) */
function lies(p, q, a, b) {
  [p, q] = [Math.max(p, q), Math.min(p, q)];
  [a, b] = [Math.max(a, b), Math.min(a, b)];
  if (p <= a && q <= b) return 'straight';
  return q <= b && p > a && b * (p * p + q * q) >= 2 * p * q * a + (p * p - q * q) * Math.sqrt(p * p + q * q - a * a) ? 'turned' : '';
}

/** How a model of this size goes on a printer: 'straight', 'turned' (it has to stand
 * at an angle), 'tipped' (only with another side down) or '' if it's too big, and
 * then `by` is what to shrink it to. `slack` lets rounding pass. */
export function fits(size, bed, slack = 0.01) {
  const [x, y, z] = size.map((s) => s - slack);
  const as = z <= bed[2] ? lies(x, y, bed[0], bed[1]) : '';
  if (as) return { how: as, by: 1 };
  if ((x <= bed[2] && lies(y, z, bed[0], bed[1])) || (y <= bed[2] && lies(x, z, bed[0], bed[1]))) return { how: 'tipped', by: 1 };
  const flat = Math.max(Math.min(bed[0] / size[0], bed[1] / size[1]), Math.min(bed[1] / size[0], bed[0] / size[1]));
  return { how: '', by: Math.floor(1000 * Math.min(flat, bed[2] / size[2])) / 1000 };
}
