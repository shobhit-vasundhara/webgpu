import { DT, TICK_RATE } from './constants';
import { BODY } from './cars';
import { rotate, vec } from './math';
import { OUT_TIME } from './vehicle';
import { POINTS, type Entry, type Mode } from './series';
import { MissionBook, type Reveal } from './missions';
import { PaintMap } from './paint';
import type { RaceSim, SimCar } from './sim';
import { packTraps, TRAP_LIFE, TRAP_MAX, TRAP_REST, trapSpot, type Trap, type TrapKind } from './traps';

/** Party modes: games played on the race tracks. One referee runs them all, on the server in a room and in the browser
 *  against bots. A plain race or drift never creates one, and the hooks it uses in RaceSim are off by default. */
export type PartyMode = 'cops' | 'bomb' | 'knockout' | 'team' | 'paint' | 'mission';

export interface ModeInfo {
  name: string; text: string; how: string;
  /** Runs on its own clock instead of laps. */
  timed?: boolean;
  /** Names of side 1 and side 2. */
  sides?: [string, string];
  /** The host's choice of length: seconds, with a label for each. */
  span?: { title: string; options: [number, string][]; usual: number };
}
export const MODE_INFO: Record<Mode, ModeInfo> = {
  race: { name: 'Race', text: 'First over the line wins', how: '' },
  drift: { name: 'Drift battle', text: 'Highest style score wins', how: 'Highest style score wins the round. Laps set how long the battle runs.' },
  cops: { name: 'Cops and Robbers', text: 'Three bumps and busted', timed: true, sides: ['Cops', 'Robbers'],
    how: 'Cops bump a robber three times to bust them, and a busted robber joins the cops. Robbers win if one is still free when time runs out. Any direction is allowed. Engines are levelled, so every car has a chance, and the cops change every game.',
    span: { title: 'Chase', options: [[60, '1 min'], [120, '2 min'], [180, '3 min'], [240, '4 min']], usual: 120 } },
  bomb: { name: 'Hot Bomb', text: 'Pass it on before it blows', timed: true,
    how: 'One car carries a bomb. Touch another car to pass it on. Whoever holds it when the fuse runs out is out, and the rest go again from a rolling start. The last car left wins. Engines are levelled and the carrier is a little faster. Players who are out ride along and put oil, cones and fake signs on the road.',
    span: { title: 'Fuse', options: [[15, '15 s'], [20, '20 s'], [30, '30 s']], usual: 20 } },
  knockout: { name: 'Knockout', text: 'Last place goes out', timed: true,
    how: 'Each time the clock runs out, the car in last place is out. The last one left wins. Players who are out ride along with somebody and put oil, cones and fake signs in front of them.',
    span: { title: 'Knock out every', options: [[20, '20 s'], [30, '30 s'], [45, '45 s']], usual: 30 } },
  team: { name: 'Team race', text: 'Two teams, one table', sides: ['Orange', 'Blue'],
    how: 'Every finisher scores for the team, 10 points for first down to 1. The team with more points wins. With uneven teams, only each side’s best finishers count.' },
  paint: { name: 'Drift painting', text: 'Colour the most road', timed: true,
    how: 'Your tyres paint the road in your colour. Driving leaves a line, drifting floods most of the road, and driving over a rival’s paint makes it yours. Whoever owns the most road when time runs out wins. Any direction is allowed and engines are levelled.',
    span: { title: 'Time', options: [[60, '1 min'], [120, '2 min'], [180, '3 min'], [240, '4 min']], usual: 180 } },
  mission: { name: 'Secret mission', text: 'Everyone has a hidden job',
    how: 'A race in which everyone also gets a secret mission. Places score as usual, a mission done adds 8 points, and at the end you guess what the others were up to: 2 points for each right guess. Most points wins the round.' },
};
export const isParty = (m: string): m is PartyMode => m === 'cops' || m === 'bomb' || m === 'knockout' || m === 'team' || m === 'paint' || m === 'mission';
/** Laps for a race that is not decided by laps: more than anyone can drive. */
export const NO_LAPS = 99;
export const LIVES = 3;

