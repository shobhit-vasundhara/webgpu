import { Vector3 } from 'three/webgpu';
import { DT } from '../../shared/constants';
import { rotate, vec } from '../../shared/math';
import { LIVES, MODE_INFO, placing, secondsLeft, teamScore, teamWinner, type PartyCar, type PartyState } from '../../shared/party';
import { missionProgress, missionText } from '../../shared/missions';
import { paintColor, paintSize } from '../../shared/paint';
import { POINTS } from '../../shared/series';
import { TRAP_INFO, TRAP_LIFE, TRAP_REST, type TrapKind } from '../../shared/traps';
import type { SimCar } from '../../shared/sim';
import type { GameAudio } from '../audio/audio';
import type { CarView } from '../car/view';
import { SIDE_COLOR } from '../fx/party-fx';
import { h } from '../ui/dom';
import type { Goal } from '../ui/hud';
import type { RaceView } from './race-view';
import type { Session } from './session';

export const sideColor = (g: PartyState, team: number) => (team ? SIDE_COLOR[g.mode]?.[team - 1] : undefined);
export const sideTint = (g: PartyState, id: number) => g.mode === 'paint' ? paintColor(id) : sideColor(g, g.cars.get(id)?.team ?? 0);
export const sideName = (g: PartyState, team: number) => MODE_INFO[g.mode].sides?.[team - 1] ?? '';
const nameOf = (s: Session, id: number) => (id === s.localId ? 'You' : s.racers.find((r) => r.id === id)?.name ?? 'Driver');

/** Points of both teams, from the server's results or the running order. */
export function teamTotals(s: Session, g: PartyState) { const rank = s.sim.ranking(), sides = rank.map((c) => g.cars.get(c.id)?.team ?? 0), pts = teamScore(sides); return { pts, lead: teamWinner(sides, pts) }; }

/** Intro card and board of a party mode. */
export function partyGoal(session: Session, rounds = ''): Goal {
  const g = session.party!, info = MODE_INFO[g.mode], me = () => g.cars.get(session.localId), role = me()?.team ?? 0;
  const text = g.mode === 'cops' ? (role === 1 ? `You are a cop. Bump every robber ${LIVES} times before the time runs out.` : `You are a robber. Stay free until the time runs out. ${LIVES} bumps and you are busted.`)
    : g.mode === 'bomb' ? 'Touch another car to pass the bomb on. Do not be the one holding it at zero.'
    : g.mode === 'knockout' ? 'Whoever is last when the clock runs out is gone. Stay ahead of somebody.'
    : g.mode === 'paint' ? 'Drift to flood the road with your colour. Drive over the others’ paint to take it.'
    : g.mode === 'mission' ? 'Your secret mission is on top. Tell nobody.'
    : `You drive for ${sideName(g, role)}. Every finisher scores for the team.`;
  const state = (c: SimCar, p: PartyCar) => g.mode === 'team' || g.mode === 'mission' ? undefined : g.mode === 'paint' ? percent(p.score, session.sim.track.length) : g.mode === 'cops' ? (p.team === 1 ? (p.out ? 'Busted' : p.tags ? `Cop, ${p.tags} caught` : 'Cop') : `${p.lives} left`) : p.out ? 'Out' : g.holder === c.id ? 'Bomb' : g.mode === 'bomb' ? 'In' : undefined;
  return {
    title: rounds ? `${rounds} · ${info.name}` : info.name, text, timed: info.timed, free: g.mode === 'cops' || g.mode === 'bomb' || g.mode === 'paint',
    order: g.mode === 'team' || g.mode === 'mission' ? undefined : () => placing(session.sim, g),
    note: (c) => { const p = g.cars.get(c.id); return p && state(c, p); },
    tint: (c) => { const p = g.cars.get(c.id); return p && (sideTint(g, c.id) ?? (g.holder === c.id ? '#ff4326' : p.out ? '#6b6f76' : undefined)); },
  };
}

export const percent = (cells: number, length: number) => { const v = cells / paintSize(length) * 100; return `${v < 10 ? v.toFixed(1) : Math.round(v)}%`; };

/** Everything a party mode shows and sounds, over the ordinary race screen: the clock, whose bomb it is, an arrow to the
 *  nearest car that matters, callouts, and watching the others once out. Works from the referee's state only. */
