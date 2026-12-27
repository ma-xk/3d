import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const scans = JSON.parse(readFileSync(new URL('scans.json', import.meta.url)));
export const fileOf = (scan, f) => fileURLToPath(new URL(`files/${scan.id}-${f.name.replaceAll(' ', '_')}`, import.meta.url));