export interface PartyCar {
  /** 0 none, 1 cops or Orange, 2 robbers or Blue. */
  team: number;
  /** Bumps a robber can still take. */
  lives: number;
  /** Tick this car was busted, blown up or knocked out, 0 while it is in. */
  out: number;
  /** Robbers this cop has busted. */
  tags: number;
  /** Pieces of road this car owns (paint). */
  score: number;
}
/** All a player's screen has to know. The server copies it into the room state. */
export interface PartyState {
  mode: PartyMode;
  /** Car with the bomb, -1 for none. */
  holder: number;
  /** Tick the running clock ends: the chase, the fuse, the next knockout, or the pause before a rolling start. */
  due: number;
  /** Tick the game was decided, 0 until then, and the side that won, if there are sides. */
  over: number; won: number;
  cars: Map<number, PartyCar>;
  /** What players who are out have put on the road (bomb, knockout). */
  traps: Trap[];
  /** Who owns which piece of road (paint). */
  paint?: PaintMap;
}
export const newPartyCar = (): PartyCar => ({ team: 0, lives: 0, out: 0, tags: 0, score: 0 });

/** Sides for a game. `wish` is what players asked for (team race only); `turn` moves the cop's badge on every game. */
export function pickSides(mode: PartyMode, ids: number[], turn: number, wish?: Map<number, number>): Map<number, number> {
  const out = new Map<number, number>(), list = [...ids].sort((a, b) => a - b), n = list.length;
  if (mode === 'cops') { const cops = Math.max(1, Math.round(n / 3)); list.forEach((_, k) => out.set(list[(k + turn) % n], k < cops && n > 1 ? 1 : 2)); return out; }
  if (mode !== 'team') { for (const id of list) out.set(id, 0); return out; }
  const free: number[] = []; let a = 0, b = 0;
  for (const id of list) { const w = wish?.get(id) ?? 0; if (w === 1) { out.set(id, 1); a++; } else if (w === 2) { out.set(id, 2); b++; } else free.push(id); }
  for (const id of free) if (a <= b) { out.set(id, 1); a++; } else { out.set(id, 2); b++; }
  // Everyone on one side is no contest: half of them move over.
  if (n > 1 && (!a || !b)) list.forEach((id, k) => out.set(id, k % 2 ? 2 : 1));
  return out;
}
/** Empty grid boxes, 7.5 m each, between the robbers and the cops behind them. */
const HEAD_START = 9;
/** Grid box for each car, in the order given: robbers get a head start on the cops, teams line up in turn. */
export function gridFor(mode: PartyMode, ids: number[], sides: Map<number, number>): Map<number, number> {
  const box = new Map<number, number>(), one = ids.filter((x) => sides.get(x) === 1), two = ids.filter((x) => sides.get(x) === 2);
  if (mode === 'cops') { two.forEach((id, i) => box.set(id, i)); one.forEach((id, i) => box.set(id, two.length + HEAD_START + i)); }
  else if (mode === 'team') { let i = 0; for (let k = 0; k < Math.max(one.length, two.length); k++) for (const l of k % 2 ? [two, one] : [one, two]) if (l[k] !== undefined) box.set(l[k], i++); }
  else ids.forEach((id, i) => box.set(id, i));
  return box;
}

