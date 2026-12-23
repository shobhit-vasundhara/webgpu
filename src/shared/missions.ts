import { DT, TICK_RATE } from './constants';
import { DriftMeter } from './drift-meter';
import { gapBetween } from './party';
import type { RaceSim, SimCar } from './sim';

/** Secret mission: an ordinary race in which everybody also has one hidden job. */
export type MissionKind = 'place' | 'behind' | 'bump' | 'clean' | 'dry' | 'drift' | 'pads' | 'spin' | 'tail' | 'last' | 'pass' | 'jump' | 'lead';
export interface Mission { kind: MissionKind; need: number; /** Car it is about, -1 for none. */ target: number }

/** What a mission did for its owner, and what a right guess about somebody else's is worth. */
export const MISSION_POINTS = 8, GUESS_POINTS = 2;
/** Seconds to guess once the race is over. */
export const GUESS_TIME = 20;

const NTH = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'];
/** The mission in words. `name` gives the driver of a car. */
export function missionText(m: Mission, name: (id: number) => string): string {
  switch (m.kind) {
    case 'place': return `Finish exactly ${NTH[m.need]}`;
    case 'behind': return `Finish right behind ${name(m.target)}`;
    case 'bump': return `Bump the same car ${m.need} times`;
    case 'clean': return 'Never touch another car';
    case 'dry': return 'Never use nitro';
    case 'drift': return `Score ${m.need.toLocaleString('en')} drift points`;
    case 'pads': return `Drive over ${m.need} boost pads`;
    case 'spin': return 'Knock a rival out with your spin';
    case 'tail': return `Follow close behind a car for ${m.need} seconds in total`;
    case 'last': return `Spend ${m.need} seconds in last place`;
    case 'pass': return `Overtake ${m.need} times`;
    case 'jump': return `Jump ${m.need} times`;
    case 'lead': return `Lead the race for ${m.need} seconds`;
  }
}
/** Missions with a count that grows, as against those only the finish can settle or a single slip can spoil. */
const COUNTED = new Set<MissionKind>(['bump', 'drift', 'pads', 'spin', 'tail', 'last', 'pass', 'jump', 'lead']);

interface Log { bumps: Map<number, number>; near: Map<number, boolean>; touched: boolean; nitro: boolean; drift: DriftMeter; pads: number; item: number; spins: number; tail: number; last: number; passes: number; place: number; placeAt: number; jumps: number; air: number; lead: number; knocks: Map<number, number>; done: boolean }
const newLog = (): Log => ({ bumps: new Map(), near: new Map(), touched: false, nitro: false, drift: new DriftMeter(), pads: 0, item: -1, spins: 0, tail: 0, last: 0, passes: 0, place: 0, placeAt: 0, jumps: 0, air: 0, lead: 0, knocks: new Map(), done: false });

/** Deals the missions, watches every car, and says at the end who managed theirs. Lives with the referee: on the server in a
 *  room, so that nobody's browser ever holds anyone else's mission before the race is over. */
export class MissionBook {
  readonly given = new Map<number, Mission>(); private log = new Map<number, Log>(); private choices = new Map<number, Mission[]>();

