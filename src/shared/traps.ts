import { DT, TICK_RATE } from './constants';
import { clamp } from './math';
import { RAMP } from './items';
import type { SimCar } from './sim';
import type { Track } from './track';
import { OUT_TIME } from './vehicle';

/** Things a player who is out of a party game can put on the road. 0 oil, 1 cones, 2 a shortcut sign that leads nowhere. */
export type TrapKind = 0 | 1 | 2;
export const TRAP_INFO: readonly { name: string; text: string; half: number }[] = [
  { name: 'Oil', text: 'Spins a car round', half: 1.7 },
  { name: 'Cones', text: 'Slows a car down', half: 2.1 },
  { name: 'Fake shortcut', text: 'A board that is no shortcut', half: 1.5 },
];
export interface Trap {
  id: number; kind: TrapKind;
  /** Metres along the lap and to the left of the middle. */
  s: number; lat: number;
  /** Tick it appeared, and the car whose driver put it there. */
  at: number; by: number;
  /** Tick of the last car that drove into it, 0 for none, and which car. Oil stays; cones and boards are gone after one. */
  hit: number; who: number;
}
/** Ticks a trap stays, and that a player waits before the next one. */
export const TRAP_LIFE = 20 * TICK_RATE, TRAP_REST = 6 * TICK_RATE;
export const TRAP_MAX = 10;
/** Ticks before a new trap catches anybody, so that none appears under a car that is already there. */
export const TRAP_ARM = 36;

export const trapLive = (t: Trap, tick: number) => tick >= t.at && tick < t.at + TRAP_LIFE && !(t.hit && t.kind && tick > t.hit);

/** Where a trap lands ahead of a car: far enough to be seen and steered round, never on top of a kicker. */
export function trapSpot(track: Track, c: SimCar): { s: number; lat: number } {
  const L = track.length; let s = (c.progress.s + clamp(Math.abs(c.tel.speed) * 1.75, 42, 105)) % L;
  for (const it of track.items) if (it.kind === 'ramp') { let d = s - it.s; if (d > L / 2) d -= L; if (d > -5 && d < RAMP.length + 14) s = (it.s + RAMP.length + 16) % L; }
  const lim = track.def.halfWidth - 1.6; return { s, lat: clamp(c.tel.lateral, -lim, lim) };
}

/** Runs inside every tick of the simulation, on the server and in every prediction, so that all agree on who was caught. */
export function springTraps(traps: Trap[], cars: SimCar[], track: Track, tick: number) {
  const L = track.length;
  for (const t of traps) for (const c of cars) {
    if (!trapLive(t, tick) || tick < t.at + TRAP_ARM) break;
    if (!c.active || c.benched || c.state.air > 0.05 || c.tel.road >= 0) continue;
    let d = Math.abs(c.progress.s - t.s); if (d > L / 2) d = L - d;
    if (d > 1.6 + Math.abs(c.tel.speed) * DT || Math.abs(c.tel.lateral - t.lat) > TRAP_INFO[t.kind].half + 0.75) continue;
    if (t.kind === 0) {
      if (c.state.guard > 0 || c.state.spin) continue;
      Object.assign(c.state, { spin: (t.id % 2 ? 1 : -1) * OUT_TIME, out: 1, gift: 0, drift: 0, boosting: 0, surge: 0 });
    } else {
      const v = c.body.linvel(), k = t.kind === 1 ? 0.78 : 0.68; c.body.setLinvel({ x: v.x * k, y: v.y, z: v.z * k }, true);
      Object.assign(c.state, { boosting: 0, surge: 0 }); c.tel.impact = Math.max(c.tel.impact, 0.45);
    }
    t.hit = tick; t.who = c.id;
  }
}

/** Compact form for the room state. */
export const packTraps = (list: Trap[]) => JSON.stringify(list.map((t) => [t.id, t.kind, +t.s.toFixed(1), +t.lat.toFixed(2), t.at, t.by, t.hit, t.who]));
/** Updates a client's list in place from the server's: a hit the client only predicted, and the server never saw, is taken back after a second. */
export function unpackTraps(json: string, into: Trap[], tick: number) {
  const rows: number[][] = json ? JSON.parse(json) : [], old = new Map(into.map((t) => [t.id, t])); into.length = 0;
  for (const [id, kind, s, lat, at, by, hit, who] of rows) {
    const t = old.get(id) ?? { id, kind: kind as TrapKind, s, lat, at, by, hit, who };
    if (hit) { t.hit = hit; t.who = who; } else if (t.hit && tick - t.hit > 60) t.hit = 0;
    into.push(t);
  }
}