export class PartyShow {
  readonly el: HTMLElement; private clock = h('b'); private line = h('span'); private call = h('div.pcall'); private edge = h('div.pedge');
  private hunt = h('div.phunt'); private arrow = h('i'); private far = h('span'); private watch = h('div.pwatch'); private watchName = h('b'); private cache = new Map<Node, string>();
  private g: PartyState; private seen: { holder: number; over: number; cars: Map<number, PartyCar> }; private beat = 0; private nextBeat = 0; private callAt = 0; private lastWarn = 0; private aim = 0; private off: () => void; private siren = 0; private outFor = 0;
  /** Out of the game: what this player can put on the road, and the wait until the next one. */
  private kit = h('div.pkit'); private kitLine = h('small'); private kitKeys = ['KeyQ', 'KeyW', 'KeyE']; private dropAt = -1e9; private hits = new Map<number, number>();
  /** Rumble and the like for things that happen to the player's own car. */
  onHit?: (hard: boolean) => void;

  constructor(private view: RaceView, private audio: GameAudio, private bound: () => { left: string[]; right: string[] }) {
    this.g = view.session.party!; this.seen = { holder: this.g.holder, over: this.g.over, cars: this.copy() };
    const turn = (n: number) => h('button', { tabIndex: -1, ariaLabel: n < 0 ? 'Previous car' : 'Next car', onclick: () => this.flip(n) }, h(n < 0 ? 'i.prev' : 'i.next'));
    this.hunt.append(this.arrow, this.far); this.watch.append(turn(-1), h('div', {}, h('small', {}, 'Watching'), this.watchName), turn(1));
    this.el = h(`div.party.pm-${this.g.mode}`, {}, this.edge, h('div.ptop', {}, this.clock, this.line, this.hunt), this.call, this.watch, this.kit);
    this.kit.append(this.kitLine, h('div', {}, TRAP_INFO.map((t, k) => h('button', { tabIndex: -1, title: t.text, onclick: () => this.drop(k as TrapKind) }, h(`i.tk${k}`), h('b', {}, t.name), h('kbd', {}, this.kitKeys[k].slice(3))))));
    if (this.g.mode === 'paint') this.el.style.setProperty('--mine', paintColor(view.session.localId));
    const key = (e: KeyboardEvent) => { const t = e.target as HTMLElement; if (e.repeat || t.tagName === 'INPUT' || !this.out) return; const b = this.bound(); if (b.left.includes(e.code)) this.flip(-1); else if (b.right.includes(e.code)) this.flip(1); else if (this.kitKeys.includes(e.code) && !e.metaKey && !e.ctrlKey && !e.altKey) this.drop(this.kitKeys.indexOf(e.code) as TrapKind); };
    addEventListener('keydown', key); this.off = () => removeEventListener('keydown', key);
  }
  private copy() { return new Map([...this.g.cars].map(([k, v]) => [k, { ...v }])); }
  private set(n: Node, v: string) { if (this.cache.get(n) !== v) { this.cache.set(n, v); n.textContent = v; } }
  /** The player's car is out of the game: it takes no more input. */
  get out() { return this.view.local.car.benched; }
  private say(text: string, kind = '') { this.call.className = 'pcall'; void this.call.offsetWidth; this.call.textContent = text; this.call.className = `pcall on ${kind}`; this.callAt = 1.9; }
  private carView(id: number) { return this.view.views.find((v) => v.car.id === id); }
  private left() { return this.view.views.filter((v) => v.car.active && !v.car.benched); }
  /** Out, and riding along with a car that can still be caught. */
  private get riding() { const { g } = this; return this.out && !g.over && this.outFor > 1.8 && this.view.watched !== this.view.local && (g.mode === 'knockout' || (g.mode === 'bomb' && g.holder >= 0)); }
  private drop(k: TrapKind) {
    const { session } = this.view, { tick } = session.sim; if (!this.riding || tick - this.dropAt < TRAP_REST) return;
    this.dropAt = tick; session.drop?.(k, this.view.watched.car.id); this.audio.dropped();
  }
  private flip(n: number) { const list = this.left(); if (!this.out || !list.length) return; const k = list.indexOf(this.view.watched); this.view.watch(list[(k + n + list.length) % list.length]); }

