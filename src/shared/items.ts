import type { Track } from './track';

export type ItemKind = 'pad' | 'nitro' | 'ramp';
/** Things on the road. Every driver can use every item, so nobody is robbed by lag; `group` is one row of canisters. */
export interface Item { kind: ItemKind; s: number; lat: number; group: number }
export const RAMP = { length: 14, height: 0.66, half: 3.1 };
export const SURGE_TIME = 1.15, CANISTER = 0.34;

/** Places items from the shape of the road. Pure, so client and server always agree. */
export function buildItems(t: Track): Item[] {
  if (t.def.items === false) return [];
  const n = t.count, L = t.length, hw = t.def.halfWidth, out: Item[] = [];
  const at = (s: number) => t.curvature[((Math.round(s / t.step) % n) + n) % n]; // + turns left
  const bend = (from: number, to: number) => { let m = 0; for (let s = from; s <= to; s += t.step) m = Math.max(m, Math.abs(at(s))); return m; };
  const open = (from: number, to: number) => { for (let s = from; s <= to; s += 12) if (['tunnel', 'bridge'].includes(t.kindAt(s / L) ?? '')) return false; return true; };
  // Ramps want a straight run-up and a long straight landing.
  const spots: [number, number][] = [];
  // 220 m of open road before the kicker: coming out of a dark tunnel or off a bridge, a player needs time to see
  // it, and a car arriving flat out at it unwarned is launched sideways into the barrier.
  for (let s = 260; s < L - 330; s += 12) if (open(s - 220, s + 160)) spots.push([bend(s - 45, s + 135), s]);
  const ramps: number[] = [];
  for (const [b, s] of spots.sort((a, c) => a[0] - c[0])) if (b < 0.0052 && ramps.length < (t.def.ramps ?? 5) && ramps.every((r) => Math.abs(r - s) > L / 7)) ramps.push(s);
  let group = 0, flip = 1;
  for (const s of ramps) { out.push({ kind: 'ramp', s, lat: (flip *= -1) * (hw - RAMP.half - 1), group: group++ }); out.push({ kind: 'nitro', s: s + 46, lat: flip * (hw - RAMP.half - 1), group: group++ }); }
  // Pads reward a clean straight; apex canisters reward a tight, committed line through the bend. A
  // third of eligible spots sit out, so pickups still feel like a find and not wallpaper, but closer
  // spacing than before means meaningfully more of the track has something worth fighting for.
  let kPad = 0, kApex = 0;
  for (let s = 150; s < L - 100; s += 130) {
    if (ramps.some((r) => s > r - 45 && s < r + 115)) continue;
    const b = bend(s - 5, s + 45);
    // A pad's shove lasts well over a second: never fire one into a tunnel or with a real bend inside its reach.
    if (b < 0.005 && (bend(s, s + 90) > 0.018 || t.kindAt(s / L) === 'tunnel' || t.kindAt((s + 80) / L) === 'tunnel')) continue;
    if (b < 0.005) { const every = t.def.padEvery ?? 3; if (every === 1 || kPad++ % every !== 0) out.push({ kind: 'pad', s, lat: (flip *= -1) * hw * 0.45, group: group++ }); }
    else if (kApex++ % 3 !== 0) {
      const side = at(s + 20) > 0 ? 1 : -1; // hugs the inside of the turn, where the racing line clips the apex
      out.push({ kind: 'nitro', s, lat: side * hw * 0.72, group: group++ });
    }
  }
  return out;
}
