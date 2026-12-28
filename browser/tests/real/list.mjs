import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const scans = JSON.parse(readFileSync(new URL('scans.json', import.meta.url)));
// Never tune against these. They're for an honest check now and then, and lose
// their worth once someone has fixed the engine to suit them.
export const fresh = JSON.parse(readFileSync(new URL('fresh.json', import.meta.url)));
export const fileOf = (scan, f) => fileURLToPath(new URL(`files/${scan.id}-${f.name.replaceAll(' ', '_')}`, import.meta.url));
