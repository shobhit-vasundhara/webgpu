import { PAINTS } from '../../shared/cars';
import { CHECKPOINTS, DT, TICK_RATE } from '../../shared/constants';
import { IDLE_RPM, REDLINE, SHIFT_BAND } from '../../shared/vehicle';
import type { SimCar } from '../../shared/sim';
import type { RaceView } from '../game/race-view';
import type { Settings } from '../game/settings';
import type { Style } from '../game/style';
import { clock, h, outline, svg } from './dom';
import { NameTags } from './tags';

const REV = 28;
/** What the race is about: the intro card, a live line under it, and for a drift battle the order and score column of the board. */
export interface Goal {
  title: string; text: string; live?: () => string;
  /** Ahead or behind, as the colour of the live line. */
  tone?: () => 'good' | 'bad' | '';
  /** From the rival book: a line on the intro card. */
  story?: string;
  /** Board order, best first. Default: race position. */
  order?: () => SimCar[];
  /** Board column for each car. Default: time gap to the local car. */
  label?: (car: SimCar) => string;
  // --- Party modes (game/party-show.ts). A race or a drift sets none of these.
  /** Replaces the board column for the cars it returns something for. */
  note?: (car: SimCar) => string | undefined;
  /** Colour of a car on the map, the board and its name tag: its side, or the bomb. */
  tint?: (car: SimCar) => string | undefined;
  /** Not decided by laps: no lap counter. */
  timed?: boolean;
  /** Any direction is allowed: no wrong-way warning. */
  free?: boolean;
}
/** In-race display. Writes to the DOM only when a value changes. */
export class Hud {
  readonly el: HTMLElement;
  onBeep?: (go: boolean) => void; onLap?: () => void;
  private cache = new Map<Node, string>(); private dots = new Map<number, Element>(); private map; private rows: HTMLElement[] = [];
  private pos = h('b'); private of = h('span'); private lap = h('b'); private lapOf = h('span'); private time = h('div.time'); private best = h('div.sub'); private speed = h('b'); private gear = h('i'); private revs = h('div.revs', {}, Array.from({ length: REV }, () => h('i')));
  private nitro = h('i'); private nitroBox = h('div.nitro', {}, this.nitro); private gates = h('i'); private count = h('div.count'); private msg = h('div.msg'); private net = h('div.net'); private board = h('ol.board'); private drift = h('div.drift');
  private goal: Goal; private brief = h('div.brief'); private pops = h('div.pops'); private turn = h('div.turn'); private goalEl = h('div.goal'); private score = h('b', {}, '0');
  private ghostDot?: Element; private cuts: Element[] = []; private tags: NameTags;
  private lastCount = 99; private lapNo = 0; private lapStart = 0; private lapBest = 0; private wrong = 0; private flash = 0; private boardAt = 0; private over = false;

  constructor(private view: RaceView, private settings: Settings, private style: Style, goal: Goal, onPause: () => void) {
    const { session } = view, t = session.sim.track, sim0 = session.sim; this.map = outline(t.px, t.pz);
    const s = svg('svg', { viewBox: '-6 -6 112 112', class: 'map' }, svg('path', { d: this.map.path, class: 'road' }), svg('path', { d: this.map.path, class: 'line' }));
    // Shortcuts stay off the map until this player has driven them.
    const found = settings.found[t.def.id] ?? [];
    this.cuts = t.paths.map((p, k) => {
      let d = ''; for (let i = 0; i < p.count; i += 3) { const [x, y] = this.map.at(p.px[i], p.pz[i]); d += `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`; }
      const e = svg('path', { d, class: 'cut' }); if (!found.includes(k)) e.setAttribute('display', 'none'); s.append(e); return e;
    });
    for (const it of t.items) if (it.kind !== 'nitro') { const q = t.pose(it.s).pos, [x, y] = this.map.at(q.x, q.z); s.append(svg('circle', { cx: x, cy: y, r: 2, class: it.kind })); }
    // Every driver in their own paint colour; people also get their name.
    for (const r of [...session.racers].sort((a) => (a.id === session.localId ? 1 : -1))) {
      const mine = r.id === session.localId, dot = svg('circle', { r: mine ? 4.6 : 4, class: mine ? 'me' : 'rival' }), g = svg('g', {}, dot);
      if (!mine) { dot.setAttribute('style', `fill:#${(PAINTS.find((p) => p.id === r.paint) ?? PAINTS[0]).color.toString(16).padStart(6, '0')}`); if (r.human) { const label = svg('text', { x: 6.5, y: 2.6 }); label.textContent = r.name; g.append(label); } }
      this.dots.set(r.id, g); s.append(g);
    }
    if (view.ghost) { this.ghostDot = svg('circle', { r: 4, class: 'rival', style: 'fill:#5fe3ff' }); s.append(this.ghostDot); }
    this.goal = goal; this.brief.append(h('b', {}, goal.title), h('span', {}, goal.text), goal.story ? h('em', {}, goal.story) : '', h('small', {}, goal.timed ? t.def.name : `${t.def.name}, ${(t.length * sim0.laps / 1000).toFixed(1)} km`));
    this.rows = session.racers.map(() => { const li = h('li', {}, h('b'), h('span'), h('em')); this.board.append(li); return li; });
    this.tags = new NameTags(view, goal.tint);
    this.el = h(goal.timed ? 'div.hud.nolaps' : view.ghost ? 'div.hud.alone' : 'div.hud', {}, this.tags.el, h('div.tl', {}, h('div.place', {}, this.pos, this.of), this.board), h('div.tr', {}, h('div.lap', {}, h('label', {}, 'Lap'), this.lap, this.lapOf), h('div.gates', {}, this.gates), this.time, this.best, this.net),
      h('div.bl', {}, s as unknown as HTMLElement), h('div.br', {}, h('div.dial', {}, this.gear, this.speed, h('span', {}, settings.units === 'kmh' ? 'km/h' : 'mph')), this.revs, h('div.nrow', {}, h('label', {}, 'Nitro'), this.nitroBox)),
      this.count, this.drift, this.msg, this.brief, this.pops, this.turn, this.goalEl, h('div.score', {}, this.score, h('span', {}, 'style')), h('button.pause', { onclick: onPause, ariaLabel: 'Pause', tabIndex: -1 }, h('i'), h('i')));
  }
  /** Shows a shortcut on the map. */
  reveal(path: number) { this.cuts[path]?.removeAttribute('display'); }
  private set(n: Node, v: string) { if (this.cache.get(n) !== v) { this.cache.set(n, v); n.textContent = v; } }

