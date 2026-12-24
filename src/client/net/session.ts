import type { Room } from '@colyseus/sdk';
import { ROOM_TUNE } from '../../shared/cars';
import { roomSpec } from '../../shared/friend-cars';
import { DT } from '../../shared/constants';
import { NEUTRAL, type DriverInput } from '../../shared/input';
import { clamp } from '../../shared/math';
import { decodeSnapshot, encodeInputs, MSG_INPUT, MSG_PAINT, MSG_SNAPSHOT, type PlayerState, type RoomState, type Snapshot } from '../../shared/protocol';
import { applyRoles, isParty, lapsFor, needsContact, newPartyCar, type PartyCar, type PartyState } from '../../shared/party';
import type { Mode } from '../../shared/series';
import { RaceSim, type SimCar } from '../../shared/sim';
import { getTrack } from '../../shared/tracks';
import { PaintMap } from '../../shared/paint';
import type { Mission } from '../../shared/missions';
import { unpackTraps, type TrapKind } from '../../shared/traps';
import type { MissionDesk, Racer, Session } from '../game/session';

const HISTORY = 256, TARGET_MARGIN = 3, MAX_REPLAY = 45;
interface Offset { x: number; y: number; z: number }

/** Client-side prediction of the whole race. The client runs slightly ahead of the server, so that its inputs arrive in time.
 *  Each snapshot rewinds every car to the server's truth and replays up to the present; leftover error is blended out. */
export class NetSession implements Session {
  readonly sim: RaceSim; readonly racers: Racer[] = []; readonly localId: number; readonly online = true;
  alpha = 0; physicsMs = 0; onTick?: () => void; onRebase?: () => void;
  readonly stats = { correction: 0, replay: 0, margin: 0, inRate: 0, outRate: 0, inBytes: 0 };
  private acc = 0; private started = false; private inputs: DriverInput[] = Array(HISTORY).fill(NEUTRAL);
  private pending?: Snapshot; private lastSnap = -1; private margin = TARGET_MARGIN; private offsets = new Map<number, Offset>();
  private count = { in: 0, out: 0, bytes: 0, t: performance.now() }; private off: () => void; private unsent = 0; private coarse = 0;

  constructor(private room: Room<any, RoomState>) {
    const s = room.state, players = ([...s.players.entries()] as [string, PlayerState][]).sort((a, b) => a[1].grid - b[1].grid || a[1].slot - b[1].slot);
    // Prediction must run the race the server runs, house rules included.
    this.sim = new RaceSim(getTrack(s.track), lapsFor(s.mode as Mode, s.laps), { items: s.items, contact: s.contact || needsContact(s.mode) }); this.sim.finishedGhosts = true;
    this.localId = s.players.get(room.sessionId)!.slot;
    players.forEach(([, p], i) => {
      this.racers.push({ id: p.slot, name: p.name, car: p.car, paint: p.paint, human: true });
      this.sim.addCar(p.slot, p.car, isParty(s.mode) ? p.grid : i, ROOM_TUNE); this.offsets.set(p.slot, { x: 0, y: 0, z: 0 });
    });
    if (isParty(s.mode)) this.party = { mode: s.mode, holder: -1, due: 0, over: 0, won: 0, cars: new Map(), traps: [], paint: s.mode === 'paint' ? new PaintMap(this.sim.track) : undefined };
    if (s.mode === 'mission') this.mission = { options: [], have: 0, ok: false, guesses: new Map(), guess: (slot, n) => { this.mission!.guesses.set(slot, n); room.send('guess', { slot, n }); } };
    this.offs = [room.onMessage(MSG_PAINT, (b: Uint8Array) => this.party?.paint?.apply(b)),
      room.onMessage('mission', (m: { mine: Mission; options: [number, Mission[]][] }) => { if (this.mission) Object.assign(this.mission, { mine: m.mine, options: m.options }); }),
      room.onMessage('have', (m: { have: number; ok: boolean }) => { if (this.mission) Object.assign(this.mission, m); })];
    this.syncParty(); this.syncTunes();
    this.off = room.onMessage(MSG_SNAPSHOT, (b: Uint8Array) => {
      const snap = decodeSnapshot(b);
      this.count.in++; this.count.bytes += b.byteLength;
      if (snap.tick > this.lastSnap) { this.pending = snap; this.lastSnap = snap.tick; }
    });
  }
  /** The referee's state, as the server last sent it. */
  readonly party?: PartyState;
  /** Secret mission: this player's own, sent to nobody else. */
  readonly mission?: MissionDesk; private offs: (() => void)[] = [];
  drop(kind: TrapKind, target: number) { this.room.send('drop', { kind, target }); }
  private trapsWas = '';
  private syncParty() {
    const g = this.party, s = this.room.state; if (!g || (s.phase !== 'loading' && s.phase !== 'race' && s.phase !== 'results')) return;
    g.holder = s.holder === 255 ? -1 : s.holder; g.due = s.due; g.over = s.over; g.won = s.won;
    if (s.traps !== this.trapsWas || this.party!.traps.some((t) => t.hit)) { this.trapsWas = s.traps; unpackTraps(s.traps, g.traps, this.sim.tick); }
    s.players.forEach((p: PlayerState) => { let c: PartyCar | undefined = g.cars.get(p.slot); if (!c) g.cars.set(p.slot, (c = newPartyCar())); c.team = p.team; c.lives = p.lives; c.out = p.out; c.tags = p.tags; c.score = p.score; });
    applyRoles(this.sim, g);
  }
  offset(c: SimCar) { return this.offsets.get(c.id)!; }

