import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** House rules for every friend room, set by the owner in the admin panel and kept across restarts. */
const dir = fileURLToPath(new URL('../../data/', import.meta.url)), file = `${dir}rules.json`;
const load = () => { try { return (JSON.parse(readFileSync(file, 'utf8')) as { randomCars?: unknown }).randomCars !== false; } catch { return true; } };
let random = load();
const rooms = new Set<() => void>();

/** Whether friend rooms deal random cars. On unless the owner turned it off. */
export const randomCars = () => random;
export function setRandomCars(on: boolean) {
  if (on === random) return;
  random = on;
  try { mkdirSync(dir, { recursive: true }); writeFileSync(file, JSON.stringify({ randomCars: on })); } catch { /* disk full: it still holds until the restart */ }
  rooms.forEach((tell) => tell());
}
/** Calls back when the owner changes a rule. Returns the way out. */
export function onRules(tell: () => void) { rooms.add(tell); return () => { rooms.delete(tell); }; }