  update(dt: number, ping: number, connected: boolean) {
    this.tags.update();
    const { session } = this.view, { sim } = session, me = this.view.local.car, st = me.state, pr = me.progress, race = (sim.tick - sim.startTick) * DT;
    const rank = this.goal.order?.() ?? sim.ranking(), place = rank.indexOf(me) + 1;
    this.set(this.pos, String(place)); this.set(this.of, `/${rank.length}`); this.set(this.lap, String(Math.min(sim.laps, Math.max(1, pr.lap)))); this.set(this.lapOf, `/${sim.laps}`);
    this.set(this.time, clock(pr.finish ? pr.finish * DT : Math.max(0.001, race)));
    this.gates.style.transform = `scaleX(${(pr.lap === 0 ? 0 : ((pr.next + CHECKPOINTS - 1) % CHECKPOINTS) / CHECKPOINTS).toFixed(3)})`;
    const k = this.settings.units === 'kmh' ? 3.6 : 2.23694;
    this.set(this.speed, String(Math.round(Math.abs(me.tel.speed) * k))); this.set(this.gear, st.gear < 0 ? 'R' : sim.tick < sim.startTick ? 'N' : String(st.gear));
    const lit = Math.round(((st.rpm - IDLE_RPM) / (REDLINE - IDLE_RPM)) * REV);
    // Manual: an M by the gear, and the rev bar flashes in the window for a clean upshift.
    const manual = this.settings.gearbox === 'manual', cue = manual && st.gear > 0 && st.gear < me.spec.gears.length && st.rpm >= REDLINE * SHIFT_BAND[0];
    this.gear.classList.toggle('man', manual); this.revs.classList.toggle('shift', cue);
    if (this.revs.dataset.n !== String(lit)) { this.revs.dataset.n = String(lit); [...this.revs.children].forEach((c, i) => { c.className = i < lit ? (i > REV * 0.84 ? 'hot' : 'on') : ''; }); }
    this.nitro.style.transform = `scaleX(${st.nitro.toFixed(3)})`; this.nitroBox.classList.toggle('burn', !!st.boosting);
    for (const c of sim.cars) { const p = c.body.translation(), [x, y] = this.map.at(p.x, p.z), d = this.dots.get(c.id); d?.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`); d?.setAttribute('display', c.active && !this.view.gone(c) ? 'inline' : 'none'); }

    if (this.ghostDot) { const g = this.view.ghost!.root, [x, y] = this.map.at(g.position.x, g.position.z); this.ghostDot.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`); this.ghostDot.setAttribute('display', g.visible ? 'inline' : 'none'); }
    this.boardAt -= dt;
    if (this.boardAt < 0) {
      this.boardAt = 0.25; const mine = sim.distance(me);
      this.rows.forEach((li, i) => {
        const c = rank[i]; li.hidden = !c; if (!c) return; const r = session.racers.find((x) => x.id === c.id)!;
        this.set(li.children[0], String(i + 1)); this.set(li.children[1], r.name); li.classList.toggle('me', c === me); if (this.goal.tint) { li.classList.add('tinted'); this.colour(li, c); }
        const gap = (sim.distance(c) - mine) / Math.max(25, Math.abs(me.tel.speed)); this.set(li.children[2], this.goal.note?.(c) ?? (this.goal.label ? this.goal.label(c) : c === me ? '' : c.progress.finish ? 'FIN' : `${gap > 0 ? '-' : '+'}${Math.abs(gap).toFixed(1)}`));
      });
    }
    // Countdown follows the race clock, which is the server's clock when online.
    const left = Math.ceil((sim.startTick - sim.tick) / TICK_RATE);
    if (Number.isFinite(left) && left !== this.lastCount && left <= 3) { if (left > 0 || this.lastCount === 1) { this.onBeep?.(left <= 0); this.set(this.count, left > 0 ? String(left) : 'GO'); this.count.className = left > 0 ? 'count n' + (left % 2) : 'count go'; } else if (left < 0) this.set(this.count, ''); this.lastCount = left; }
    if (pr.lap > this.lapNo) {
      const t = this.view.laps.last || race - this.lapStart; if (this.lapNo > 0) { this.lapBest = this.lapBest ? Math.min(this.lapBest, t) : t; this.set(this.best, `Best lap ${clock(this.lapBest)}`); if (!this.goal.timed && !pr.finish) { this.say(pr.lap === sim.laps ? 'Final lap' : `Lap ${clock(t)}`); this.onLap?.(); } }
      this.lapNo = pr.lap; this.lapStart = race;
    }
    // The last lap ends at the line, not at the start of another one.
    if (pr.finish && !this.over) { this.over = true; const t = pr.finish * DT - this.lapStart > 8 ? this.view.laps.last || pr.finish * DT - this.lapStart : 0; if (t > 8 && (!this.lapBest || t < this.lapBest)) { this.lapBest = t; this.set(this.best, `Best lap ${clock(t)}`); } }
    const i = Math.max(0, st.hint), v = me.body.linvel(), along = v.x * sim.track.tx[i] + v.z * sim.track.tz[i];
    this.wrong = along < -5 && st.gear > 0 && !pr.finish && !this.goal.free ? this.wrong + dt : 0; this.flash = Math.max(0, this.flash - dt);
    this.set(this.msg, !connected ? 'Connection lost. Reconnecting' : this.wrong > 0.8 ? 'Wrong way' : this.flash > 0 ? this.cache.get(this.msg) ?? '' : ''); this.msg.classList.toggle('bad', !connected || this.wrong > 0.8);
    const live = Math.round(this.style.live); if (live > 15) this.set(this.drift, `Drift ${live}`); this.drift.classList.toggle('on', live > 15);
    this.set(this.score, (this.style.total + live).toLocaleString('en')); this.set(this.goalEl, race > 0 ? this.goal.live?.() ?? '' : ''); if (this.goal.tone) { const c = `goal ${this.goal.tone()}`; if (this.goalEl.className !== c) this.goalEl.className = c; } this.brief.classList.toggle('off', race > -3.1);
    // Corner warning, early enough to brake.
    let bend = 0; const speed = Math.abs(me.tel.speed), t = sim.track; for (let d = 25; d < 35 + speed * 2.2; d += 6) { const c = t.curvature[(i + Math.round(d / t.step)) % t.count]; if (Math.abs(c) > Math.abs(bend)) bend = c; }
    const sharp = Math.abs(bend) * speed * speed > 21 && Math.abs(bend) > 0.009 && race > 0 && !pr.finish && !(this.goal.free && along < 0) && !me.benched; this.turn.className = `turn${sharp ? ' on' : ''}${this.turn.classList.contains('left') ? ' left' : ''}${Math.abs(bend) > 0.017 ? ' tight' : ''}`; if (sharp) this.turn.classList.toggle('left', bend > 0);
    this.set(this.net, session.online ? `${Math.round(ping)} ms` : '');
  }
  /** Party modes: a car's colour on the board and the map follows its side. */
  private colour(li: HTMLElement, c: SimCar) {
    const v = this.goal.tint!(c) ?? '', name = li.children[1] as HTMLElement; if (name.dataset.c !== v) { name.dataset.c = v; name.style.color = v; }
    const dot = this.dots.get(c.id)?.firstElementChild as SVGElement | undefined; if (dot && v && dot.dataset.c !== v) { dot.dataset.c = v; dot.style.fill = v; } else if (dot && !v && dot.dataset.c) { delete dot.dataset.c; const r = this.view.session.racers.find((x) => x.id === c.id); dot.style.fill = c === this.view.local.car ? '' : `#${(PAINTS.find((p) => p.id === r?.paint) ?? PAINTS[0]).color.toString(16).padStart(6, '0')}`; }
  }
  pop(text: string, pts: number, kind: string) { const e = h('div.' + kind, {}, text, pts ? h('b', {}, `+${pts}`) : null); this.pops.append(e); while (this.pops.children.length > 3) this.pops.firstChild!.remove(); setTimeout(() => e.remove(), 1700); }
  say(t: string) { this.cache.set(this.msg, t); this.msg.textContent = t; this.flash = 2.4; }
  get bestLap() { return this.lapBest; }
}