  update(dt: number) {
    const { g, view, seen } = this, { sim, localId } = view.session, me = view.local, mine = g.cars.get(localId), who = (id: number) => nameOf(view.session, id);
    this.changes(who); seen.holder = g.holder; seen.over = g.over; seen.cars = this.copy();
    this.callAt -= dt; if (this.callAt < 0 && this.call.className !== 'pcall') this.call.className = 'pcall';

    const live = sim.tick >= sim.startTick && !g.over, left = g.due ? secondsLeft(g, sim.tick) : 0, bomb = g.mode === 'bomb', holding = bomb && g.holder === localId, minutes = g.mode === 'cops' || g.mode === 'paint';
    // The bomb ticks faster and faster, louder for whoever has it.
    this.beat = Math.max(0, this.beat - dt * 5);
    if (live && bomb && g.holder >= 0) { this.nextBeat -= dt; if (this.nextBeat <= 0) { this.nextBeat = left > 10 ? 1 : left > 5 ? 0.5 : left > 2 ? 0.25 : 0.12; this.beat = 1; this.audio.tick(holding ? 1 : 0.35, left < 5); } } else this.nextBeat = 0;
    { const { replay } = view; if (replay.playing) view.party?.update(dt * 0.3, 0.5, replay.holder >= 0 ? Math.abs(Math.sin(performance.now() / 110)) : 0, replay.holder, undefined, sim.tick); else view.party?.update(dt, left, this.beat, g.holder, view.watched, sim.tick); }

    if (g.mode === 'team') this.team(); else if (g.mode === 'mission') this.mission();
    else {
      this.set(this.clock, !live ? '' : bomb && g.holder < 0 ? '' : g.due ? (minutes ? `${Math.floor(Math.ceil(left) / 60)}:${String(Math.ceil(left) % 60).padStart(2, '0')}` : left < 10 ? left.toFixed(1) : String(Math.ceil(left))) : '');
      this.clock.classList.toggle('hot', live && left < (minutes ? 15 : 6) && (!bomb || g.holder >= 0));
      const alive = this.left().length, robbers = [...g.cars.values()].filter((p) => p.team === 2).length, danger = g.mode === 'knockout' && live && !this.out && this.last() === me.car;
      this.set(this.line, !live ? '' : g.mode === 'paint' ? this.share(localId) : bomb ? (g.holder < 0 ? `${alive} cars left. Get ready` : holding ? 'You have the bomb. Hit somebody' : `${who(g.holder)} has the bomb`) : g.mode === 'cops' ? `${robbers} ${robbers === 1 ? 'robber' : 'robbers'} free${mine?.team === 2 ? ` · ${mine.lives} ${mine.lives === 1 ? 'bump' : 'bumps'} left` : ''}` : danger ? 'You are last. Pass someone' : `${alive} left · last now: ${this.last() ? who(this.last()!.id) : ''}`);
      const hot = holding || danger || (g.mode === 'cops' && mine?.team === 2 && mine.lives === 1); this.edge.classList.toggle('on', live && hot); this.edge.classList.toggle('fast', live && hot && left < 5 && g.mode !== 'cops');
      // Three last seconds for whoever is about to go.
      if (danger && left < 3.05 && Math.ceil(left) !== this.lastWarn) { this.lastWarn = Math.ceil(left); this.audio.tick(1, true); } else if (!danger) this.lastWarn = 0;
      this.pointer(live && !this.out, me, dt);
    }
    // Out: a moment to see what happened, then on to the others.
    if (this.out) { this.outFor += dt; const w = view.watched; if (this.outFor > 1.8 && (w === me || w.car.benched)) { const next = this.carView(g.holder) ?? this.left()[0]; if (next) view.watch(next); } }
    const kit = this.riding, rest = Math.max(0, (TRAP_REST - (sim.tick - this.dropAt)) * DT); this.kit.classList.toggle('on', kit); this.watch.classList.toggle('up', kit);
    if (kit) { this.kit.classList.toggle('rest', rest > 0); this.set(this.kitLine, rest > 0 ? `Next one in ${Math.ceil(rest)} s` : `Put something in front of ${who(view.watched.car.id)}`); }
    this.trapNews(who);
    const other = view.watched !== me; this.watch.classList.toggle('on', other && !g.over); if (other) this.set(this.watchName, who(view.watched.car.id));
    this.el.parentElement?.classList.toggle('watching', this.out);
  }

