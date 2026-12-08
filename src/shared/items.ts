import type { Track } from './track';

export type ItemKind = 'pad' | 'nitro' | 'ramp';
/** Things on the road. Every driver can use every item, so nobody is robbed by lag; `group` is one row of canisters. */
export interface Item { kind: ItemKind; s: number; lat: number; group: number }
export const RAMP = { length: 14, height: 0.66, half: 3.1 };
export const SURGE_TIME = 1.15, CANISTER = 0.34;

/** Places items from the shape of the road. Pure, so client and server always agree. */
export function buildItems(t: Track): Item[] {
  const n = t.count, L = t.length, hw = t.def.halfWidth, out: Item[] = [];
  const bend = (from: number, to: number) => { let m = 0; for (let s = from; s <= to; s += t.step) m = Math.max(m, Math.abs(t.curvature[((Math.round(s / t.step) % n) + n) % n])); return m; };
  const open = (from: number, to: number) => { for (let s = from; s <= to; s += 12) if (['tunnel', 'bridge'].includes(t.kindAt(s / L) ?? '')) return false; return true; };
  // Ramps want a straight run-up and a long straight landing.
  const spots: [number, number][] = [];
  for (let s = 260; s < L - 330; s += 12) if (open(s - 20, s + 160)) spots.push([bend(s - 45, s + 135), s]);
  const ramps: number[] = [];
  for (const [b, s] of spots.sort((a, c) => a[0] - c[0])) if (b < 0.0052 && ramps.length < 3 && ramps.every((r) => Math.abs(r - s) > L / 5)) ramps.push(s);
  let group = 0, flip = 1;
  for (const s of ramps) { out.push({ kind: 'ramp', s, lat: (flip *= -1) * (hw - RAMP.half - 1), group: group++ }); out.push({ kind: 'nitro', s: s + 46, lat: flip * (hw - RAMP.half - 1), group: group++ }); }
  let k = 0;
  for (let s = 150; s < L - 100; s += 125) {
    if (ramps.some((r) => s > r - 45 && s < r + 115)) continue;
    if (bend(s - 5, s + 45) < 0.005 && k++ % 2 === 0) out.push({ kind: 'pad', s, lat: (flip *= -1) * hw * 0.45, group: group++ });
    else { for (const lat of [-0.55, 0, 0.55]) out.push({ kind: 'nitro', s, lat: lat * hw, group }); group++; }
  }
  return out;
}
