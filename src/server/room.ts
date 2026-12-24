import { Room, matchMaker, type AuthContext, type Client } from '@colyseus/core';
import { CARS, PAINTS, ROOM_TUNE } from '../shared/cars';
import { drawCars, roomSpec } from '../shared/friend-cars';
import { tuneFor } from '../shared/tuning';
import { COUNTDOWN_TICKS, DT, MAX_PLAYERS, SNAPSHOT_EVERY } from '../shared/constants';
import { DriftMeter } from '../shared/drift-meter';
import { NEUTRAL, type DriverInput } from '../shared/input';
import { decodeInputs, encodeSnapshot, MSG_INPUT, MSG_PAINT, MSG_SNAPSHOT, PlayerState, RoomState, type CarSnapshot, type JoinOptions, type Phase } from '../shared/protocol';
import { GUESS_TIME, missionScore, type Reveal } from '../shared/missions';
import { awardMission, awardParty, EPILOGUE, gridFor, isParty, lapsFor, MODE_INFO, needsContact, Party, pickSides, placing, teamScore, teamWinner } from '../shared/party';
import { award, driftOrder, MODES, resetSeries, SERIES, type Mode } from '../shared/series';
import { TRAP_INFO, type TrapKind } from '../shared/traps';
import { initPhysics, RaceSim, STATE_FLOATS, type SimCar } from '../shared/sim';
import { DEFAULT_TRACK, getTrack, TRACKS } from '../shared/tracks';
import { logPlayer } from './log';
import { onRules, randomCars } from './rules';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I
const RECONNECT_SECONDS = 30, LOADING_LIMIT = 4 * 60_000, FINISH_WINDOW = 40 * 60, RACE_LIMIT = 12 * 60 * 60, IDLE_LIMIT = 20 * 60_000;
const REACTIONS = 8, REACT_REST = 350; // emoji a player can send, and the shortest pause between two, ms
const MAX_LEAD = 60; // ticks an input may lie in the future

interface Driver { car: SimCar; sessionId: string; inputs: Map<number, DriverInput>; last: DriverInput; lastTick: number; drift: DriftMeter; /** Tick of the input in `last`. */ from: number }