  /** Drift painting: how much road is mine, and how far off the lead that is. */
  private share(id: number) {
    const { g } = this, L = this.view.session.sim.track.length, order = placing(this.view.session.sim, g), mine = g.cars.get(id)?.score ?? 0, k = order.findIndex((c) => c.id === id), next = g.cars.get(order[k ? 0 : 1]?.id)?.score ?? 0;
    return `${percent(mine, L)} of the road is yours${mine && next !== undefined && order.length > 1 ? (k ? ` · ${percent(next - mine, L)} behind the leader` : ` · ${percent(mine - next, L)} ahead`) : ''}`;
  }
  /** Secret mission: the player's own job on top, and how it stands. */
  private mission() {
    const { session } = this.view, d = session.mission, m = d?.mine; if (!m || !d) return;
    this.set(this.clock, missionText(m, (id) => session.racers.find((r) => r.id === id)?.name ?? 'somebody')); const live = session.sim.tick >= session.sim.startTick; this.set(this.line, live ? missionProgress(m, d.have, d.ok) : 'Your secret mission'); this.clock.classList.toggle('done', live && d.ok && m.kind !== 'clean' && m.kind !== 'dry' && m.kind !== 'place' && m.kind !== 'behind');
  }
  /** Who put what on the road, and who drove into it. */
  private trapNews(who: (id: number) => string) {
    const { g, view, audio } = this, me = view.session.localId, { tick } = view.session.sim; if (view.replay.playing) return;
    for (const t of g.traps) {
      const seen = this.hits.get(t.id);
      if (seen === undefined) { this.hits.set(t.id, t.hit); if (tick - t.at < TRAP_LIFE && t.by !== me && !this.out) { const d = view.local.pos.distanceTo(_at(view, t.s, t.lat)); if (d < 170) this.say(`${TRAP_INFO[t.kind].name} ahead, from ${who(t.by)}`, 'bad'); } continue; }
      if (!t.hit || t.hit === seen || (seen && Math.abs(t.hit - seen) < 40)) continue; this.hits.set(t.id, t.hit);
      const v = this.carView(t.who), d = v ? v.pos.distanceTo(view.watched.pos) : 999; if (d < 140) { audio.trap(t.kind, 1 - d / 160); if (v && t.kind) view.sparks(v); }
      if (t.who === me) { this.say(t.kind === 0 ? `You hit ${who(t.by)}’s oil` : t.kind === 1 ? `${who(t.by)}’s cones` : 'That was no shortcut', 'bad'); this.onHit?.(true); } else if (t.by === me) this.say(t.kind === 2 ? `${who(t.who)} fell for it` : `You got ${who(t.who)}`, 'good');
    }
  }

  private last() { const list = this.view.session.sim.ranking().filter((c) => c.active && !c.benched); return list.length > 1 ? list.at(-1) : undefined; }
  private team() {
    const { session } = this.view, { sim } = session; if (sim.tick < sim.startTick) return; const { pts } = teamTotals(session, this.g), mine = this.g.cars.get(session.localId)?.team ?? 1;
    this.set(this.clock, `${pts[0]} : ${pts[1]}`); const d = pts[mine - 1] - pts[2 - mine]; this.set(this.line, `${sideName(this.g, mine)} ${d > 0 ? `leads by ${d}` : d < 0 ? `trails by ${-d}` : 'level'}`);
  }

  /** Arrow and distance to the car that matters most: the nearest prey for a chaser, the threat for everyone else. */
  private pointer(on: boolean, me: CarView, dt: number) {
    const { g, view } = this; let best: CarView | undefined, d = Infinity;
    if (on && (g.mode === 'cops' || (g.mode === 'bomb' && g.holder >= 0))) for (const v of view.views) {
      if (v === me || !v.car.active || v.car.benched || v.car.hunter === me.car.hunter) continue; const k = v.pos.distanceTo(me.pos); if (k < d) { d = k; best = v; }
    }
    this.hunt.classList.toggle('on', !!best); if (!best) return;
    const f = rotate(me.car.body.rotation(), vec(0, 0, 1)), x = best.pos.x - me.pos.x, z = best.pos.z - me.pos.z, want = -Math.atan2(x * f.z - z * f.x, x * f.x + z * f.z), turn = Math.atan2(Math.sin(want - this.aim), Math.cos(want - this.aim));
    this.aim += turn * (1 - Math.exp(-dt * 10)); this.arrow.style.transform = `rotate(${this.aim.toFixed(3)}rad)`; this.hunt.classList.toggle('foe', !me.car.hunter);
    this.set(this.far, `${g.mode === 'bomb' ? (me.car.hunter ? 'Nearest car' : 'Bomb') : me.car.hunter ? 'Robber' : 'Cop'} ${d < 100 ? Math.round(d) : Math.round(d / 10) * 10} m`);
    // A siren that rises out of nowhere as a cop closes in.
    if (g.mode === 'cops') { this.siren -= dt; const near = me.car.hunter ? 45 : 110; if (this.siren <= 0 && d < near) { this.siren = 0.42; this.audio.siren((1 - d / near) * (me.car.hunter ? 0.5 : 1)); } }
  }