/** Distance between two cars' bodies seen from above, metres; below zero they overlap. Slightly short at the corners. */
export function gapBetween(a: SimCar, b: SimCar): number {
  const p = a.body.translation(), q = b.body.translation(), x = q.x - p.x, z = q.z - p.z;
  if (Math.abs(p.y - q.y) > 1.7) return Infinity;
  if (x * x + z * z > 100) return Math.hypot(x, z) - 6;
  const box = (c: SimCar) => { const f = rotate(c.body.rotation(), vec(0, 0, 1)), l = Math.hypot(f.x, f.z) || 1; return { fx: f.x / l, fz: f.z / l, h: c.spec.hull }; };
  const A = box(a), B = box(b);
  // Middle of each hull: the body's origin is not half way along the car.
  const am = (A.h.front - A.h.rear) / 2, bm = (B.h.front - B.h.rear) / 2, dx = x + B.fx * bm - A.fx * am, dz = z + B.fz * bm - A.fz * am;
  const reach = (o: typeof A, ux: number, uz: number) => Math.abs(o.fx * ux + o.fz * uz) * (o.h.front + o.h.rear) / 2 + Math.abs(o.fz * ux - o.fx * uz) * o.h.halfWidth;
  let gap = -Infinity;
  for (const [ux, uz] of [[A.fx, A.fz], [A.fz, -A.fx], [B.fx, B.fz], [B.fz, -B.fx]]) gap = Math.max(gap, Math.abs(dx * ux + dz * uz) - reach(A, ux, uz) - reach(B, ux, uz));
  return gap;
}
/** Bodies this close count as a touch: a bump at speed can be over between two ticks. */
const TOUCH = 0.3;

/** Gives every car what its role allows. Runs on the server and on every screen, so that they predict the same. */
export function applyRoles(sim: RaceSim, s: PartyState) {
  const chase = s.mode === 'cops' || s.mode === 'bomb'; let sum = 0, n = 0;
  for (const c of sim.cars) if (c.active) { sum += c.spec.cap; n++; }
  sim.traps = s.traps;
  for (const c of sim.cars) {
    const p = s.cars.get(c.id); if (!p) continue;
    c.benched = !!p.out && (s.mode === 'bomb' || s.mode === 'knockout');
    const hunter = s.mode === 'cops' ? p.team === 1 : s.holder === c.id;
    c.level = (chase || s.mode === 'paint') && n ? (sum / n) * (hunter ? (s.mode === 'cops' ? 0.985 : 1.06) : 1) : 0; c.hunter = chase && hunter;
  }
}

const HIT_REST = 5 * TICK_RATE, PASS_REST = 0.9 * TICK_RATE, GIVER_SAFE = 2.4 * TICK_RATE, REGROUP = 4 * TICK_RATE;

export class Party implements PartyState {
  holder = -1; due = 0; over = 0; won = 0; readonly cars = new Map<number, PartyCar>();
  readonly traps: Trap[] = []; paint?: PaintMap;
  /** Secret mission: every mission, known to the referee alone. */
  book?: MissionBook;
  private dropAt = new Map<number, number>(); private trapNo = 0;
  private hitAt = new Map<number, number>(); private calm = 0; private giver = -1; private fuse: number;

  /** `random` is replaced in tests. */
  constructor(readonly mode: PartyMode, private span: number, sides: Map<number, number>, private random: () => number = Math.random) {
    for (const [id, team] of sides) this.cars.set(id, { team, lives: mode === 'cops' && team === 2 ? LIVES : 0, out: 0, tags: 0, score: 0 });
    this.fuse = span;
  }
  private in(sim: RaceSim) { return sim.cars.filter((c) => c.active && this.cars.has(c.id) && !this.cars.get(c.id)!.out); }
  private end(sim: RaceSim, won = 0) { this.over = sim.tick; this.won = won; this.holder = -1; }

  /** Call after every tick of the simulation. */
  step(sim: RaceSim) {
    applyRoles(sim, this);
    if (this.mode === 'paint') this.paint ??= new PaintMap(sim.track);
    if (this.mode === 'mission') { this.deal(sim).step(sim); return; }
    if (this.over || this.mode === 'team' || sim.tick < sim.startTick) return;
    for (const t of this.traps) if (t.hit === sim.tick - 1 && t.who !== t.by) { const p = this.cars.get(t.by); if (p) p.tags++; }
    if (this.traps.length && sim.tick % 30 === 0) for (let i = this.traps.length; i--;) if (sim.tick > this.traps[i].at + TRAP_LIFE + 60) this.traps.splice(i, 1);
    if (this.mode === 'paint') this.painting(sim); else if (this.mode === 'cops') this.cops(sim); else if (this.mode === 'bomb') this.bomb(sim); else this.knockout(sim);
  }