async function freeCode(): Promise<string> {
  for (;;) {
    const code = Array.from({ length: 5 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');
    if (!(await matchMaker.query({ roomId: code })).length) return code;
  }
}
const cleanName = (s: unknown) => (typeof s === 'string' ? s.replace(/[^\p{L}\p{N} ._'-]/gu, '').trim().slice(0, 16) : '') || 'Driver';

/** Authoritative race room. Clients send inputs only; positions, laps and results are computed here. */
export class RaceRoom extends Room<{ state: RoomState }> {
  maxClients = MAX_PLAYERS;
  state = new RoomState() as RoomState;
  private sim?: RaceSim; private drivers: Driver[] = [];
  /** Runs the party modes; absent in a race or a drift battle. */
  private party?: Party;
  private clockStart = 0; private loadingSince = 0; private firstFinish = 0; private idleSince = Date.now();

  messages = {
    ready: (client: Client, v: unknown) => { const p = this.me(client); if (p && this.phase === 'lobby') p.ready = v === true; },
    car: (client: Client, v: { car?: string; paint?: string; tune?: unknown }) => {
      const p = this.me(client); if (!p || this.phase !== 'lobby') return;
      if (PAINTS.some((c) => c.id === v?.paint)) p.paint = v.paint!;
      if (CARS.some((c) => c.id === v?.car)) this.own.set(client.sessionId, { car: v.car!, tune: v.tune });
      if (this.state.random) return; // remembered for when the owner lets everyone pick again
      p.car = this.own.get(client.sessionId)!.car; p.tune = tuneFor(p.car, v?.tune);
    },
    // The player's admin panel changed their own handling. Allowed mid-race: only their car changes, here and on every client.
    tune: (client: Client, v: unknown) => {
      const p = this.me(client); if (!p) return;
      p.tune = tuneFor(p.car, v, this.state.random);
      const d = this.drivers.find((x) => x.sessionId === client.sessionId);
      if (d && this.sim && p.car === d.car.spec.id) this.sim.retune(d.car, roomSpec(p.car, p.tune, this.state.random));
    },
    track: (client: Client, v: unknown) => {
      if (!this.isHost(client) || this.phase !== 'lobby' || typeof v !== 'string' || !Object.hasOwn(TRACKS, v)) return;
      this.state.track = v; this.state.laps = TRACKS[v].laps;
      this.state.players.forEach((p: PlayerState) => { p.ready = false; });
    },
    laps: (client: Client, v: unknown) => {
      if (!this.isHost(client) || this.phase !== 'lobby' || typeof v !== 'number') return;
      this.state.laps = Math.round(Math.max(1, Math.min(9, v)));
      this.unready();
    },
    mode: (client: Client, v: unknown) => {
      if (!this.isHost(client) || this.phase !== 'lobby' || !MODES.includes(v as Mode)) return;
      this.state.mode = v as Mode; this.unready();
      this.state.span = MODE_INFO[v as Mode].span?.usual ?? 0; this.state.players.forEach((p: PlayerState) => { p.team = 0; });
    },
    span: (client: Client, v: unknown) => {
      if (!this.isHost(client) || this.phase !== 'lobby' || !MODE_INFO[this.state.mode as Mode].span?.options.some(([s]) => s === v)) return;
      this.state.span = v as number; this.unready();
    },
    // Team race: the side a player asks for, 0 to be put where one is needed.
    team: (client: Client, v: unknown) => { const p = this.me(client); if (p && this.phase === 'lobby' && this.state.mode === 'team' && (v === 0 || v === 1 || v === 2)) p.team = v; },
    react: (client: Client, v: unknown) => {
      const p = this.me(client), now = Date.now(); if (!p || this.phase === 'lobby' || !Number.isInteger(v) || (v as number) < 0 || (v as number) >= REACTIONS || now - (this.reactedAt.get(client.sessionId) ?? 0) < REACT_REST) return;
      this.reactedAt.set(client.sessionId, now); this.broadcast('react', { slot: p.slot, n: v });
    },
    rules: (client: Client, v: { items?: unknown; contact?: unknown }) => {
      if (!this.isHost(client) || this.phase !== 'lobby') return;
      if (typeof v?.items === 'boolean') this.state.items = v.items;
      if (typeof v?.contact === 'boolean') this.state.contact = v.contact;
      this.unready();
    },
    // Locked while a series runs, so nobody's points change meaning half way through; reset ends it early.
    rounds: (client: Client, v: unknown) => {
      if (!this.isHost(client) || this.phase !== 'lobby' || this.midSeries || typeof v !== 'number' || !SERIES.includes(v)) return;
      this.state.rounds = v; this.newSeries(); this.unready();
    },
    reset: (client: Client) => { if (this.isHost(client) && this.phase === 'lobby') this.newSeries(); },
    start: (client: Client) => { if (this.isHost(client) && this.phase === 'lobby') this.startLoading(client); },
    loaded: (client: Client, race: unknown) => { const p = this.me(client); if (p && race === this.state.race) { p.loaded = true; this.brief(client); } },
    // Out of a party game: something nasty for the car this player rides along with.
    drop: (client: Client, v: { kind?: unknown; target?: unknown }) => {
      const p = this.me(client), k = v?.kind; if (!p || this.phase !== 'race' || !this.party || !this.sim || !Number.isInteger(k) || !TRAP_INFO[k as number]) return;
      this.party.drop(this.sim, p.slot, k as TrapKind, Number(v.target));
    },
    // Secret mission: which of the three this player thinks somebody had. Open once their own race is run.
    guess: (client: Client, v: { slot?: unknown; n?: unknown }) => {
      const d = this.drivers.find((x) => x.sessionId === client.sessionId); if (!d || this.phase !== 'race' || !this.party?.book || !(d.car.progress.finish || this.state.over)) return;
      const slot = Number(v?.slot), n = Number(v?.n); if (slot === d.car.id || !this.party.book.given.has(slot) || !(n >= 0 && n < 3)) return;
      let mine = this.guesses.get(client.sessionId); if (!mine) this.guesses.set(client.sessionId, (mine = new Map())); mine.set(slot, n);
    },
    kick: (client: Client, id: unknown) => {
      if (this.isHost(client) && (this.phase === 'lobby' || this.phase === 'loading') && id !== client.sessionId) this.remove(id, 4100);
    },
    rematch: (client: Client) => { if (this.isHost(client) && this.phase === 'results') this.toLobby(); },
    ping: (client: Client, v: unknown) => { const p = this.me(client); if (p && typeof v === 'number') p.ping = Math.max(0, Math.min(9999, Math.round(v))); },
  };

  /** The car each player chose in their garage, by session: what they drive when cars are not dealt at random. */
  private own = new Map<string, { car: string; tune: unknown }>();
  /** Random cars: a new one for everybody, and never the one they had. */
  private deal() {
    const all = [...this.state.players.values()] as PlayerState[], cars = drawCars(all.map((p) => p.car));
    all.forEach((p, i) => { p.car = cars[i]; p.tune = ''; });
  }
  /** The owner's rule reaches a room between races only, so nobody's car changes under them. */
  private followRules() {
    if (this.phase !== 'lobby' || this.state.random === randomCars()) return;
    this.state.random = randomCars(); this.unready();
    if (this.state.random) this.deal();
    else this.state.players.forEach((p: PlayerState, id: string) => { const o = this.own.get(id)!; p.car = o.car; p.tune = tuneFor(o.car, o.tune); });
    this.broadcast('notice', this.state.random ? 'Random cars are on. Everyone was given one.' : 'Random cars are off. Pick your own.');
  }
  private offRules?: () => void;

  private reactedAt = new Map<string, number>();
  /** Secret mission: the picks of each player, by session and then by slot. */
  private guesses = new Map<string, Map<number, number>>();
  /** What only this player may know, and the road as painted so far: sent once their race is up, and again after a reload. */
  private brief(client: Client) {
    const d = this.drivers.find((x) => x.sessionId === client.sessionId), book = this.party?.book; if (!d) return;
    if (book) client.send('mission', { mine: book.given.get(d.car.id), options: book.options(d.car.id) });
    const all = this.party?.paint?.take(true); if (all) client.send(MSG_PAINT, all);
  }
  /** Removed players get no reconnection window, so nobody waits for them. */
  private removed = new Set<string>();
  private remove(id: unknown, code: number) {
    const c = this.clients.find((x) => x.sessionId === id); if (!c) return;
    this.removed.add(c.sessionId); c.leave(code);
  }

  private receiveInputs(client: Client, b: Uint8Array) {
    const d = this.drivers.find((x) => x.sessionId === client.sessionId), m = decodeInputs(b), sim = this.sim;
    if (!d || !m || !sim) return;
    m.list.forEach((input, k) => {
      const tick = m.first + k;
      if (tick > sim.tick + MAX_LEAD) return;
      d.lastTick = Math.max(d.lastTick, tick);
      if (tick >= sim.tick) { if (!d.inputs.has(tick)) d.inputs.set(tick, input); }
      // Arrived too late for its own tick (lag spike, slow frame): still the player's newest intent, so use it now
      // instead of holding an older input. Without this a laggy player keeps coasting on stale steering and throttle.
      else if (tick > d.from) { d.last = input; d.from = tick; }
    });
  }

  private get phase() { return this.state.phase as Phase; }
  private me(c: Client): PlayerState | undefined { return this.state.players.get(c.sessionId); }
  private isHost(c: Client) { return this.state.host === c.sessionId; }
  private get midSeries() { return this.state.round > 0 && this.state.round < this.state.rounds; }
  private unready() { this.state.players.forEach((p: PlayerState) => { p.ready = false; }); }
  private newSeries() { this.state.round = 0; resetSeries(this.state.players.values() as Iterable<PlayerState>); }

  async onCreate(o: JoinOptions) {
    await initPhysics();
    this.roomId = await freeCode();
    await this.setPrivate(true);
    this.maxMessagesPerSecond = 150;
    this.patchRate = 50;
    const track = typeof o.track === 'string' && Object.hasOwn(TRACKS, o.track) ? o.track : DEFAULT_TRACK;
    this.state.phase = 'lobby'; this.state.track = track; this.state.laps = TRACKS[track].laps; this.state.host = ''; this.state.startTick = 0; this.state.race = 0;
    this.state.mode = 'race'; this.state.rounds = 1; this.state.round = 0; this.state.items = true; this.state.contact = true;
    this.state.span = 0; this.state.random = randomCars(); this.offRules = onRules(() => this.followRules()); this.clearParty();
    this.onMessageBytes(MSG_INPUT, (c: Client, b: Uint8Array) => this.receiveInputs(c, b));
    this.setTimestep(() => this.update(), 1000 / 120);
  }

  /** Addresses for the server log only. Never put them in the room state: that is sent to every player. */
  private ips = new Map<string, string | undefined>();
  /** Lets everyone in; it is the only hook that sees the address. */
  onAuth(client: Client, _o: JoinOptions, ctx: AuthContext) { this.ips.set(client.sessionId, ctx.ip); return true; }

  onJoin(client: Client, o: JoinOptions) {
    const used = new Set<number>(); this.state.players.forEach((p: PlayerState) => used.add(p.slot));
    const p = new PlayerState() as PlayerState, car = CARS.find((c) => c.id === o?.car)?.id ?? CARS[0].id, taken = ([...this.state.players.values()] as PlayerState[]).map((x) => x.car);
    this.own.set(client.sessionId, { car, tune: o?.tune });
    let slot = 0; while (used.has(slot)) slot++;
    Object.assign(p, {
      slot, name: cleanName(o?.name), car: this.state.random ? drawCars([''], taken)[0] : car, paint: PAINTS.find((c) => c.id === o?.paint)?.id ?? PAINTS[0].id,
      ready: false, connected: true, loaded: false, place: 0, time: 0, ping: 0, style: 0, points: 0, wins: 0, gained: 0, team: 0, lives: 0, out: 0, tags: 0, score: 0,
    });
    p.tune = this.state.random ? '' : tuneFor(p.car, o?.tune); // for a dealt car the client sends its steering once it knows which
    this.state.players.set(client.sessionId, p);
    if (!this.state.host) this.state.host = client.sessionId;
    this.idleSince = Date.now();
    logPlayer('room joined', p.name, this.ips.get(client.sessionId), `room=${this.roomId}`);
  }
  onDrop(client: Client) {
    const p = this.me(client); if (p) { p.connected = false; p.ready = false; if (this.phase === 'loading') p.loaded = false; } // a reloading page reports again
    if (!this.removed.has(client.sessionId)) this.allowReconnection(client, RECONNECT_SECONDS).catch(() => { /* onLeave follows */ });
    if (this.isHost(client)) this.passHost(client.sessionId);
  }
  onReconnect(client: Client) { const p = this.me(client); if (p) p.connected = true; }
  onLeave(client: Client, code?: number) {
    logPlayer('room left', this.me(client)?.name ?? '', this.ips.get(client.sessionId), `room=${this.roomId} code=${code ?? 'none'}`);
    this.ips.delete(client.sessionId); this.reactedAt.delete(client.sessionId); this.own.delete(client.sessionId);
    this.state.players.delete(client.sessionId);
    const d = this.drivers.find((x) => x.sessionId === client.sessionId);
    if (d && this.sim) { this.sim.removeCar(d.car.id); this.drivers.splice(this.drivers.indexOf(d), 1); }
    if (this.isHost(client)) this.passHost(client.sessionId);
  }
  onDispose() { this.offRules?.(); this.sim?.dispose(); }

  private passHost(from: string) {
    let next = '';
    this.state.players.forEach((p: PlayerState, id: string) => { if (!next && id !== from && p.connected) next = id; });
    if (next) this.state.host = next;
    else if (!this.state.players.has(from)) this.state.host = '';
  }

  private startLoading(client: Client) {
    const all = [...this.state.players.entries()] as [string, PlayerState][];
    const waiting = all.filter(([id, p]) => p.connected && !p.ready && id !== this.state.host);
    if (all.filter(([, p]) => p.connected).length < 2) return client.send('notice', 'Invite at least one friend first.');
    if (waiting.length) return client.send('notice', `Waiting for ${waiting.map(([, p]) => p.name).join(', ')}.`);
    void this.lock();
    if (this.state.round >= this.state.rounds) this.newSeries(); // the last series is over: this race opens the next
    for (const [, p] of all) { p.loaded = false; p.place = 0; p.time = 0; p.style = 0; p.gained = 0; }
    this.sim?.dispose();
    const mode = this.state.mode as Mode;
    const sim = (this.sim = new RaceSim(getTrack(this.state.track), lapsFor(mode, this.state.laps), { items: this.state.items, contact: this.state.contact || needsContact(mode) })); sim.finishedGhosts = true;
    // Grid: random for the first race of a series, then the series leader starts at the back. The host
    // no longer always takes pole, and a close follower can use the slipstream to pass.
    const order = this.state.round === 0 ? all.map((e) => [e, Math.random()] as const).sort((a, b) => a[1] - b[1]).map(([e]) => e)
      : [...all].sort((a, b) => a[1].points - b[1].points || a[1].wins - b[1].wins || Math.random() - 0.5);
    order.forEach(([, p], i) => { p.grid = i; });
    this.party = undefined; this.clearParty();
    if (isParty(mode)) {
      const ids = order.map(([, p]) => p.slot), sides = pickSides(mode, ids, this.state.race, new Map(order.map(([, p]) => [p.slot, p.team]))), boxes = gridFor(mode, ids, sides);
      this.party = new Party(mode, this.state.span, sides);
      for (const [, p] of order) p.grid = boxes.get(p.slot)!;
      this.syncParty();
    }
    this.drivers = order.map(([sessionId, p], i) =>
      ({ sessionId, car: sim.addCar(p.slot, p.car, p.grid, ROOM_TUNE), inputs: new Map(), last: NEUTRAL, lastTick: 0, from: -1, drift: new DriftMeter() }));
    // Each player's own admin changes, on their car only, and the shared numbers of dealt cars.
    this.guesses.clear(); if (mode === 'mission') this.party!.deal(sim);
    order.forEach(([, p], i) => { if (p.tune || this.state.random) sim.retune(this.drivers[i].car, roomSpec(p.car, p.tune, this.state.random)); });
    this.loadingSince = Date.now(); this.firstFinish = 0;
    this.state.startTick = 0; this.state.race++; this.state.phase = 'loading';
  }

  private toLobby() {
    this.state.players.forEach((p: PlayerState) => { p.ready = false; p.loaded = false; if (this.state.mode !== 'team') p.team = 0; });
    this.state.phase = 'lobby'; this.idleSince = Date.now(); void this.unlock();
    if (this.state.random !== randomCars()) this.followRules(); else if (this.state.random) this.deal();
  }

  private update() {
    if (this.phase === 'lobby' || this.phase === 'results') {
      if (Date.now() - this.idleSince > IDLE_LIMIT) { void this.disconnect(); return; }
      if (this.phase === 'lobby') return; // under the results everyone keeps driving
    }
    const sim = this.sim!;
    if (this.phase === 'loading') {
      if (this.state.players.size < 2) { this.broadcast('notice', 'Everyone else left. Invite a friend to race.'); return this.toLobby(); }
      const missing: string[] = []; this.state.players.forEach((p: PlayerState, id: string) => { if (!p.loaded || !p.connected) missing.push(id); });
      // Nobody starts until everyone is on the grid. A player stuck for minutes is removed instead of left behind.
      if (missing.length && Date.now() - this.loadingSince > LOADING_LIMIT) { this.loadingSince = Date.now(); for (const id of missing) this.remove(id, 4101); }
      if (missing.length) return;
      this.clockStart = performance.now();
      sim.startTick = this.state.startTick = COUNTDOWN_TICKS + 90; this.state.phase = 'race';
    }
    // Wall-clock driven: the tick number never drifts, whatever the timer does.
    const due = Math.floor((performance.now() - this.clockStart) / 1000 / DT);
    if (due - sim.tick > 120) this.clockStart += (due - sim.tick - 1) * DT * 1000; // process was suspended
    let n = 0;
    while (sim.tick < due && n++ < 12) this.tick(sim);
  }

  private tick(sim: RaceSim) {
    for (const d of this.drivers) {
      const i = d.inputs.get(sim.tick);
      if (i) { d.last = i; d.from = sim.tick; d.inputs.delete(sim.tick); }
      else if (sim.tick - d.lastTick > 30) d.last = NEUTRAL; // silent for half a second: let go of the pedals
      d.car.input = d.last;
    }
    sim.step(); if (this.party && this.phase === 'race') this.party.step(sim);
    // Drift is judged here, on the authoritative simulation, the same way the HUD judges it.
    if (sim.tick >= sim.startTick) for (const d of this.drivers) { if (!d.car.progress.finish) d.drift.update(d.car, DT); else if (d.drift.slide) d.drift.bank(); }
    if (sim.tick % SNAPSHOT_EVERY === 0) { this.syncParty(); this.sendSnapshot(sim); }
    if (sim.tick % 6 === 0) { const wet = this.party?.paint?.take(); if (wet) this.broadcast(MSG_PAINT, wet); }
    if (sim.tick % 15 === 0 && this.phase === 'race' && this.party?.book) this.tellProgress(sim);
    if (sim.tick % 15 === 0 && this.phase === 'race') { if (this.party && MODE_INFO[this.party.mode].timed) this.scoreParty(sim, this.party); else this.score(sim); }
  }

  private clearParty() {
    const s = this.state; s.holder = 255; s.due = 0; s.over = 0; s.won = 0; s.traps = ''; s.reveal = '';
    s.players.forEach((p: PlayerState) => { p.lives = 0; p.out = 0; p.tags = 0; p.score = 0; });
  }
  /** Copies the referee's view of the game into the room state, so every screen shows the same. */
  private syncParty() {
    const g = this.party, s = this.state; if (!g) return;
    s.holder = g.holder < 0 ? 255 : g.holder; s.due = g.due; s.over = g.over; s.won = g.won;
    const traps = g.packed(); if (s.traps !== traps) s.traps = traps;
    s.players.forEach((p: PlayerState) => { const c = g.cars.get(p.slot); if (c) { p.team = c.team; p.lives = c.lives; p.out = c.out; p.tags = c.tags; p.score = c.score; } });
  }
  /** Each player hears how their own mission is going, and nothing about anybody else's. */
  private told = new Map<string, string>();
  private tellProgress(sim: RaceSim) {
    const book = this.party!.book!;
    for (const d of this.drivers) {
      const have = book.have(sim, d.car.id), ok = book.ok(sim, d.car.id), key = `${this.state.race} ${have} ${ok}`; if (this.told.get(d.sessionId) === key) continue;
      this.told.set(d.sessionId, key); this.clients.find((c) => c.sessionId === d.sessionId)?.send('have', { have, ok });
    }
  }
  /** Secret mission: the race is run and everybody guesses. True once all have, or the time for it is up. */
  private guessed(sim: RaceSim): boolean {
    const g = this.party!; if (!g.over) { g.over = sim.tick; g.due = sim.tick + Math.round(GUESS_TIME / DT); }
    const slots = this.drivers.map((d) => d.car.id); let waiting = 0;
    for (const d of this.drivers) { const p = this.state.players.get(d.sessionId) as PlayerState | undefined, mine = this.guesses.get(d.sessionId); if (p?.connected && slots.some((s) => s !== d.car.id && !mine?.has(s))) waiting++; }
    return !waiting || sim.tick >= g.due;
  }
  private revealMissions(sim: RaceSim, field: PlayerState[]) {
    const book = this.party!.book!, all: Reveal[] = field.map((p, i) => {
      const d = this.drivers.find((x) => x.car.id === p.slot)!; let right = 0;
      for (const [slot, list] of book.options(p.slot)) { const n = this.guesses.get(d.sessionId)?.get(slot); if (n !== undefined && list[n]?.kind === book.given.get(slot)!.kind) right++; }
      return { slot: p.slot, mission: book.given.get(p.slot)!, ok: book.done(sim, p.slot), road: p.time > 0 ? i + 1 : 0, right };
    });
    awardMission(field, (p) => all.find((r) => r.slot === p.slot), missionScore).forEach((p, i) => { p.place = i + 1; });
    this.state.reveal = JSON.stringify(all); this.syncParty(); this.finish();
  }
  /** Places and the end of a game that runs on its own clock. */
  private scoreParty(sim: RaceSim, g: Party) {
    const field: PlayerState[] = []; let here = 0;
    placing(sim, g).forEach((c) => {
      const d = this.drivers.find((x) => x.car === c), p = d && (this.state.players.get(d.sessionId) as PlayerState | undefined); if (!d || !p) return;
      field.push(p); p.place = field.length; p.style = Math.round(d.drift.total); if (p.connected) here++;
    });
    if (field.length && here && sim.tick < RACE_LIMIT && !(g.over && sim.tick - g.over > EPILOGUE / DT)) return;
    this.syncParty();
    // A robber who was busted wears a cop's badge by the end, but the cops' win is not theirs.
    awardParty(field, () => true, (p, i) => (g.mode === 'cops' ? p.team === g.won && !p.out : i === 0), g.mode === 'cops');
    this.finish();
  }
  private finish() { this.state.round++; this.state.phase = 'results'; this.idleSince = Date.now(); }

  private sendSnapshot(sim: RaceSim) {
    const cars: CarSnapshot[] = this.drivers.map((d) => {
      const state = new Float32Array(STATE_FLOATS); sim.save(d.car, state);
      return { id: d.car.id, margin: d.lastTick - sim.tick, input: d.last, state };
    });
    this.broadcast(MSG_SNAPSHOT, encodeSnapshot({ tick: sim.tick, cars }));
  }

  private score(sim: RaceSim) {
    const rank = sim.ranking(), field: PlayerState[] = [];
    let racing = 0;
    rank.forEach((c, i) => {
      const d = this.drivers.find((x) => x.car === c)!, p = this.state.players.get(d.sessionId) as PlayerState | undefined;
      if (!p) return;
      p.place = i + 1; p.style = Math.round(d.drift.total); field.push(p);
      if (c.progress.finish) { if (!p.time) p.time = c.progress.finish * DT; this.firstFinish ||= sim.tick; }
      else if (p.connected) racing++;
    });
    const drift = this.state.mode === 'drift', order = drift ? driftOrder(field) : field;
    if (drift) order.forEach((p, i) => { p.place = i + 1; });
    if (!rank.length || !racing || (this.firstFinish && sim.tick - this.firstFinish > FINISH_WINDOW) || sim.tick > RACE_LIMIT) {
      if (this.party?.book) { if (!field.length || this.guessed(sim)) this.revealMissions(sim, field); return; }
      // Points land in the same patch as the phase change, so every results screen opens on the final table.
      if (this.party) {
        const sides = field.map((p) => p.team), won = (this.party.won = teamWinner(sides, teamScore(sides, (i) => field[i].time > 0)));
        this.party.over = sim.tick; this.syncParty(); awardParty(order, (p) => p.time > 0, (p) => p.team === won, true);
      } else award(order, drift ? 'drift' : 'race');
      this.finish();
    }
  }
}