  private changes(who: (id: number) => string) {
    const { g, seen, view, audio } = this, { localId } = view.session, me = localId;
    if (g.holder !== seen.holder && g.holder >= 0) {
      if (g.holder === me) { this.say(seen.holder >= 0 ? `${who(seen.holder)} passed you the bomb` : 'You have the bomb', 'bad'); audio.passed(true); this.onHit?.(true); }
      else if (seen.holder === me) { this.say('Passed on', 'good'); audio.passed(false); }
      else if (seen.holder < 0) this.say(`${who(g.holder)} has the bomb`);
    }
    for (const [id, p] of g.cars) {
      const was = seen.cars.get(id); if (!was) continue;
      if (view.replay.playing) continue;
      if (p.out && !was.out) {
        if (g.mode === 'bomb') { const v = this.carView(id); if (v) { view.party?.blast(v); const d = v.pos.distanceTo(view.watched.pos); audio.blast(Math.max(0.12, 1 - d / 260)); if (d < 60) view.camera.bump(2.2 * (1 - d / 60)); } this.say(id === me ? 'Boom. You are out' : `${who(id)} blew up`, id === me ? 'bad' : ''); if (id === me) this.onHit?.(true); }
        else if (g.mode === 'knockout') { this.say(id === me ? 'You are knocked out' : `${who(id)} is out`, id === me ? 'bad' : ''); audio.gone(id === me); }
        else { this.say(id === me ? 'Busted. You are a cop now' : `${who(id)} is busted`, id === me ? 'bad' : ''); audio.gone(id === me); if (id === me) this.onHit?.(true); }
      } else if (p.lives < was.lives && was.lives) {
        const v = this.carView(id); if (v) view.sparks(v);
        if (id === me) { this.say(`Hit. ${p.lives} ${p.lives === 1 ? 'bump' : 'bumps'} left`, 'bad'); audio.knock(); this.onHit?.(true); } else if (g.cars.get(me)?.team === 1) { this.say(`${who(id)} hit, ${p.lives} to go`, 'good'); audio.knock(); }
      }
    }
  }

  /** Headline and line for the big moment at the end, and whether the local player shares the win. */
  verdict(): { word: string; line: string; won: boolean; place: number } {
    const { g, view } = this, s = view.session, order = placing(s.sim, g), place = order.findIndex((c) => c.id === s.localId) + 1, mine = g.cars.get(s.localId);
    if (g.mode === 'cops') { const won = mine?.team === g.won && !mine.out, free = [...g.cars.values()].filter((p) => p.team === 2).length; return { word: `${sideName(g, g.won)} win`, won, place, line: g.won === 1 ? 'Every last one of them, behind bars.' : `${free === 1 ? 'One got away' : `${free} got away`} with the loot.` }; }
    if (g.mode === 'paint') { const won = place === 1, own = percent(g.cars.get(order[0]?.id)?.score ?? 0, s.sim.track.length); return { word: won ? 'Winner' : ordinalWord(place), won, place, line: won ? `${own} of the road is yours.` : `${nameOf(s, order[0]?.id)} owns ${own} of the road.` }; }
    if (g.mode === 'mission') return { word: ordinalWord(place), won: place <= 3, place, line: 'That was the race. Now, who was up to what?' };
    if (g.mode === 'team') { const pts = POINTS[place - 1] ?? 0; return { word: ordinalWord(place), won: place <= 3, place, line: `${pts} ${pts === 1 ? 'point' : 'points'} for ${sideName(g, mine?.team ?? 1)}.` }; }
    const won = place === 1; return { word: won ? 'Winner' : ordinalWord(place), won, place, line: won ? (g.mode === 'bomb' ? 'Not a scratch on you.' : 'Last one standing.') : `${nameOf(s, order[0]?.id)} ${g.mode === 'bomb' ? 'never blew up' : 'outlasted everyone'}.` };
  }
  dispose() { this.off(); this.el.remove(); }
}
const _at = (view: RaceView, s: number, lat: number) => { const p = view.session.sim.track.pose(s, lat).pos; return _p.set(p.x, p.y, p.z); };
const _p = new Vector3();
const ordinalWord = (n: number) => ['', 'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth'][n] ?? 'Out';
/** How a player's game went, for the results list. */
export function partyNote(g: PartyState, p: PartyCar, startTick: number, length = 0) {
  if (g.mode === 'paint') return percent(p.score, length);
  const s = p.out ? Math.max(0, Math.round((p.out - startTick) * DT)) : 0;
  return g.mode === 'cops' ? (p.team === 1 ? (p.out ? `Busted at ${s} s` : `${p.tags} caught`) : 'Got away') : p.out ? `Out at ${s} s` : 'Survived';
}