  /** Handling each car was last built with: a player's own admin changes, as the server applies them. */
  private tunes = new Map<number, string>();
  private syncTunes() {
    this.room.state.players.forEach((p: PlayerState) => {
      const random = this.room.state.random, was = this.tunes.get(p.slot) ?? (random ? undefined : ''), c = this.sim.cars.find((x) => x.id === p.slot);
      if (!c || p.tune === was || c.spec.id !== p.car) return;
      this.tunes.set(p.slot, p.tune); this.sim.retune(c, roomSpec(p.car, p.tune, random));
    });
  }

  update(dt: number, sample: () => DriverInput) {
    if (this.room.state.startTick) this.sim.startTick = this.room.state.startTick;
    this.syncTunes(); this.syncParty();
    if (this.pending) { const s = this.pending; this.pending = undefined; this.reconcile(s); }
    const f = Math.exp(-dt * 9);
    for (const o of this.offsets.values()) { o.x *= f; o.y *= f; o.z *= f; }
    if (!this.started) return;
    // Nudge local time so that inputs keep arriving a few ticks early.
    // Slow machines send several ticks at once, so they need a longer lead.
    this.coarse += (clamp(dt / DT - 1, 0, 6) - this.coarse) * 0.05;
    const rate = 1 + clamp((TARGET_MARGIN + this.coarse - this.margin) * 0.012, -0.05, 0.05);
    this.acc = Math.min(this.acc + dt * rate, 0.12);
    while (this.acc >= DT) {
      this.acc -= DT;
      // Without news from the server, stop predicting rather than invent a race.
      if (this.sim.tick - this.lastSnap > MAX_REPLAY) continue;
      const t = performance.now();
      this.inputs[this.sim.tick % HISTORY] = sample();
      this.applyLocal(); this.sim.step();
      this.physicsMs += (performance.now() - t - this.physicsMs) * 0.05;
      if (++this.unsent >= 2) this.send();
      this.onTick?.();
    }
    this.alpha = this.acc / DT;
    const n = performance.now();
    if (n - this.count.t > 1000) {
      const k = 1000 / (n - this.count.t);
      Object.assign(this.stats, { inRate: this.count.in * k, outRate: this.count.out * k, inBytes: this.count.bytes * k });
      this.count = { in: 0, out: 0, bytes: 0, t: n };
    }
  }

  private applyLocal() {
    const me = this.sim.cars.find((c) => c.id === this.localId);
    if (me) me.input = this.inputs[this.sim.tick % HISTORY];
  }
  private send() {
    this.unsent = 0;
    if (!this.room.connection.isOpen) return;
    const first = Math.max(0, this.sim.tick - 4), list: DriverInput[] = [];
    for (let t = first; t < this.sim.tick; t++) list.push(this.inputs[t % HISTORY]);
    this.room.sendBytes(MSG_INPUT, encodeInputs(first, list)); this.count.out++;
  }

  private reconcile(snap: Snapshot) {
    const { sim } = this, now = sim.tick;
    const mine = snap.cars.find((c) => c.id === this.localId);
    if (mine) this.margin += (mine.margin - this.margin) * (Math.abs(mine.margin - this.margin) > 12 ? 1 : 0.12);
    this.stats.margin = this.margin;
    // First snapshot, or far out of step (suspended tab, reconnect): jump to a sensible lead.
    const lead = now - snap.tick, jump = !this.started || lead < 0 || lead > MAX_REPLAY || this.margin < -10;
    const before = new Map(sim.cars.map((c) => [c.id, { ...c.body.translation(), impact: c.tel.impact }]));
    for (const c of [...sim.cars]) if (!snap.cars.some((s) => s.id === c.id)) c.active = false;
    for (const s of snap.cars) {
      const c = sim.cars.find((x) => x.id === s.id); if (!c) continue;
      c.active = true; sim.load(c, s.state); c.input = s.input;
    }
    sim.tick = snap.tick;
    let to = now;
    if (jump) {
      const wanted = !this.started ? Math.ceil(this.rttTicks()) + TARGET_MARGIN : clamp(lead + TARGET_MARGIN - Math.round(this.margin), TARGET_MARGIN, MAX_REPLAY - 5);
      to = snap.tick + Math.min(MAX_REPLAY - 5, wanted);
      for (let t = Math.max(snap.tick, now); t < to; t++) this.inputs[t % HISTORY] = NEUTRAL;
      this.margin = TARGET_MARGIN; this.started = true;
    }
    const t0 = performance.now();
    while (sim.tick < to) { this.applyLocal(); sim.step(); }
    this.stats.replay = performance.now() - t0;
    for (const c of sim.cars) {
      const b = before.get(c.id)!, p = c.body.translation(), o = this.offsets.get(c.id)!;
      c.tel.impact = b.impact; // replayed collisions were already heard and seen
      const ex = b.x - p.x, ey = b.y - p.y, ez = b.z - p.z, e = Math.hypot(ex, ey, ez);
      if (c.id === this.localId) this.stats.correction = e;
      if (jump || e > 9) o.x = o.y = o.z = 0; else { o.x += ex; o.y += ey; o.z += ez; }
    }
    this.onRebase?.();
  }
  rtt = 60;
  private rttTicks() { return this.rtt / 1000 / DT; }
  dispose() { this.off(); for (const f of this.offs) f(); this.sim.dispose(); }
}