  constructor(sim: RaceSim, ids: number[], private random: () => number = Math.random) {
    const deck = this.deck(sim, ids), used = new Set<MissionKind>();
    for (const id of ids) {
      const can = deck.filter((k) => !used.has(k)), kind = this.pick(can.length ? can : deck); used.add(kind);
      this.given.set(id, this.make(sim, kind, id, ids)); this.log.set(id, newLog());
    }
    // Three to choose from when guessing: the real one and two others, in an order that gives nothing away.
    for (const id of ids) {
      const mine = this.given.get(id)!, rest = deck.filter((k) => k !== mine.kind), list = [mine];
      while (list.length < 3 && rest.length) list.push(this.make(sim, rest.splice(Math.floor(this.random() * rest.length), 1)[0], id, ids));
      for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(this.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
      this.choices.set(id, list);
    }
  }
  private pick<T>(l: T[]): T { return l[Math.floor(this.random() * l.length) % l.length]; }
  /** Only what this track, these rules and this many cars make possible. */
  private deck(sim: RaceSim, ids: number[]): MissionKind[] {
    const n = ids.length, items = sim.track.items, pads = sim.rules.items && items.filter((i) => i.kind === 'pad').length * sim.laps >= 5, ramps = items.filter((i) => i.kind === 'ramp').length * sim.laps >= 3, out: MissionKind[] = ['place', 'dry', 'drift', 'last', 'lead'];
    if (n > 2) out.push('behind', 'pass'); if (pads) out.push('pads'); if (ramps) out.push('jump'); if (n > 1) out.push('tail'); if (sim.rules.contact && n > 1) out.push('bump', 'clean', 'spin'); return out;
  }
  private make(sim: RaceSim, kind: MissionKind, id: number, ids: number[]): Mission {
    const km = sim.track.length * sim.laps / 1000, others = ids.filter((x) => x !== id), at = (need: number, target = -1): Mission => ({ kind, need, target });
    switch (kind) {
      case 'place': return at(2 + Math.floor(this.random() * Math.max(1, Math.min(ids.length, 4) - 1)));
      case 'behind': return at(1, this.pick(others));
      case 'bump': return at(3);
      case 'drift': return at(Math.min(6000, Math.max(800, Math.round(km * 3.2) * 100)));
      case 'pads': return at(Math.min(6, 3 + Math.floor(km / 5)));
      case 'tail': return at(Math.min(20, Math.max(8, Math.round(km * 2))));
      case 'last': return at(Math.min(25, Math.max(10, Math.round(km * 2.5))));
      case 'pass': return at(Math.min(6, 3 + Math.floor(km / 6)));
      case 'jump': return at(Math.min(6, 2 + Math.floor(km / 5)));
      case 'lead': return at(Math.min(30, Math.max(10, Math.round(km * 3))));
      default: return at(1);
    }
  }
  /** What a guesser gets to choose from, for every car but their own. */
  options(id: number): [number, Mission[]][] { return [...this.choices].filter(([k]) => k !== id); }

  /** Call after every tick. A car that has finished is no longer watched. */
  step(sim: RaceSim) {
    if (sim.tick < sim.startTick) return;
    const rank = sim.ranking().filter((c) => c.active), age = sim.tick - sim.startTick, early = age < 12 * TICK_RATE;
    rank.forEach((c, i) => {
      const l = this.log.get(c.id); if (!l || l.done) return;
      if (c.progress.finish) { l.drift.bank(); l.done = true; return; }
      const st = c.state, place = i + 1;
      l.nitro ||= !!st.boosting; l.drift.update(c, DT);
      if (st.item !== l.item) { l.item = st.item; if (sim.track.items.find((x) => x.group === st.item)?.kind === 'pad') l.pads++; }
      if (st.air > 0) l.air = st.air; else { if (l.air > 0.35) l.jumps++; l.air = 0; }
      if (!early) { if (place === 1) l.lead += DT; if (place === rank.length && rank.length > 1) l.last += DT; }
      // A place has to be held for a moment: two cars level with each other would otherwise swap it many times a second.
      if (place !== l.place) { if (!l.place || early) { l.place = place; l.placeAt = sim.tick; } else if (sim.tick - l.placeAt > TICK_RATE * 0.8) { if (place < l.place) l.passes += l.place - place; l.place = place; l.placeAt = sim.tick; } } else l.placeAt = sim.tick;
      const ahead = rank[i - 1]; if (ahead && !ahead.progress.finish) { const d = sim.distance(ahead) - sim.distance(c); if (d > 3 && d < 22 && c.tel.speed > 12) l.tail += DT; }
    });
    for (let i = 0; i < rank.length; i++) for (let j = i + 1; j < rank.length; j++) this.touch(rank[i], rank[j]);
    for (const c of rank) if (c.knocked.by >= 0) { const l = this.log.get(c.knocked.by), was = l?.knocks.get(c.id) ?? -999; if (l && !l.done && c.knocked.tick - was > 120) { l.knocks.set(c.id, c.knocked.tick); l.spins++; } }
  }
  private touch(a: SimCar, b: SimCar) {
    const la = this.log.get(a.id), lb = this.log.get(b.id); if (!la || !lb) return;
    const gap = a.ghost || b.ghost ? 9 : gapBetween(a, b), was = la.near.get(b.id) ?? false;
    // Counted once per meeting: the cars have to part by a car's width before the next one.
    if (!was && gap < 0.12) { la.near.set(b.id, true); for (const [l, o] of [[la, b.id], [lb, a.id]] as const) if (!l.done) { l.touched = true; l.bumps.set(o, (l.bumps.get(o) ?? 0) + 1); } } else if (was && gap > 1.4) la.near.set(b.id, false);
  }

  /** How far along a mission is, in the unit it counts in. */
  have(sim: RaceSim, id: number): number {
    const m = this.given.get(id), l = this.log.get(id); if (!m || !l) return 0;
    switch (m.kind) {
      case 'bump': return Math.max(0, ...l.bumps.values());
      case 'drift': return Math.round(l.drift.total);
      case 'pads': return l.pads; case 'spin': return l.spins; case 'pass': return l.passes; case 'jump': return l.jumps;
      case 'tail': return Math.floor(l.tail); case 'last': return Math.floor(l.last); case 'lead': return Math.floor(l.lead);
      case 'clean': return l.touched ? 1 : 0; case 'dry': return l.nitro ? 1 : 0;
      default: return sim.ranking().findIndex((c) => c.id === id) + 1;
    }
  }
  /** The verdict once the race is over. What only a finish can prove counts for nobody who never got there. */
  done(sim: RaceSim, id: number): boolean { const m = this.given.get(id); return !!m && this.ok(sim, id) && (COUNTED.has(m.kind) || !!sim.cars.find((c) => c.id === id)?.progress.finish); }
  /** Whether it stands as things are now. */
  ok(sim: RaceSim, id: number): boolean {
    const m = this.given.get(id); if (!m) return false; const n = this.have(sim, id);
    if (COUNTED.has(m.kind)) return n >= m.need;
    if (m.kind === 'clean' || m.kind === 'dry') return !n;
    if (m.kind === 'place') return n === m.need;
    const rank = sim.ranking(), at = rank.findIndex((c) => c.id === m.target); return at >= 0 && n === at + 2;
  }
}

/** The line under a mission while racing. */
export function missionProgress(m: Mission, have: number, ok: boolean): string {
  if (COUNTED.has(m.kind)) return ok ? 'Done' : `${Math.min(have, m.need).toLocaleString('en')} / ${m.need.toLocaleString('en')}`;
  if (m.kind === 'clean') return ok ? 'Clean so far' : 'You touched a car';
  if (m.kind === 'dry') return ok ? 'Dry so far' : 'You used nitro';
  return `You are ${NTH[have] ?? 'racing'}`;
}
/** What everyone sees once the guessing is over. */
export interface Reveal { slot: number; mission: Mission; ok: boolean; /** Place in the race itself, 0 for not finished. */ road: number; right: number }
export const missionScore = (r: Reveal, road: number) => road + (r.ok ? MISSION_POINTS : 0) + r.right * GUESS_POINTS;