  /** Hands out the secret missions. Call once every car is on the grid. */
  deal(sim: RaceSim) { return (this.book ??= new MissionBook(sim, [...this.cars.keys()], this.random)); }
  /** Seconds until a player who is out may put something on the road again. */
  dropRest(by: number, tick: number) { return Math.max(0, ((this.dropAt.get(by) ?? -1e9) + TRAP_REST - tick) * DT); }
  /** A player who is out puts something in front of the car they ride along with. False when they may not. */
  drop(sim: RaceSim, by: number, kind: TrapKind, target: number): boolean {
    if ((this.mode !== 'bomb' && this.mode !== 'knockout') || this.over || !this.cars.get(by)?.out || this.dropRest(by, sim.tick) > 0 || this.traps.length >= TRAP_MAX) return false;
    const c = this.in(sim).find((x) => x.id === target); if (!c || (this.mode === 'bomb' && this.holder < 0)) return false;
    this.dropAt.set(by, sim.tick); this.traps.push({ id: ++this.trapNo % 65000, kind, ...trapSpot(sim.track, c), at: sim.tick, by, hit: 0, who: -1 }); return true;
  }
  packed() { return this.traps.length ? packTraps(this.traps) : ''; }

  private painting(sim: RaceSim) {
    this.due ||= sim.startTick + this.span * TICK_RATE; const map = this.paint!;
    for (const c of sim.cars) if (c.active && this.cars.has(c.id)) { map.roll(c); }
    if (sim.tick % 10 === 0 || sim.tick >= this.due) for (const [id, p] of this.cars) p.score = map.counts[id + 1];
    if (sim.tick >= this.due || this.in(sim).length < 2) this.end(sim);
  }

  private cops(sim: RaceSim) {
    this.due ||= sim.startTick + this.span * TICK_RATE;
    const side = (n: number) => sim.cars.filter((c) => c.active && this.cars.get(c.id)?.team === n), free = side(2), cops = side(1);
    if (!free.length) return this.end(sim, 1);
    if (sim.tick >= this.due || !cops.length) return this.end(sim, 2);
    for (const r of free) {
      if (sim.tick - (this.hitAt.get(r.id) ?? -1e9) < HIT_REST) continue;
      const by = cops.find((c) => gapBetween(c, r) < TOUCH); if (!by) continue;
      const p = this.cars.get(r.id)!; this.hitAt.set(r.id, sim.tick); p.lives--;
      if (p.lives > 0) {
        // A way out: nitro and a shove for the robber, and the cop has to catch up again.
        const v = r.body.linvel(), w = by.body.linvel(); r.state.nitro = Math.min(1, r.state.nitro + 0.5);
        r.body.setLinvel(vec(v.x * 1.08, v.y, v.z * 1.08), true); by.body.setLinvel(vec(w.x * 0.72, w.y, w.z * 0.72), true); continue;
      }
      p.team = 1; p.out = sim.tick; this.cars.get(by.id)!.tags++;
      if (free.length === 1) return this.end(sim, 1);
    }
  }

