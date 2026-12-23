import { DT, TICK_RATE } from '../../shared/constants';
import { placing } from '../../shared/party';
import { TRAP_INFO } from '../../shared/traps';
import type { SimCar } from '../../shared/sim';
import type { GameAudio } from '../audio/audio';
import { h } from '../ui/dom';
import { rivalOf } from './rivals';
import type { Session } from './session';
import type { Settings } from './settings';

const pick = <T>(l: T[], last?: T) => { const o = l.length > 1 ? l.filter((x) => x !== last) : l; return o[Math.floor(Math.random() * o.length)]; };
/** Seconds of quiet before the commentator fills the silence, and the least time between two lines. */
const QUIET = 13, REST = 1.6;
/** Voices that suit it best, first match wins. Only voices on this computer are used: online ones would send every driver's name to somebody else's server. */
const VOICES = [/daniel|arthur|oliver|george|ryan/i, /en[-_]gb/i, /guy|david|mark|alex|aaron|fred/i, /^en/i];

/** Calls the race with the drivers' names, as a voice and as a caption. It only reads the session: nothing it does can change
 *  a race. Big moments cut in, small ones wait for a pause, and a line that comes too late is dropped. */
export class Commentator {
  readonly el = h('div.comment', { ariaLive: 'off' }); private text = h('p');
  private t = 0; private saidAt = -9; private until = 0; private prio = 0; private last = ''; private next = 0; private spoke = new Map<string, number>();
  private order: number[] = []; private since = new Map<number, number>(); private battle = 0; private started = false; private finalLap = false; private ended = false; private finished = new Set<number>(); private knocks = new Map<number, number>(); private outs = new Set<number>(); private holder = -1; private traps = new Map<number, number>(); private lives = new Map<number, number>(); private hints = 0; private topPaint = -1;
  private voice?: SpeechSynthesisVoice; private talks = false;