  private give(sim: RaceSim, id: number) { this.holder = id; this.calm = sim.tick; }
  private bomb(sim: RaceSim) {
    const left = this.in(sim);
    if (left.length <= 1) return this.end(sim);
    if (this.holder < 0) {
      // First bomb: a few seconds after the lights. Later ones: once the field is back together.
      this.due ||= sim.startTick + REGROUP;
      if (sim.tick < this.due) return;
      if (this.giver !== -1) this.regroup(sim, left);
      this.give(sim, left[Math.floor(this.random() * left.length) % left.length].id);
      this.calm = sim.tick + TICK_RATE; this.giver = -2; this.due = sim.tick + Math.round(this.fuse * TICK_RATE);
      this.fuse = Math.max(this.span * 0.6, this.fuse - 2);
      return;
    }
    let me = left.find((c) => c.id === this.holder);
    if (!me) { me = left[Math.floor(this.random() * left.length) % left.length]; this.give(sim, me.id); } // the carrier left the game
    if (sim.tick >= this.due) return this.blast(sim, me, left);
    if (sim.tick < this.calm + PASS_REST) return;
    const to = left.find((c) => c !== me && !(c.id === this.giver && sim.tick < this.calm + GIVER_SAFE) && gapBetween(me!, c) < TOUCH);
    if (!to) return;
    this.giver = me.id; this.give(sim, to.id);
    const v = to.body.linvel(); to.body.setLinvel(vec(v.x * 0.8, v.y, v.z * 0.8), true); // time for the other to get away
  }
  private blast(sim: RaceSim, c: SimCar, left: SimCar[]) {
    this.cars.get(c.id)!.out = sim.tick; this.holder = -1; this.giver = c.id; this.due = sim.tick + REGROUP;
    const v = c.body.linvel(), p = c.body.translation();
    c.body.setLinvel(vec(v.x * 0.35, 11, v.z * 0.35), true); c.body.setAngvel(vec(3 - this.random() * 6, 2, 5 * (this.random() < 0.5 ? 1 : -1)), true);
    // Too close to it: thrown into a spin.
    for (const o of left) {
      if (o === c) continue; const q = o.body.translation(), x = q.x - p.x, z = q.z - p.z, d = Math.hypot(x, z);
      if (d > 13 || o.state.guard > 0 || o.state.spin) continue;
      const w = o.body.linvel(), k = 9 * (1 - d / 16) / (d || 1); o.body.setLinvel(vec(w.x + x * k, w.y + 1.5, w.z + z * k), true);
      Object.assign(o.state, { spin: (o.id % 2 ? 1 : -1) * OUT_TIME, out: 1, gift: 0, drift: 0, boosting: 0, surge: 0 }); o.tel.impact = Math.max(o.tel.impact, 0.7);
    }
    if (left.length <= 2) this.end(sim);
  }
  /** Rolling start: a pack scattered over kilometres of road could never catch each other. */
  private regroup(sim: RaceSim, left: SimCar[]) {
    this.traps.length = 0;
    const t = sim.track, bend = (s: number) => { let m = 0; for (let d = -left.length * 5; d < 170; d += 8) m = Math.max(m, Math.abs(t.curvature[((Math.round((s + d) / t.step) % t.count) + t.count) % t.count])); return m; };
    // The straightest road within reach of where most of them are.
    const from = left[Math.floor(left.length / 2)].progress.s; let at = from, best = Infinity;
    for (let d = 0; d < Math.min(1200, t.length * 0.4); d += 24) { const b = bend(from + d) + d * 1e-6; if (b < best) { best = b; at = from + d; } if (b < 0.004) break; }
    [...left].sort(() => this.random() - 0.5).forEach((c, i) => {
      const s = at - Math.floor(i / 2) * 9, { pos, rot, fwd } = t.pose(s, i % 2 ? -2.6 : 2.6, BODY.comHeight + 0.08), v = 32;
      c.body.setTranslation(pos, true); c.body.setRotation(rot, true); c.body.setLinvel(vec(fwd.x * v, fwd.y * v, fwd.z * v), true); c.body.setAngvel(vec(), true);
      Object.assign(c.state, { drift: 0, slide: 0, gear: 3, steer: 0, air: 0, hint: t.locate(pos.x, pos.z), boosting: 0, surge: 0, spin: 0, out: 0, gift: 0, nitro: Math.max(0.4, c.state.nitro) });
      Object.assign(c.progress, { s: ((s % t.length) + t.length) % t.length, stuck: 0, cooldown: 2 });
    });
  }

  private knockout(sim: RaceSim) {
    const left = this.in(sim);
    if (left.length <= 1) return this.end(sim);
    this.due ||= sim.startTick + (this.span + 8) * TICK_RATE; // the first one leaves time to sort out the start
    if (sim.tick < this.due) return;
    const last = sim.ranking().filter((c) => left.includes(c)).at(-1)!;
    this.cars.get(last.id)!.out = sim.tick; this.due = sim.tick + this.span * TICK_RATE;
    if (left.length === 2) this.end(sim);
  }
}

/** Finishing order of a party game, best first. */
export function placing(sim: RaceSim, s: PartyState): SimCar[] {
  const rank = sim.ranking(); if (s.mode === 'team' || s.mode === 'mission') return rank;
  const p = (c: SimCar) => s.cars.get(c.id) ?? newPartyCar();
  if (s.mode === 'paint') return rank.sort((a, b) => p(b).score - p(a).score);
  if (s.mode !== 'cops') return rank.sort((a, b) => (p(b).out || Infinity) - (p(a).out || Infinity) || 0);
  // The winning side first. Free robbers, then robbers by how long they lasted; cops by the number they caught.
  const robber = (c: SimCar) => p(c).team === 2 || p(c).out > 0, first = s.won === 1 ? 0 : 1;
  return rank.sort((a, b) => {
    const ra = +robber(a), rb = +robber(b); if (ra !== rb) return ra === first ? -1 : 1;
    return ra ? (p(b).out || 1e12) - (p(a).out || 1e12) : p(b).tags - p(a).tags;
  });
}

/** Points per side of a team race. `order` holds the side of each car in race order; `done` tells who has finished. */
export function teamScore(order: number[], done: (i: number) => boolean = () => true): [number, number] {
  const size = Math.min(order.filter((t) => t === 1).length, order.filter((t) => t === 2).length) || order.length, used = [0, 0], out: [number, number] = [0, 0];
  order.forEach((t, i) => { if ((t !== 1 && t !== 2) || used[t - 1] >= size) return; used[t - 1]++; if (done(i)) out[t - 1] += POINTS[i] ?? 0; });
  return out;
}
/** Level on points, the side whose car came home first has it. */
export const teamWinner = (order: number[], [a, b]: [number, number]) => (a === b ? order.find((t) => t) ?? 0 : a > b ? 1 : 2);

/** What being on the winning side adds to the series table. */
export const SIDE_BONUS = 3;
/** A party round's series points. `list` is in finishing order; `won` says who shares the win. */
export function awardParty<T extends Entry>(list: T[], scored: (p: T) => boolean, won: (p: T, i: number) => boolean, sides: boolean) {
  list.forEach((p, i) => {
    p.gained = scored(p) ? (POINTS[i] ?? 0) + (sides && won(p, i) ? SIDE_BONUS : 0) : 0; p.points += p.gained;
    if (won(p, i) && p.gained) p.wins++;
  });
}
/** Secret mission: series points for each car, in race order. Places as in any race, then the mission, then right guesses. */
export function awardMission<T extends Entry>(list: T[], of: (p: T) => Reveal | undefined, score: (r: Reveal, road: number) => number): T[] {
  list.forEach((p, i) => { const r = of(p); p.gained = r ? score(r, p.time > 0 ? POINTS[i] ?? 0 : 0) : 0; p.points += p.gained; });
  const order = [...list].sort((a, b) => b.gained - a.gained || list.indexOf(a) - list.indexOf(b)); if (order[0]?.gained) order[0].wins++; return order;
}
export const secondsLeft = (s: PartyState, tick: number) => Math.max(0, (s.due - tick) * DT);

/** House rules a mode cannot be played without: these two are all about touching other cars. */
export const needsContact = (m: string) => m === 'cops' || m === 'bomb';
export const lapsFor = (m: Mode, laps: number) => (MODE_INFO[m].timed ? NO_LAPS : laps);
/** Seconds the last moment stays on screen before the results open. */
export const EPILOGUE = 3.4;