  constructor(private session: Session, private settings: Settings, private audio: GameAudio) {
    this.el.append(this.text); if (settings.commentary === 'off') return; this.findVoice();
    // The first words a browser speaks can hold up a frame, so it says nothing, quietly, before the lights.
    if (this.voice && settings.commentary === 'voice') try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; u.voice = this.voice; speechSynthesis.cancel(); speechSynthesis.speak(u); } catch { /* captions remain */ }
  }
  private findVoice() {
    if (typeof speechSynthesis === 'undefined') return; const list = speechSynthesis.getVoices().filter((v) => v.localService && /^en/i.test(v.lang));
    for (const p of VOICES) { const v = list.find((x) => p.test(x.name) || p.test(x.lang)); if (v) { this.voice = v; return; } }
  }
  private name(id: number) { const r = this.session.racers.find((x) => x.id === id); return !r ? 'Somebody' : r.human ? r.name : r.name.split(' ')[0]; }

  /** Says a line. `prio` 3 cuts in, 2 follows at the next breath, 1 and 0 only into silence. */
  say(lines: string[], prio: number, topic = '') {
    if (this.settings.commentary === 'off' || this.ended) return; if (topic && this.t - (this.spoke.get(topic) ?? -99) < 9 && prio < 3) return;
    if (this.t < this.until ? prio < 3 || this.prio >= 3 : prio < 2 && this.t - this.until < REST) return;
    const line = pick(lines, this.last); this.last = line; this.prio = prio; this.saidAt = this.t; if (topic) this.spoke.set(topic, this.t);
    this.until = this.t + Math.max(1.5, line.length / 15.5); this.text.textContent = line; this.el.className = 'comment'; void this.el.offsetWidth; this.el.className = 'comment on';
    const vol = this.settings.master * this.settings.voice; if (this.settings.commentary !== 'voice' || typeof speechSynthesis === 'undefined' || vol < 0.01) return;
    if (!this.voice) this.findVoice(); if (!this.voice) return;
    try {
      const u = new SpeechSynthesisUtterance(line); u.voice = this.voice; u.lang = this.voice.lang; u.volume = Math.min(1, vol * 1.2); u.rate = prio >= 2 ? 1.22 : 1.12; u.pitch = prio >= 3 ? 1.15 : prio >= 2 ? 1.06 : 1;
      u.onstart = () => { this.talks = true; this.audio.duck = true; }; u.onend = u.onerror = () => { this.talks = false; this.audio.duck = false; if (this.t > this.until - 0.3) this.until = Math.min(this.until, this.t); }; speechSynthesis.cancel(); speechSynthesis.speak(u);
    } catch { /* captions remain */ }
  }

  update(dt: number) {
    this.t += dt; if (this.settings.commentary === 'off') return;
    if (!this.talks && this.t > this.until + 0.9 && this.el.className !== 'comment') this.el.className = 'comment';
    if (this.ended || (this.next -= dt) > 0) return; this.next = 0.2; // five looks a second are plenty
    const { sim, party: g } = this.session, me = this.session.localId, race = (sim.tick - sim.startTick) * DT, n = (id: number) => this.name(id), field = sim.cars.filter((c) => c.active);
    if (race < 0) { if (!this.started && race > -9 && this.saidAt < 0) this.intro(); return; }
    if (!this.started) { this.started = true; this.order = sim.ranking().map((c) => c.id); this.say(field.length > 1 ? ['And they are away!', 'Off they go!', 'Green light, and what a noise!', 'Here we go!'] : ['Off you go. The road is all yours.', 'Clear road. Make it count.'], 3); return; }
    const rank = (g?.mode === 'paint' ? placing(sim, g) : sim.ranking()).filter((c) => !c.benched), left = rank.filter((c) => c.active && !c.benched);

    // --- Knocked round by a spin
    for (const c of field) if (c.knocked.by >= 0 && c.knocked.tick > sim.tick - 40 && c.knocked.tick - (this.knocks.get(c.id) ?? -999) > 120) { this.knocks.set(c.id, c.knocked.tick); const a = n(c.knocked.by), b = n(c.id); this.say([`Oh! ${a} spins ${b} right round!`, `${b} has been sent flying by ${a}!`, `That is brutal! ${a} takes out ${b}!`], 2, 'spin'); }
    if (g) this.party(g, n, left);

    // --- Across the line
    for (const c of rank) if (c.progress.finish && !this.finished.has(c.id)) {
      this.finished.add(c.id); const k = this.finished.size, name = n(c.id), was = this.session.racers.find((r) => r.id === (c.id === me ? rank[1]?.id : c.id));
      if (k === 1) this.say(field.length < 2 ? ['And that is the flag. Nicely done.'] : [`${name} wins it! What a drive!`, `It is ${name}! ${name} takes the flag!`, `Nobody could stop ${name} today!`], 3);
      else if (c.id === me && was) this.say(k === 2 ? [`${name} comes home second. So close!`] : k === field.length ? [`And here, at long last, is ${name}.`, `${name} brings up the rear. The crowd went home.`] : [`${name} finishes, and lives to fight another day.`], 2);
      return;
    }
    if (g?.mode === 'paint' || g?.mode === 'cops' || g?.mode === 'bomb') return this.filler(rank, n, race);

    // --- Places changing hands, once they have held for a moment
    const now = rank.map((c) => c.id), lead = now[0];
    for (const id of now) { const i = now.indexOf(id), was = this.order.indexOf(id); if (i !== was) this.since.set(id, (this.since.get(id) ?? 0) + 0.2); else this.since.delete(id); }
    const up = now.find((id) => (this.since.get(id) ?? 0) > 0.9 && this.order.indexOf(id) > now.indexOf(id));
    if (up !== undefined && race > 4) {
      const i = now.indexOf(up), over = n(now[i + 1] ?? up); this.order = now; this.since.clear();
      if (up === lead) this.say([`${n(up)} takes the lead!`, `New leader! ${n(up)} goes through!`, `${n(up)} sweeps past ${over} into first!`], 2, 'lead');
      else if (up === me || now[i + 1] === me || i < 3) this.say([`${n(up)} gets past ${over}!`, `Lovely move by ${n(up)} on ${over}.`, `${over} had no answer to ${n(up)} there.`], 1, 'pass');
      return;
    }
    if (!this.finalLap && sim.laps > 1 && !(g && sim.laps > 90) && rank[0]?.progress.lap === sim.laps) { this.finalLap = true; const gap = this.gap(rank[0], rank[1]); this.say(rank[1] ? [`Final lap! ${n(lead)} leads ${n(rank[1].id)} by ${gap.toFixed(1)} seconds.`, `Last lap! ${n(rank[1].id)} is running out of road to catch ${n(lead)}.`] : ['Final lap. Everything you have got.'], 2); return; }

    // --- Two cars nose to tail
    let a: SimCar | undefined, b: SimCar | undefined, close = 9;
    for (let i = 1; i < left.length; i++) { const d = this.gap(left[i - 1], left[i]); if (left[i].progress.finish || left[i - 1].progress.finish) continue; const w = d - (left[i].id === me || left[i - 1].id === me ? 0.25 : 0) - (i === 1 ? 0.15 : 0); if (d < 0.6 && w < close) { close = w; a = left[i - 1]; b = left[i]; } }
    this.battle = b ? this.battle + 0.2 : 0;
    if (a && b && this.battle > 3 && race > 10) { this.battle = 0; const x = n(b.id), y = n(a.id); this.say([`${x} is all over the back of ${y}!`, `${x} can read ${y}'s number plate from there.`, `${y} is seeing nothing but ${x} in the mirrors.`, `Nothing between ${y} and ${x}!`, `${x} is looking left, looking right. ${y} slams the door!`], 1, 'battle'); return; }
    this.filler(rank, n, race);
  }

  private gap(a?: SimCar, b?: SimCar) { return a && b ? Math.max(0, (this.session.sim.distance(a) - this.session.sim.distance(b)) / Math.max(18, Math.abs(b.tel.speed))) : 0; }
  private intro() {
    const { sim, racers, localId, party } = this.session, me = this.name(localId), track = sim.track.def.name, r = racers.filter((x) => x.id !== localId).map((x) => ({ x, r: rivalOf(this.settings, x.name, !x.human) })).filter((q) => q.r && Math.abs(q.r.run) > 1).sort((a, b) => Math.abs(b.r!.run) - Math.abs(a.r!.run))[0];
    if (r?.r) { const run = r.r.run, x = this.name(r.x.id); this.say(run < 0 ? [`${x} has beaten ${me} ${-run} times in a row. Does it end here?`, `${me} has ${-run} losses to ${x} to put right today.`] : [`${me} has beaten ${x} ${run} times running. ${x} wants this one badly.`], 2); return; }
    this.say(party?.mode === 'mission' ? ['Everybody here is hiding something. Watch closely.'] : party?.mode === 'bomb' ? ['One bomb, too many drivers. Welcome to Hot Bomb.'] : party?.mode === 'cops' ? ['Sirens are warming up. Robbers, get ready to run.'] : party?.mode === 'paint' ? ['Fresh tyres, fresh paint. Let us ruin a perfectly good road.'] : racers.length > 1 ? [`Welcome to ${track}. ${racers.length} cars, one winner.`, `${track} is ready, and so are we.`] : [`Welcome to ${track}.`], 1);
  }
  /** Something to say when nothing has happened for a while. */
  private filler(rank: SimCar[], n: (id: number) => string, race: number) {
    if (this.t - Math.max(this.until, this.saidAt) < QUIET || race < 14 || this.session.party?.over) return; const g = this.session.party, a = rank[0], b = rank[1], lines: string[] = [];
    if (g?.mode === 'paint' && g.paint) lines.push(`${n(a.id)} owns ${Math.round(g.paint.share(a.id) * 100)} percent of this road.`, `It looks like an accident in a paint shop out there.`);
    else if (g?.mode === 'cops') { const free = [...g.cars.values()].filter((p) => p.team === 2).length; lines.push(`${free} still free, and the sirens are not getting any quieter.`); }
    else if (g?.mode === 'bomb') lines.push('Everybody wants to be somewhere else right now.');
    else if (b && !a.progress.finish) { const d = this.gap(a, b); lines.push(d > 3 ? `${n(a.id)} is ${d.toFixed(0)} seconds clear, and enjoying the view.` : `${n(a.id)} leads, but ${n(b.id)} is only ${d.toFixed(1)} seconds back.`); const last = rank.at(-1)!; if (rank.length > 3 && last !== b) lines.push(`Spare a thought for ${n(last.id)}, at the back.`); }
    else if (!b) lines.push('Nice and tidy so far.'); const v = Math.max(...rank.map((c) => c.tel.speed)), fast = rank.find((c) => c.tel.speed === v); if (fast && v > 62 && rank.length > 1) lines.push(this.settings.units === 'kmh' ? `${n(fast.id)} is doing ${Math.round(v * 3.6)} down there!` : `${n(fast.id)} is doing ${Math.round(v * 2.237)} miles an hour down there!`);
    if (lines.length) this.say(lines, 0);
  }
  private party(g: NonNullable<Session['party']>, n: (id: number) => string, left: SimCar[]) {
    const { sim } = this.session;
    if (g.holder !== this.holder) { const from = this.holder; this.holder = g.holder; if (g.holder >= 0) this.say(from >= 0 ? [`${n(from)} hands it to ${n(g.holder)}!`, `${n(g.holder)} has the bomb now! Everybody scatter!`, `Special delivery for ${n(g.holder)}!`] : [`${n(g.holder)} has the bomb!`, `Tick tock, ${n(g.holder)}.`], 2, 'bomb'); }
    for (const [id, p] of g.cars) {
      const was = this.lives.get(id); if (was !== undefined && p.lives < was && p.lives > 0) this.say([`Contact! ${n(id)} has ${p.lives} left.`, `The police get a piece of ${n(id)}!`], 1, 'bump'); this.lives.set(id, p.lives);
      if (!p.out || this.outs.has(id)) continue; this.outs.add(id);
      this.say(g.mode === 'bomb' ? [`Boom! ${n(id)} is no longer with us!`, `And there goes ${n(id)}!`] : g.mode === 'cops' ? [`Got them! ${n(id)} is busted!`, `${n(id)} is nicked, and swaps sides!`] : [`${n(id)} is out! ${left.length} ${left.length === 1 ? 'remains' : 'remain'}.`, `Goodbye, ${n(id)}. The rest live on.`], 3);
    }
    for (const t of g.traps) {
      const seen = this.traps.get(t.id); if (seen === undefined) { this.traps.set(t.id, t.hit); this.say([`${n(t.by)} has left something on the road!`, `${TRAP_INFO[t.kind].name} on the road, courtesy of ${n(t.by)}.`], 1, 'trap'); }
      else if (t.hit && t.hit !== seen && (!seen || t.hit - seen > 40)) { this.traps.set(t.id, t.hit); this.say(t.kind === 0 ? [`${n(t.who)} finds the oil! Round it goes!`, `Slippery! ${n(t.who)} never saw it.`] : t.kind === 1 ? [`${n(t.who)} goes bowling with the cones!`] : [`That was no shortcut, ${n(t.who)}!`], 2, 'caught'); }
    }
    if (g.mode === 'paint' && g.paint && sim.tick % TICK_RATE < 15) { const top = placing(sim, g)[0]; if (top && top.id !== this.topPaint && g.paint.share(top.id) > 0.03) { const first = this.topPaint < 0; this.topPaint = top.id; if (!first) this.say([`${n(top.id)} now owns the most road!`, `The road is turning ${n(top.id)}'s colour!`], 2, 'paint'); } if (g.due - sim.tick < 30 * TICK_RATE && !this.finalLap && !g.over) { this.finalLap = true; this.say(['Thirty seconds left. Paint like you mean it!'], 2); } }
    if (g.mode === 'mission' && this.hints < 2 && sim.tick - sim.startTick > (this.hints * 35 + 25) * TICK_RATE) { this.hints++; this.say(['Somebody out there is driving very strangely.', 'Is that a mistake, or is that a mission?', 'I would keep an eye on whoever is at the back.'], 1); }
    if (g.over && g.mode !== 'team' && g.mode !== 'mission' && !this.finished.size) { this.finished.add(-1); const top = placing(sim, g)[0]; this.say(g.mode === 'cops' ? (g.won === 1 ? ['Every robber caught. The cops win!'] : ['Time is up! The robbers get away with it!']) : g.mode === 'paint' ? [`Time! ${n(top.id)} owns the road!`] : [`${n(top.id)} is the last one standing!`], 3); }
  }
  /** Ghost races and rival banners speak through here as well. */
  dispose() { this.ended = true; this.audio.duck = false; if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel(); this.el.remove(); }
}
