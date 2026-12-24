import { isParty, MODE_INFO, needsContact, placing, secondsLeft, teamScore, teamWinner, type PartyCar, type PartyState } from '../shared/party';
import type { Beaten, GhostLap } from '../shared/ghost';
import { missionScore, missionText, type Reveal } from '../shared/missions';
import { POINTS } from '../shared/series';
import { Commentator } from './game/commentator';
import { fetchLap, keepBest, sendLap } from './game/laps';
import { meet, nemesis, rivalOf, story, type Meeting } from './game/rivals';
import { GuessPanel } from './ui/guess';
import { NEUTRAL } from '../shared/input';
import type { Mode } from '../shared/series';
import { partyGoal, partyNote, PartyShow, sideColor, sideName, sideTint } from './game/party-show';
import { Reactions } from './ui/reactions';
import { GlobalChat } from './net/chat';
import { ChatDock } from './ui/chat';
import { InviteCard } from './ui/invite';
import { JoinToasts } from './ui/joins';
import { PerfRecorder } from './game/perf-record'; import { gpuCheck } from './game/gpu-check';
import { CARS, getCar, ROOM_TUNE, type Upgrades } from '../shared/cars';
import { CarModel, MAX_CUSTOM_MB } from './car/model';
import { COUNTDOWN_TICKS, DT, TICK_RATE } from '../shared/constants';
import type { PlayerState, RoomState } from '../shared/protocol';
import { initPhysics } from '../shared/sim';
import { DEFAULT_TRACK, getTrack } from '../shared/tracks';
import { GameAudio } from './audio/audio';
import { brief, nextEvent, prize, starsFor, unlocked, type CareerEvent } from './game/career';
import { Admin } from './game/admin';
import { Style } from './game/style';
import { InputSystem } from './game/input';
import { RaceView } from './game/race-view';
import { LocalSession, type Session } from './game/session';
import { loadSettings, saveSettings } from './game/settings';
import { Stage, type Shot } from './game/stage';
import { askName } from './ui/name-gate';
import { joinError, Lobby, pingNow, presence, type RaceRoomClient } from './net/client';
import { NetSession } from './net/session';
import { Assets } from './render/assets';
import { Engine } from './render/engine';
import { ladder, onWindows } from './render/quality';
import { AdminPanel } from './ui/admin';
import { clock, h, ordinal } from './ui/dom';
import { finale } from './ui/finale';
import { Coach } from './ui/coach';
import { Hud, type Goal } from './ui/hud';
import { touchPad } from './ui/touch';
import { Perf } from './ui/perf';
import * as screens from './ui/screens';
import { buildWorld, type World } from './world';

// Loaded the moment this module parses, well before boot() ever runs, so by the time a loading
// screen needs one it is usually already decoded - no pop, a real crossfade instead.
const LOADING_ARTS = ['costa-aurelia', 'falken-pass', 'neon-district'];
const loadingArt = new Map(LOADING_ARTS.map((id) => { const img = new Image(); img.src = `/assets/ui/loading-${id}.jpg`; return [id, img] as const; }));
const decoded = (img: HTMLImageElement) => (img.decode ? img.decode().catch(() => undefined) : Promise.resolve());

/** Intro card and board for a room race: the round of the series, what wins it, and any house rules in force. */
function roomGoal(s: RoomState, session: Session, style: Style): Goal {
  const series = s.rounds > 1 ? `Round ${s.round + 1} of ${s.rounds}` : '', n = session.sim.cars.length - 1;
  const rules = [!s.items && 'No pickups', !s.contact && 'Ghost cars, no contact'].filter(Boolean).join(' · '), extra = rules ? ` ${rules}.` : '';
  if (session.party) { const g = partyGoal(session, series); if (extra && !needsContact(s.mode)) g.text += extra; else if (!s.items) g.text += ' No pickups.'; return g; }
  if (s.mode !== 'drift') return { title: series || 'Race your friends', text: `Beat ${n} ${n === 1 ? 'friend' : 'friends'} to the line.${extra}` };
  // The board shows the server's scores, so it agrees with the results screen; the big counter stays local and instant.
  const scores = () => { const m = new Map<number, number>(); s.players.forEach((p: PlayerState) => m.set(p.slot, p.style)); return m; };
  return {
    title: series ? `${series} · Drift battle` : 'Drift battle', text: `Highest style score wins the round.${extra}`,
    live: () => `${Math.round(style.drift + style.live).toLocaleString('en')} points`,
    order: () => { const m = scores(); return [...session.sim.cars].sort((a, b) => (m.get(b.id) ?? 0) - (m.get(a.id) ?? 0)); },
    label: (c) => (scores().get(c.id) ?? 0).toLocaleString('en'),
  };
}

export type Screen ='menu' | 'solo' | 'online' | 'garage' | 'profile' | 'settings' | 'lobby' | 'welcome' | 'career' | 'tracks';
const SHOT: Record<Screen, Shot> = { menu: 'menu', solo: 'side', online: 'lobby', garage: 'garage', profile: 'side', settings: 'menu', lobby: 'lobby', welcome: 'garage', career: 'side', tracks: 'fly' };
/** How long the finale has the screen before the results open, seconds. */
const FINALE = 4.6;
const STEADY = 30; // frames a second, on hardware that cannot hold 60
interface Race { session: Session; view: RaceView; hud: Hud; done: boolean; top: number; drift: number; hits: number; hitAt: number; style: Style; show?: PartyShow; reacts?: Reactions; coach?: Coach; event?: CareerEvent; credits: number; finale: number; lost: boolean; talk: Commentator; /** Secret mission: guessing what the others had. */ guess?: GuessPanel; /** The lap being raced against, and the one that beat it. */ ghost?: GhostLap; beaten?: number; /** Sections under the results, made once. */ more?: HTMLElement[] }

/** Game flow: boot, menus, races. Subsystems never talk to each other directly; they meet here. */
export class App {
  readonly settings = loadSettings(); readonly audio = new GameAudio(this.settings); readonly input = new InputSystem(this.settings); readonly lobby = new Lobby();
  readonly chat = new GlobalChat(() => ({ name: this.settings.name, c: this.settings.chatColor, s: this.status() })); readonly chatDock = new ChatDock(this.chat, () => this.settings.name, (code) => Object.values(this.settings.keys).some((k) => k.includes(code)));
  readonly joins = new JoinToasts();
  readonly invite = new InviteCard((code) => this.acceptInvite(code), () => this.lobby.room?.roomId);
  readonly admin = new Admin(); readonly adminPanel = new AdminPanel(this.admin, () => this.car, () => !!this.lobby.room, () => !!this.dealt);
  /** A player's own .glb, swapped in locally for their own car only; never saved, never sent to other players. */
  customCar: File | null = null; customCarError = '';
  engine!: Engine; event?: CareerEvent; lan: string[] = []; track = DEFAULT_TRACK; rivals = 5; difficulty = 0.75;
  /** Quick race only: drift swaps out rivals for an open style-score goal, on whatever track is picked. */
  mode: Mode = 'race';
  /** Quick race only: the length picked for each party mode, seconds, and a count that moves the cop's badge on. */
  span: Partial<Record<Mode, number>> = {}; private turn = Math.floor(Math.random() * 8);
  private assets!: Assets; private world?: World; private worldQuality = ''; private stage?: Stage; private race?: Race; private lobbyScreen?: screens.LobbyScreen; private perf!: Perf; private recorder!: PerfRecorder;
  private last = 0; private paused = false; private loading = h('div.loading'); screen: Screen = 'menu'; private page = h('div.page'); private toastEl = h('div.toast', { role: 'status' }); private raceNo = -1; private connected = true; private busy: Promise<void> = Promise.resolve();

  constructor(private canvas: HTMLCanvasElement, private ui: HTMLElement) { presence.name = this.settings.name; setInterval(() => { this.placeCheck(); this.tellBeaten(); }, 1000); }

  async boot() {
    this.ui.append(this.page, this.adminPanel.el, this.chatDock.el, this.invite.el, this.joins.el, this.toastEl, this.loading); this.wireInvites(); this.showLoading('Starting engine', 0);
    const q = new URLSearchParams(location.search);
    // Chrome's WebGPU on Windows runs on Dawn/D3D12, which is well behind this game's WebGL2 path on
    // the same hardware; macOS's Metal backend has no such gap, so only Windows needs the fallback.
    const windows = onWindows();
    this.engine = new Engine(this.canvas, this.settings.quality === 'auto' ? ladder.names[Math.min(1, ladder.names.length - 1)] : this.settings.quality, q.has('webgl') || (windows && !q.has('webgpu')));
    await Promise.all([this.engine.init(), initPhysics(), document.fonts.load('800 20px "Saira Variable"').catch(() => null)]);
    const auto = this.settings.quality === 'auto', known = this.settings.tier?.gpu === this.gpuKey; if (!known) this.settings.tier = undefined;
    this.engine.auto = auto; this.engine.scale = this.settings.tier?.scale ?? 1; this.engine.setQuality(auto ? this.settings.tier?.name ?? this.engine.guess() : this.engine.quality.name);
    this.assets = new Assets(this.engine.renderer, () => this.engine.quality.anisotropy); this.assets.onProgress = (f) => { if (this.loading.classList.contains('on')) this.showLoading('Loading world', f * 0.8); }; // never opens the screen by itself
    this.chatDock.onMention = () => this.audio.ping();
    this.perf = new Perf(this.engine); this.ui.append(this.perf.el); this.wire();
    this.recorder = new PerfRecorder(this.engine, () => { const r = this.race; return { screen: r ? 'race' : this.screen, track: this.track, race: !!r, online: !!r?.session.online, speed: r?.view.local.car.tel.speed ?? 0, cars: r?.session.sim.cars.length ?? 0, quality: this.engine.quality.name, fpsCap: this.settings.fpsCap, physicsMs: r?.session.physicsMs ?? 0, chosen: this.settings.quality, tier: this.settings.tier, scale: this.engine.scale }; }, () => this.settings.name);
    this.ui.append(this.recorder.el);
    await this.openWorld(this.track); if (auto && !known) await this.calibrate();
    let ghost = ''; const code = q.get('room'), resumed = await this.lobby.resume();
    if (resumed) this.enterRoom(resumed); else if (q.get('ghost')) { this.go('menu'); ghost = q.get('ghost')!; } else if (code) this.go('online', code.toUpperCase().slice(0, 5)); else this.go(this.settings.onboarded ? 'menu' : 'welcome');
    // Only players still on the made-up 'Driver 123' name are asked; anyone who already chose a name keeps it.
    // Total play time: counts only while the tab is on screen, saved every 15 s.
    let tick = performance.now(); setInterval(() => { const now = performance.now(); if (!document.hidden) { this.settings.playTime = (this.settings.playTime ?? 0) + Math.min(30, (now - tick) / 1000); this.save(); } tick = now; }, 15000);
    if (!this.settings.named && /^Driver \d{3}$/.test(this.settings.name)) askName(this);
    if (/^(localhost|127\.)/.test(location.hostname)) void fetch('/health').then((r) => r.json()).then((j) => { this.lan = j.lan ?? []; }).catch(() => undefined);
    this.hideLoading(); this.last = performance.now(); this.engine.renderer.setAnimationLoop(() => this.frame()); void this.fetchCars();
    // A lap from a friend's link: straight onto the road, once a new player has given a name.
    if (ghost) { const go = () => { if (document.querySelector('.lic-wrap')) setTimeout(go, 300); else void this.raceGhost(ghost); }; go(); }
    this.hardwareTip(windows);
    if (q.has('gpucheck')) { this.tuning = true; const { quality, tier } = this.settings; void gpuCheck(this.engine, async (n) => {
      this.settings.quality = n; this.engine.setQuality(n); await this.openWorld(this.track); this.hideLoading(); return this.world!.scene;
    }, this.settings.name, (t) => this.toast(t, true)).finally(async () => {
      this.settings.quality = quality; this.settings.tier = tier; this.engine.auto = quality === 'auto'; this.engine.scale = tier?.scale ?? 1; this.engine.setQuality(quality === 'auto' ? tier?.name ?? this.engine.guess() : quality);
      await this.openWorld(this.track); this.hideLoading(); this.tuning = false;
    }); }
  }

  /** Loads the other cars quietly in the menus, so the garage switches at once. All of them come to 140 MB to download
   *  and unpack, too much for a weak machine: there only the garage's next and previous car are fetched ahead. */
  private async fetchCars() {
    if (this.frugal) return;
    for (const model of new Set(CARS.map((c) => c.model))) for (const lod of [0, 1, 2]) {
      while (this.race) await new Promise((r) => setTimeout(r, 1000));
      await this.assets.model(`/assets/car/${model === 'concept' ? '' : `${model}/`}lod${lod}.glb`).catch(() => undefined);
    }
  }
  private get frugal() { return this.engine.quality.lite || ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 4; }
  private fetchBeside(car: string) {
    if (!this.frugal) return; const i = CARS.findIndex((c) => c.id === car);
    for (const k of [1, -1]) for (const f of CarModel.files(CARS[(i + k + CARS.length) % CARS.length].model, true)) void this.assets.model(f).catch(() => undefined);
  }
  /** One-time advice when the browser renders on weak or no graphics hardware, the commonest cause of lag on Windows laptops. */
  private hardwareTip(windows: boolean) {
    const key = 'apex-horizon:gpu-tip', g = this.engine.gpu; if (localStorage.getItem(key) === g) return;
    const msg = this.engine.software ? 'Your browser is drawing without the graphics card. Turn on hardware acceleration in the browser settings and restart it.'
      : windows && Engine.integrated(g) ? 'Running on integrated graphics. If this laptop has a gaming GPU, set your browser to High performance in Windows Settings > Display > Graphics, or turn on chrome://flags/#force-high-performance-gpu.' : '';
    if (!msg) return;
    try { localStorage.setItem(key, g); } catch { /* private mode */ }
    setTimeout(() => this.toast(msg, true), 1500);
  }
  /** The number changes when tiers or their measurement change, so that every machine is measured afresh. */
  private get gpuKey() { return `4 ${this.engine.backend} ${this.engine.gpu}`; }
  /** Measures again from the menus, behind the loading screen: when Auto is switched on, and once a visit when the menu
   *  itself stays slow, so a machine that got too heavy a tier is not left on it. Never during a race or in a room.
   *  `seen` is the frame time the player was actually getting, ms. */
  private tuning = false; private retuned = false;
  private async remeasure(seen = 0) {
    if (this.race || this.lobby.room || this.tuning) return;
    this.tuning = true; this.showLoading('Tuning graphics to this computer', 0.4);
    try { await new Promise((r) => setTimeout(r, 40)); await this.openWorld(this.track); await this.calibrate(seen); }
    catch (e) { console.error(e); } finally { this.tuning = false; this.hideLoading(); }
  }
  /** First visit on this hardware: time real frames and settle on a tier before the first race, not during it. */
  private async calibrate(seen = 0) {
    // A race costs more than this one parked car: rivals, smoke, sparks and the dashboard.
    const order = ladder.names, top = order.indexOf(this.engine.guess()) + 1, time = () => this.engine.measure(this.world!.scene, 15, 400);
    const use = async (i: number) => { this.settings.tier = { gpu: this.gpuKey, name: order[i] }; this.engine.setQuality(order[i]); await this.openWorld(this.track); return time(); };
    let at = order.indexOf(this.engine.quality.name), ms = await time();
    // Frames this slow on screen are believed over a quick measurement. Milder cases can be a browser saving power.
    if (seen > 45) ms = Math.max(ms, seen);
    // A card this quick deserves the next tier, if it keeps the pace there.
    if (ms < 5 && at < top && at < order.length - 2) { const more = await use(at + 1); if (more < 10) { at++; ms = more; } else ms = await use(at); }
    for (let tries = 0; ms > 14.5 && at > 0 && tries < 3; tries++) ms = await use((at = Math.max(0, at - (ms > 30 ? 2 : 1))));
    // Still slow on the lightest tier: fewer pixels, decided now so that no race changes resolution.
    const scale = at === 0 && ms > 14.5 ? Math.max(0.7, Math.sqrt(13 / ms)) : 1;
    this.engine.scale = scale; this.engine.resize(); if (scale < 1) ms = await time();
    // Too slow for a smooth 60 even so: an even 30 feels far better than a rate that jumps between 25 and 50.
    this.settings.tier = { gpu: this.gpuKey, name: order[at], scale, cap: at === 0 && ms > 20 ? STEADY : undefined }; this.save();
  }

  /** The player's own values on the car being driven and its camera. */
  private retune() {
    const r = this.race; if (!r) return;
    r.view.camera.tweak = this.admin.camera;
    if (!r.session.online) r.session.sim.retune(r.view.local.car, this.admin.spec(r.view.local.car.spec.id));
  }
  private wire() {
    // In a room the change goes to the server, which applies it to this player's car only and passes it to every
    // client's prediction. Sent at most every 150 ms, with the last value always sent, so a slider drag stays smooth.
    let sendAt = 0, queued = 0;
    const share = () => { queued = 0; sendAt = performance.now(); this.lobby.room?.send('tune', this.admin.overrides(this.car)); };
    this.admin.onChange = () => { this.retune(); if (!this.lobby.room || queued) return; const wait = 150 - (performance.now() - sendAt); if (wait <= 0) share(); else queued = window.setTimeout(share, wait); };
    addEventListener('keydown', (e) => { if (e.code === 'KeyT' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target as HTMLElement).closest?.('input:not([type=range]),select') && !Object.values(this.settings.keys).some((k) => k.includes('KeyT'))) this.adminPanel.toggle(); });
    this.input.onAction = (a) => { if (!this.race) { if (a === 'pause' && this.screen !== 'menu' && this.screen !== 'lobby') this.page.querySelector<HTMLButtonElement>('.back')?.click(); return; } if (a === 'camera') this.race.view.camera.cycle(); else if (!this.race.done) this.setPaused(!this.paused); };
    this.input.onPad = (b) => {
      if (this.race?.view.replay.playing) { if (b === 'back') this.race.view.replay.stop(); return; }
      if (this.race && !this.paused && !this.race.done) return;
      const items = [...this.page.querySelectorAll<HTMLElement>('button:not([disabled]):not(.pause),input')], i = items.indexOf(document.activeElement as HTMLElement);
      if (b === 'confirm') (document.activeElement as HTMLElement)?.click?.(); else if (b === 'back') this.page.querySelector<HTMLButtonElement>('.back')?.click(); else if (b === 'down' || b === 'right') items[(i + 1) % items.length]?.focus(); else if (b === 'up' || b === 'left') items[(i - 1 + items.length) % items.length]?.focus();
    };
    this.input.onPadChange = (n) => { this.toast(n ? 'Gamepad connected' : 'Gamepad disconnected'); if (!n && this.race && !this.race.session.online && !this.race.done) this.setPaused(true); };
    this.page.addEventListener('pointerover', (e) => { if ((e.target as HTMLElement).closest?.('button') && !(e.relatedTarget as HTMLElement)?.closest?.('button')) this.audio.ui('move'); });
    this.page.addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest('button'); if (b && !b.classList.contains('back')) this.audio.ui('select'); });
    // Listens on the window, not just the canvas, so a drag can start anywhere empty - including over
    // the menu panel, which sits on top of the canvas and would otherwise swallow the pointerdown and
    // leave half the screen unable to spin the car. Only real controls opt out, via closest().
    let drag = false;
    const draggable = (t: EventTarget | null) => !(t as HTMLElement | null)?.closest?.('button,a,input,select,textarea');
    addEventListener('pointerdown', (e) => { if (!draggable(e.target)) return; drag = true; e.preventDefault(); this.canvas.setPointerCapture(e.pointerId); });
    this.canvas.addEventListener('pointerup', () => { drag = false; });
    this.canvas.addEventListener('pointermove', (e) => { if (drag) this.stage?.rotate(e.movementX, e.movementY); });
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.race && !this.race.session.online && !this.race.done) this.setPaused(true); });
  }

  // --- World and loading ---------------------------------------------------
  private showLoading(text: string, f: number) {
    if (!this.loading.firstChild) this.loading.append(h('img.loading-art'), h('div.loading-scrim'), h('div.loading-content', {}, h('div.logo', {}, h('b', {}, 'Apex'), h('b', {}, 'Horizon')), h('p'), h('div.bar', {}, h('i'))));
    if (!this.loading.classList.contains('on')) {
      this.loading.classList.add('on');
      const art = this.loading.querySelector('.loading-art') as HTMLImageElement; art.classList.remove('on');
      const img = loadingArt.get(LOADING_ARTS[(Math.random() * LOADING_ARTS.length) | 0])!;
      decoded(img).then(() => { if (art.isConnected) { art.src = img.src; art.classList.add('on'); } });
    }
    (this.loading.querySelector('p') as HTMLElement).textContent = text;
    (this.loading.querySelector('i') as HTMLElement).style.transform = `scaleX(${f})`;
  }
  private hideLoading() { this.loading.classList.remove('on'); }
  private toast(t: string, long = false) { this.toastEl.textContent = t; this.toastEl.style.animationDuration = long ? '9s' : ''; this.toastEl.classList.remove('on'); void this.toastEl.offsetWidth; this.toastEl.classList.add('on'); }

  /** Serialised, so two quick track changes cannot build two worlds at once. */
  private openWorld(id: string) { const job = this.busy.then(() => this.loadWorld(id)); this.busy = job.catch(() => undefined); return job; }
  private async loadWorld(id: string) {
    this.track = id;
    const want = this.settings.quality === 'auto' && this.settings.tier?.name, scale = this.settings.tier?.scale ?? 1;
    if (want && scale !== this.engine.scale) { this.engine.scale = scale; this.engine.resize(); }
    if (want && want !== this.engine.quality.name) { this.endRace(); this.engine.setQuality(want); }
    if (this.world?.track.def.id !== id || this.worldQuality !== this.engine.quality.name) {
      this.showLoading('Loading world', 0.1); await new Promise((r) => setTimeout(r, 40));
      this.endRace(); this.stage?.dispose(); this.stage = undefined; this.world?.dispose();
      this.world = await buildWorld(getTrack(id), this.engine.renderer, this.assets, this.engine.quality); this.worldQuality = this.engine.quality.name;
    }
    if (!this.stage) {
      this.stage = new Stage(this.engine, this.assets, this.world, id === 'coastal' ? 0.128 : 0.06); await this.showCar(); this.stage.setShot(SHOT[this.screen]); this.stage.update(0.1);
      this.showLoading('Preparing graphics', 0.9); await this.engine.warm(this.world.scene); this.engine.resize();
    }
  }
  async setTrack(id: string) { if (id === this.track && this.world?.track.def.id === id) return; await this.openWorld(id); this.hideLoading(); }
  applyQuality() { const q = this.settings.quality; this.engine.auto = q === 'auto'; this.engine.scale = 1; if (q === 'auto') this.settings.tier = undefined; this.engine.setQuality(q === 'auto' ? this.engine.guess() : q); if (q === 'auto') void this.remeasure(); }
  save() { saveSettings(this.settings); this.chat.sync(); presence.name = this.settings.name; }
  /** The car a friend room dealt this player, if it deals them (shared/friend-cars.ts). */
  private get dealt(): string | undefined { const r = this.lobby.room; return r?.state.random ? r.state.players.get(r.sessionId)?.car : undefined; }
  /** The car this player drives: the dealt one, or their own choice. */
  private get car() { return this.dealt ?? this.settings.car; }
  /** Parks that car on the stage. An imported model stands in for the player's own choice only. */
  private showCar() { this.stage?.useCustom(this.dealt ? null : this.customCar); return this.stage?.show(this.car, this.settings.paint); }
  private hadCar = '';
  /** A new car was dealt, or the owner changed the rule: show it, and send how this player likes its steering. */
  private followDeal() {
    if (this.car === this.hadCar) return; this.hadCar = this.car;
    this.adminPanel.follow(); void this.showCar(); this.lobby.room?.send('tune', this.admin.overrides(this.car));
    if (this.dealt && this.screen === 'garage') this.go('lobby'); // the owner switched it on while this player was choosing
  }
  saveCar() { this.save(); this.fetchBeside(this.settings.car); this.adminPanel.follow(); void this.showCar(); this.lobby.room?.send('car', { car: this.settings.car, paint: this.settings.paint, tune: this.admin.overrides(this.settings.car) }); }
  /** Local-only: everyone else, and the server, still see the stock car for this slot. */
  async setCustomCar(file: File | null) {
    this.customCarError = '';
    if (file && !/\.(glb|gltf)$/i.test(file.name)) { this.customCarError = 'Pick a .glb or .gltf file'; return; }
    if (file && file.size > MAX_CUSTOM_MB * 1024 * 1024) { this.customCarError = `File is over ${MAX_CUSTOM_MB} MB`; return; }
    this.customCar = file; this.stage?.setCustom(file);
    try { await this.stage?.show(this.settings.car, this.settings.paint); }
    catch { this.customCarError = 'Could not read that model'; this.customCar = null; this.stage?.setCustom(null); await this.stage?.show(this.settings.car, this.settings.paint); }
  }

  go(s: Screen, arg = '') {
    this.screen = s; this.stage?.setShot(SHOT[s]); if (s !== 'menu') this.joins.clear();
    const el = s === 'menu' ? screens.menu(this) : s === 'solo' ? screens.solo(this) : s === 'online' ? screens.online(this, arg) : s === 'garage' ? screens.garage(this) : s === 'profile' ? screens.profile(this) : s === 'settings' ? screens.settings(this, () => this.go('menu')) : s === 'welcome' ? screens.welcome(this) : s === 'career' ? screens.career(this) : s === 'tracks' ? screens.tracks(this) : this.lobbyScreen!.el;
    this.page.replaceChildren(el); if (this.input.padName) el.querySelector<HTMLElement>('button')?.focus();
  }

  // --- Races ---------------------------------------------------------------
  async startSolo() {
    const e = this.event; await this.openWorld(e?.track ?? this.track);
    const { name, paint } = this.settings, car = unlocked(this.settings, this.settings.car) ? this.settings.car : 'm4';
    // Career rivals get faster through the season. Quick races match your own car.
    const up = this.settings.upgrades, level = e ? Math.round(e.difficulty * 2) : Math.floor((up.engine + up.grip + up.nitro) / 3), rivals: Upgrades = { engine: level, grip: level, nitro: level };
    // Drift mode is a free run against your own style score, not rivals, same as a career drift event.
    const party = !e && isParty(this.mode) ? this.mode : undefined, rivalCount = e?.rivals ?? (this.mode === 'drift' ? 0 : party ? this.rivals || 3 : this.rivals);
    await this.startRace(new LocalSession(this.track, { name, car, paint }, rivalCount, e?.difficulty ?? this.difficulty, e?.laps, party ? ROOM_TUNE : up, party ? ROOM_TUNE : rivals, party && { mode: party, span: this.span[party] ?? MODE_INFO[party].span?.usual ?? 0, turn: this.turn++ }));
  }
  /** Racing somebody's lap: alone on the road with their ghost, three tries, over as soon as it is beaten. */
  async raceGhost(id: string) {
    if (this.lobby.room) { this.toast('Leave the room first, then race the ghost'); return; }
    this.endRace(); this.showLoading('Fetching the ghost', 0.2); const g = await fetchLap(id);
    if (!g) { this.toast('That lap could not be found'); return this.toMenu('menu'); }
    return this.startGhost(g);
  }
  private async startGhost(g: GhostLap) {
    this.event = undefined; history.replaceState(null, '', location.pathname); await this.openWorld(g.track);
    const { name, paint, upgrades: up } = this.settings, car = unlocked(this.settings, this.settings.car) ? this.settings.car : 'm4';
    const session = new LocalSession(this.track, { name, car, paint }, 0, 0.75, 3, up, up); session.runUp(380); await this.startRace(session, g);
  }
  /** The lap just driven, ready to send. */
  private lapOf(r: Race): GhostLap | undefined {
    const b = r.view.laps.best, me = r.session.racers.find((x) => x.id === r.session.localId); if (!b || !me) return;
    return { id: '', name: this.settings.name, car: me.car, paint: me.paint, track: r.session.sim.track.def.id, time: b.time, data: b.data };
  }
  /** Puts a lap on the server and its link in the chat and on the clipboard. */
  async shareLap(g: GhostLap): Promise<{ ok: boolean; text: string }> {
    const id = await sendLap(g); if (!id) return { ok: false, text: 'Not sent. Try again' };
    const link = screens.lapLink(this, id), told = this.chat.say(`Beat my ${clock(g.time)} at ${getTrack(g.track).def.name}: ${link}`), copied = await screens.copyText(link);
    return { ok: true, text: told ? (copied ? 'In chat, link copied' : 'Sent to the chat') : copied ? 'Link copied' : 'Lap saved' };
  }
  /** News that somebody beat a shared lap waits until the player is not racing. */
  private beatenNews: Beaten[] = [];
  private tellBeaten() { if (!this.beatenNews.length || this.race || this.invite.open || document.hidden || this.loading.classList.contains('on') || document.querySelector('.lic-wrap')) return; const b = this.beatenNews.shift()!; this.invite.beaten(b, () => void this.raceGhost(b.ghost)); }
  startEvent(e: CareerEvent) { this.event = e; return this.startSolo(); }
  startQuick() { this.event = undefined; return this.startSolo(); }
  /** Best next thing to do, one press from the menu. */
  continueCareer() { return this.startEvent(nextEvent(this.settings)); }
  get flown() { return this.stage?.flown ?? 0; }
  private async startRace(session: Session, ghost?: GhostLap) {
    this.showLoading('Forming the grid', 0.9); this.endRace();
    this.stage?.dispose(); this.stage = undefined;
    const view = await RaceView.create(this.engine, this.assets, session, this.settings, this.world, this.dealt ? null : this.customCar, ghost), event = session.online ? undefined : this.event, style = new Style(session, view.local.car);
    const quickDrift = !event && !ghost && !session.online && this.mode === 'drift', room = session.online ? this.lobby.room?.state : undefined;
    const goal: Goal = event
      ? { title: event.name, text: brief(event), live: event.mode === 'drift' ? () => `Drift ${Math.round(style.drift + style.live)} / ${event.goals.find((g) => style.drift < g) ?? event.goals[2]}` : event.mode === 'time' ? () => `Target ${event.goals.slice().reverse().find((g) => (session.sim.tick - session.sim.startTick) * DT < g) ?? 'missed'}${' s'}` : undefined }
      : ghost ? { title: ghost.name === this.settings.name ? 'Your own ghost' : `${ghost.name}’s ghost`, text: `Beat ${clock(ghost.time)}. Three laps, three tries.`,
        live: () => { const d = view.ghost?.gap; return session.sim.cars[0].progress.lap && d !== undefined ? `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(2)}` : `${clock(ghost.time)} to beat`; }, tone: () => { const d = view.ghost?.gap; return !session.sim.cars[0].progress.lap || d === undefined ? '' : d > 0 ? 'bad' : 'good'; } }
      : room ? roomGoal(room, session, style)
      : session.party ? partyGoal(session)
      : quickDrift ? { title: 'Drift run', text: 'Chain slides for style points. No rivals, no clock.', live: () => `${Math.round(style.drift + style.live)} points` }
      : { title: 'Quick race', text: session.sim.cars.length > 1 ? `Beat ${session.sim.cars.length - 1} rivals to the line.` : 'Set your best lap.' };
    const foe = nemesis(this.settings, session.racers.filter((x) => x.id !== session.localId).map((x) => ({ name: x.name, bot: !x.human }))); if (foe) goal.story = story(foe);
    const hud = new Hud(view, this.settings, style, goal, () => this.setPaused(true)), coach = this.settings.onboarded && this.settings.races ? undefined : new Coach(this.settings, this.input.padName ? 'pad' : matchMedia('(pointer:coarse)').matches ? 'touch' : 'keys', () => undefined, session.sim.rules.items, session.sim.cars.length > 1 && session.sim.rules.contact);
    const show = session.party && new PartyShow(view, this.audio, () => this.settings.keys); if (show) { hud.el.append(show.el); show.onHit = () => this.input.rumble(0.9, 0.8, 260); }
    const reacts = session.online ? new Reactions((n) => this.lobby.room?.send('react', n), (code) => Object.values(this.settings.keys).some((k) => k.includes(code))) : undefined;
    if (coach) hud.el.append(coach.el); if (matchMedia('(pointer:coarse)').matches) hud.el.append(touchPad(this.input)); this.world!.items.reset(); this.world!.items.setPickups(session.sim.rules.items);
    const talk = new Commentator(session, this.settings, this.audio); hud.el.append(talk.el);
    if (ghost) view.laps.onLap = (t) => { const r = this.race; if (!r || r.session !== session || t >= ghost.time || r.beaten) return; r.beaten = t; view.local.car.progress.finish = session.sim.tick - session.sim.startTick; };
    style.onEvent = (t, p, k) => hud.pop(t, p, k); style.onItem = (k, g) => { this.audio.pickup(k === 'pad'); this.world?.items.take(g); };
    style.onKnock = (c) => { view.knock(c.id); this.audio.knock(); this.input.rumble(0.9, 0.8, 260); };
    style.onShortcut = (k) => {
      const id = session.sim.track.def.id, list = (this.settings.found[id] ??= []);
      if (list.includes(k)) return;
      list.push(k); saveSettings(this.settings); hud.reveal(k); hud.pop('Shortcut found', 0, 'item');
    };
    hud.onBeep = (go) => this.audio.beep(go); hud.onLap = () => this.audio.lap();
    view.update(1 / 60, false); await this.engine.warm(this.world!.scene);
    this.race = { session, view, hud, done: false, top: 0, drift: 0, hits: 0, hitAt: 0, style, show, reacts, coach, event, credits: 0, finale: 0, lost: false, talk, ghost }; this.paused = false; this.input.enabled = true; this.last = performance.now(); this.retune();
    this.chatDock.race = true; this.joins.clear();
    this.audio.startRace(view.local, view.views); this.page.replaceChildren(hud.el); if (reacts) this.ui.append(reacts.el); (document.activeElement as HTMLElement)?.blur?.(); this.hideLoading();
  }
  /** The slow-motion replay of the finish, over the page. Esc or a click ends it; driving keys do not, as whoever just finished is still steering. */
  private replay(r: Race) {
    const { replay } = r.view, m = replay.moment; if (this.race !== r || !m || !replay.start()) return;
    const name = (id: number) => r.session.racers.find((x) => x.id === id)?.name ?? '', g = r.session.party;
    const title = m.kind === 'finish' ? (m.gap > 0 && m.gap < 0.6 ? 'Photo finish' : 'The finish') : g?.mode === 'cops' && g.won === 2 ? 'The getaway' : g?.mode === 'cops' ? 'The last bust' : g?.mode === 'bomb' ? 'The last blast' : 'The last cut';
    const line = m.kind === 'finish' ? (m.gap ? `${name(m.cars[0])} by ${m.gap.toFixed(3)} s` : name(m.cars[0])) : name(m.cars[0]);
    const el = h('div.replay', {}, h('div.flash'), h('div.cap', {}, h('small', {}, title), h('b', {}, line)), h('p', {}, 'Esc or click to skip'));
    const stop = () => replay.stop(), key = (e: KeyboardEvent) => { if (e.code === 'Escape') stop(); };
    // The click that asked for the replay must not end it.
    const arm = setTimeout(() => { addEventListener('keydown', key); addEventListener('pointerdown', stop); }, 500);
    replay.onFreeze = () => { el.classList.add('freeze'); this.audio.shutter(); };
    replay.onEnd = () => { clearTimeout(arm); removeEventListener('keydown', key); removeEventListener('pointerdown', stop); el.remove(); this.ui.classList.remove('replaying'); };
    this.ui.classList.add('replaying'); this.ui.append(el);
  }
  private replayButton() { const r = this.race; return r?.view.replay.ready ? h('button.again', { onclick: () => this.replay(r) }, r.view.replay.moment!.kind === 'finish' ? 'Watch the finish' : 'Watch the last moment') : null; }
  private endRace() { if (!this.race) return; this.race.view.replay.stop(); this.race.talk.dispose(); this.race.show?.dispose(); this.race.reacts?.dispose(); this.chatDock.race = false; this.page.classList.remove('over'); this.ui.querySelector('.finale')?.remove(); this.audio.stopRace(); this.race.view.dispose(true); this.race.session.dispose(); this.race = undefined; this.paused = false; this.world?.items.setPickups(true); }
  private async toMenu(s: Screen) { this.endRace(); await this.openWorld(this.track); this.hideLoading(); this.go(s); }

  private setPaused(p: boolean) {
    const r = this.race; if (!r || r.done) return; this.paused = p; this.input.enabled = !p;
    if (!p) { this.page.replaceChildren(r.hud.el); (document.activeElement as HTMLElement)?.blur?.(); return; }
    const online = r.session.online, b = (t: string, f: () => void, c = 'ghost') => h('button.' + c, { onclick: f }, t);
    this.page.replaceChildren(r.hud.el, h('section.panel.paused', {}, h('header', {}, h('h1', {}, 'Paused'), online && h('p', {}, 'The race goes on without you.')), b('Resume', () => this.setPaused(false), 'primary'), h('div.pause-gear', {}, ...screens.gearbox(this)),
      b('Admin: tune handling (T)', () => { if (this.adminPanel.el.hidden) this.adminPanel.toggle(); this.setPaused(false); }),
      !online && b('Restart', () => void (r.ghost ? this.startGhost(r.ghost) : this.startSolo())), b('Settings', () => this.page.replaceChildren(r.hud.el, screens.settings(this, () => this.setPaused(true)))), b(online ? 'Leave race' : 'Quit to menu', () => { if (online) this.leaveRoom(); else void this.toMenu('menu'); })));
  }

  private showResults(rows: screens.ResultRow[], buttons: HTMLElement[], award?: HTMLElement, newStars = 0, table?: HTMLElement, head?: screens.Headline) {
    const r = this.race!, s = this.settings, k = s.units === 'kmh' ? 3.6 : 2.23694, first = !r.done; r.done = true;
    // A drift round is classified on score: a drifter caught by the finish window still drove it.
    const classified = (x?: screens.ResultRow) => !!(x?.time || x?.score || x?.note);
    if (first) { s.races++; s.onboarded = true; if (head ? head.won : rows[0]?.me && classified(rows[0]) && rows.length > 1) s.wins++; const b = r.hud.bestLap, id = this.track; if (b && (!s.best[id] || b < s.best[id])) s.best[id] = b; const me = rows.findIndex((x) => x.me); r.credits = classified(rows[me]) ? prize(rows.length > 1 ? me + 1 : 0, newStars, r.style.total) : 0; s.credits += r.credits; if (rows.length > 1) { const met = meet(s, this.meetings(r, rows.map((x) => x.id ?? -1))); if (met.length) (r.more ??= []).push(screens.rivalLines(met)); }
      const lap = this.lapOf(r); if (lap && !(r.session.party && MODE_INFO[r.session.party.mode].timed)) { keepBest(lap); (r.more ??= []).unshift(screens.dare(this, lap, r.beaten && r.ghost!.name !== s.name ? `${r.ghost!.name} gets a message, with your ghost to beat back.` : undefined)); }
      r.guess?.hide(); this.save(); }
    const stats: [string, string][] = [...(r.hud.bestLap ? [['Best lap', clock(r.hud.bestLap)] as [string, string]] : []), ['Top speed', `${Math.round(r.top * k)} ${s.units === 'kmh' ? 'km/h' : 'mph'}`], ['Drifting', r.drift.toFixed(1) + ' s'], ['Style points', r.style.total.toLocaleString('en')], ['Contacts', String(r.hits)]];
    // No button takes the focus: the drift key and pad button would press it while the player drives on.
    // A pause menu that was open gives way to the results, so it must give the controls back as well.
    this.paused = false; this.input.enabled = true; (document.activeElement as HTMLElement)?.blur?.(); this.page.classList.add('over');
    const again = this.replayButton(), m = r.view.replay.moment; if (r.reacts) r.reacts.open = true;
    this.page.replaceChildren(r.hud.el, screens.results(rows, stats, buttons, { award, table, live: true, top: head, credits: r.credits, replay: again, more: r.more }));
    // A finish worth seeing twice plays by itself: a real photo finish, or how a party game was decided.
    if (first && again && (m!.kind === 'party' || (m!.gap > 0 && m!.gap < 0.6 && this.lobby.room?.state.mode !== 'drift'))) this.replay(r);
  }
  /** Who came out ahead of whom, for the rival book. `order`: car numbers, best first. Sides only count against the other side. */
  private meetings(r: Race, order: number[]): Meeting[] {
    const { session } = r, g = session.party, me = session.localId, mine = order.indexOf(me), out: Meeting[] = []; if (mine < 0) return out;
    // A busted robber wears the cops' colours by the end, but was caught as a robber.
    const side = (id: number) => { const p = g?.cars.get(id); return !p ? 0 : g!.mode === 'cops' && p.out ? 2 : p.team; }, caught = (id: number) => !!g?.cars.get(id)?.out;
    for (const x of session.racers) {
      const at = order.indexOf(x.id); if (x.id === me || at < 0) continue; let won = mine < at;
      if (g?.mode === 'cops') { if (side(x.id) === side(me)) continue; won = side(me) === 1 ? caught(x.id) : !caught(me); }
      else if (g?.mode === 'team') { if (side(x.id) === side(me)) continue; const sides = order.map((id) => side(id)); won = teamWinner(sides, teamScore(sides)) === side(me); }
      out.push({ name: x.name, bot: !x.human, won });
    }
    return out;
  }
  /** The longest losing run this race has just ended, for the finale. */
  private revenge(r: Race): string {
    const g = r.session.party, { sim } = r.session, order = (g && MODE_INFO[g.mode].timed ? placing(sim, g) : sim.ranking()).map((c) => c.id);
    const top = this.meetings(r, order).filter((m) => m.won).map((m) => rivalOf(this.settings, m.name, m.bot)).filter((x) => !!x && x.run <= -2).sort((a, b) => a!.run - b!.run)[0];
    return top ? `${top.name}, after ${-top.run} losses in a row` : '';
  }
  /** The local car has just crossed the line. */
  private celebrate(r: Race) {
    const { sim } = r.session, me = r.view.local.car, room = r.session.online ? this.lobby.room?.state : undefined;
    const ranked = sim.cars.length > 1 && (r.event ? r.event.mode === 'race' : room ? room.mode !== 'drift' : this.mode !== 'drift'); // a drift battle is settled by its score
    const place = ranked ? sim.ranking().indexOf(me) + 1 : 0, own = r.ghost ? this.ghostVerdict(r) : r.show?.verdict();
    r.finale = performance.now() + FINALE * 1000; r.lost = place > 3 && !own; if (this.paused) this.setPaused(false);
    this.ui.append(finale(place, FINALE, own, ranked ? this.revenge(r) : '')); this.audio.finale(own ? r.ghost !== undefined && !own.won : place > 3);
  }
  /** Headline of the results of a party mode. */
  private headline(r: Race): screens.Headline | undefined {
    const g = r.session.party; if (!g) return;
    if (g.mode !== 'team') { const v = r.show!.verdict(); return { title: v.word, line: v.line, won: v.won, tint: g.mode === 'cops' ? sideColor(g, g.won) : undefined }; }
    const online = this.lobby.room && r.session.online ? [...(this.lobby.room.state.players.values() as Iterable<PlayerState>)].sort((a, b) => a.place - b.place) : undefined;
    const order = online ? online.map((p) => p.team) : r.session.sim.ranking().map((c) => g.cars.get(c.id)!.team), pts = teamScore(order, online ? (i) => online[i].time > 0 : undefined), won = online ? g.won : teamWinner(order, pts), mine = g.cars.get(r.session.localId)?.team;
    return { title: `${sideName(g, won)} wins`, line: `${Math.max(...pts)} to ${Math.min(...pts)}`, won: mine === won, tint: sideColor(g, won) };
  }
  /** A party game was decided on its own clock: the big words, and online the results follow from the server. */
  private partyOver(r: Race) {
    const v = r.show!.verdict(); r.finale = performance.now() + FINALE * 1000; if (this.paused) this.setPaused(false);
    this.ui.append(finale(v.place, FINALE, v, this.revenge(r))); this.audio.finale(!v.won);
  }
  private finishParty(r: Race) {
    const { sim, racers, party: g } = r.session, me = r.session.localId;
    const rows = placing(sim, g!).map((c) => { const x = racers.find((q) => q.id === c.id)!; return { name: x.name, car: getCar(x.car).name, time: 0, id: c.id, note: partyNote(g!, g!.cars.get(c.id)!, sim.startTick, sim.track.length), tint: sideTint(g!, c.id), me: c.id === me }; });
    this.showResults(rows, [h('button.primary', { onclick: () => void this.startSolo() }, 'Play again'), h('button.ghost', { onclick: () => void this.toMenu('solo') }, 'Change setup'), h('button.ghost', { onclick: () => void this.toMenu('menu') }, 'Main menu')], undefined, 0, undefined, this.headline(r));
  }
  private ghostVerdict(r: Race) {
    const g = r.ghost!, best = r.view.laps.best?.time ?? 0, whose = g.name === this.settings.name ? 'your own ghost' : g.name;
    return r.beaten ? { word: 'Ghost beaten', won: true, line: `${(g.time - r.beaten).toFixed(3)} s faster than ${whose}.`, place: 1 } : { word: 'Not today', won: false, line: best ? `${(best - g.time).toFixed(3)} s short of ${whose}.` : 'No full lap on the clock.', place: 2 };
  }
  private finishGhost(r: Race) {
    const g = r.ghost!, me = r.session.racers[0], lap = this.lapOf(r), v = this.ghostVerdict(r), s = this.settings;
    if (r.beaten && lap && g.name !== s.name) void sendLap({ ...lap, beat: g.id });
    const rows = [{ name: `${g.name}’s ghost`, car: getCar(g.car).name, time: g.time, me: false }, { name: me.name, car: getCar(me.car).name, time: lap?.time ?? 0, me: true, id: 0 }].sort((a, b) => (a.time || 1e9) - (b.time || 1e9));
    this.showResults(rows, [h('button.primary', { onclick: () => void this.startGhost(g) }, r.beaten ? 'Race it again' : 'Try again'), h('button.ghost', { onclick: () => void this.toMenu('menu') }, 'Main menu')], undefined, 0, undefined, { title: v.word, line: v.line, won: v.won });
  }
  /** Secret mission, at the finish: what each driver was up to, best score first. */
  private missionRows(all: Reveal[], who: (slot: number) => { name: string; car: string } | undefined, me: number): screens.ResultRow[] {
    const pts = (r: Reveal) => missionScore(r, r.road ? POINTS[r.road - 1] ?? 0 : 0);
    return [...all].sort((a, b) => pts(b) - pts(a) || (a.road || 99) - (b.road || 99)).map((r) => ({ name: who(r.slot)?.name ?? 'Driver', car: '', time: 0, me: r.slot === me, id: r.slot, note: `${pts(r)} pts`,
      job: { text: missionText(r.mission, (id) => who(id)?.name ?? 'somebody'), ok: r.ok, more: [r.road ? `${ordinal(r.road)} on the road` : 'did not finish', r.right ? `${r.right} right ${r.right === 1 ? 'guess' : 'guesses'}` : ''].filter(Boolean).join(', ') } }));
  }
  private missionHead(rows: screens.ResultRow[]): screens.Headline { const k = rows.findIndex((x) => x.me), j = rows[k]?.job; return { title: k === 0 ? 'Winner' : `${ordinal(k + 1)} place`, line: j ? `${j.ok ? 'Mission done' : 'Mission failed'}: ${j.text.charAt(0).toLowerCase()}${j.text.slice(1)}` : '', won: k === 0 }; }
  private finishMission(r: Race) {
    const s = r.session as LocalSession, rows = this.missionRows(s.reveal(), (id) => s.racers.find((x) => x.id === id), s.localId);
    this.showResults(rows, [h('button.primary', { onclick: () => void this.startSolo() }, 'Play again'), h('button.ghost', { onclick: () => void this.toMenu('solo') }, 'Change setup'), h('button.ghost', { onclick: () => void this.toMenu('menu') }, 'Main menu')], undefined, 0, undefined, this.missionHead(rows));
  }
  /** Opens the guessing once the player's own race is run, or everybody's is. */
  private guessing(r: Race) {
    const { session } = r, { mission: desk, party: g } = session; if (!desk || !g) return;
    if (!r.guess) { r.guess = new GuessPanel(desk, session.racers, session.localId, session.online ? undefined : () => this.finishMission(r)); r.hud.el.append(r.guess.el); }
    if (this.paused) this.setPaused(false); r.guess.show(); r.guess.update(g.over ? secondsLeft(g, session.sim.tick) : undefined);
  }
  private finishSolo(r: Race) {
    if (r.ghost) return this.finishGhost(r);
    r.style.update(0);
    const { sim, racers } = r.session;
    const rows = sim.ranking().map((c) => { const x = racers.find((q) => q.id === c.id)!; return { name: x.name, car: getCar(x.car).name, time: c.progress.finish * DT, id: c.id, tint: r.session.party && sideTint(r.session.party, c.id), me: c.id === 0 }; });
    // Rivals still on track get an estimate from their remaining distance instead of a false DNF.
    const now = (sim.tick - sim.startTick) * DT, total = sim.laps * sim.track.length;
    sim.ranking().forEach((c, i) => { if (!rows[i].time) rows[i].time = now + (total - sim.distance(c)) / Math.max(30, sim.distance(c) / now); });
    const e = r.event, s = this.settings; let award: HTMLElement | undefined, gained = 0;
    if (e) {
      const me = rows.findIndex((x) => x.me), v = e.mode === 'race' ? me + 1 : e.mode === 'time' ? rows[me].time : r.style.drift, stars = starsFor(e, v), had = CARS.filter((c) => unlocked(s, c.id)).length;
      gained = Math.max(0, stars - (s.stars[e.id] ?? 0)); s.stars[e.id] = Math.max(s.stars[e.id] ?? 0, stars); const won = CARS.filter((c) => unlocked(s, c.id)); award = screens.award(e, stars, v, won.length > had ? won.at(-1)!.name : '');
    }
    const next = e && nextEvent(s);
    this.showResults(rows, [next && next !== e && s.stars[e.id] ? h('button.primary', { onclick: () => void this.continueCareer() }, `Next: ${next.name}`) : null, h(next && next !== e && s.stars[e!.id] ? 'button.ghost' : 'button.primary', { onclick: () => void this.startSolo() }, e ? 'Try again' : 'Race again'), h('button.ghost', { onclick: () => void this.toMenu(e ? 'career' : 'solo') }, e ? 'All events' : 'Change setup'), h('button.ghost', { onclick: () => void this.toMenu('menu') }, 'Main menu')].filter((x) => x !== null), award, gained, undefined, this.headline(r));
  }

  // --- Rooms ---------------------------------------------------------------
  private get join() { const { name, car, paint } = this.settings; return { name, car, paint, track: this.track, tune: this.admin.overrides(car) }; }
  private wireInvites() {
    this.chat.onInvite = (i) => this.invite.show(i); this.chat.onBeaten = (b) => { this.beatenNews.push(b); this.tellBeaten(); }; this.chatDock.onGhost = (id) => void this.raceGhost(id);
    this.chat.onInvited = (to, ok) => this.lobbyScreen?.invitedBack(to, ok);
    this.chat.onWho = () => { this.lobbyScreen?.refresh(); this.joins.update(this.chat.who, this.settings.name, this.home()); };
  }
  /** The home screen, not in a race or a room: the only place join toasts show. */
  /** Where this player is, for the online list and the chat: racing, in a friends lobby, or on the menus. */
  status(): 'menu' | 'lobby' | 'race' { return this.race ? 'race' : this.lobby.room ? 'lobby' : 'menu'; }
  /** Tells the server at once when the player's place changed; checked every second, sent only on a change. */
  private place = 'menu';
  private placeCheck() { const s = this.status(); if (s === this.place) return; this.place = presence.s = s; this.chat.sync(); pingNow(); }
  private home() { return this.screen === 'menu' && !this.race && !this.lobby.room && !document.hidden; }
  /** Joins the room an invitation was for, leaving whatever race or room this player is in first. */
  async acceptInvite(code: string) {
    if (this.lobby.room?.roomId === code) return;
    if (this.race) this.endRace();
    if (this.lobby.room) { await this.lobby.leave(); this.lobbyScreen = undefined; }
    const err = await this.joinRoom(code); if (err) { this.toast(err); void this.toMenu('menu'); }
  }
  async createRoom() { try { this.enterRoom(await this.lobby.create(this.join)); } catch (e) { return joinError(e); } }
  async joinRoom(code: string) { try { this.enterRoom(await this.lobby.join(code, this.join)); } catch (e) { return joinError(e); } }
  private enterRoom(room: RaceRoomClient) {
    history.replaceState(null, '', `?room=${room.roomId}`); this.connected = true; this.raceNo = -1; let phase = '', busy = false;
    this.lobbyScreen = new screens.LobbyScreen(this, room.sessionId, room.roomId);
    const s0 = () => room.state;
    room.onMessage('notice', (m: string) => this.lobbyScreen?.say(m)); room.onMessage('react', (m: { slot: number; n: number }) => { const p = ([...s0().players.values()] as PlayerState[]).find((x) => x.slot === m.slot); if (p) this.race?.reacts?.show(m.n, p.name, p === s0().players.get(room.sessionId)); });
    room.onMessage('*', () => undefined);
    const sync = async () => {
      if (busy || this.lobby.room !== room) return; const s = room.state; busy = true;
      try {
        if (s.phase === 'lobby') {
          if (phase !== 'lobby') { phase = 'lobby'; if (this.race) { this.endRace(); } await this.openWorld(s.track); this.hideLoading(); this.lobbyScreen!.render(s); this.go('lobby'); }
          if (s.track !== this.track) { await this.openWorld(s.track); this.hideLoading(); }
          this.followDeal(); this.lobbyScreen!.render(s);
        } else if ((s.phase === 'loading' || s.phase === 'race') && this.raceNo !== s.race) {
          phase = s.phase; this.raceNo = s.race; await this.openWorld(s.track);
          const n = new NetSession(room); n.rtt = this.lobby.rtt || 60; await this.startRace(n); room.send('loaded', s.race);
        } else if (s.phase === 'loading' && this.race) { this.showWaiting(room);
        } else if (s.phase === 'race' && this.waiting.isConnected) { this.waiting.remove();
        } else if (s.phase === 'results' && phase !== 'results') {
          // Last one over the line: the finale plays out first.
          const wait = (this.race?.finale ?? 0) - performance.now(); if (wait > 0) await new Promise((r) => setTimeout(r, wait)); if (s.phase !== 'results' || this.lobby.room !== room) return;
          phase = 'results'; const host = s.host === room.sessionId, drift = s.mode === 'drift', series = s.rounds > 1, more = s.round < s.rounds;
          const list = ([...s.players.entries()] as [string, PlayerState][]).sort((a, b) => a[1].place - b[1].place);
          const all = s.mode === 'mission' && s.reveal ? JSON.parse(s.reveal) as Reveal[] : undefined, bySlot = (n: number) => { const p = list.find(([, x]) => x.slot === n)?.[1]; return p && { name: p.name, car: p.car }; };
          const rows: screens.ResultRow[] = all ? this.missionRows(all, bySlot, s.players.get(room.sessionId)?.slot ?? -1) : list.map(([id, p]) => ({ id: p.slot, name: p.name, car: getCar(p.car).name, time: p.time, score: drift ? p.style : undefined, note: isParty(s.mode) && MODE_INFO[s.mode].timed ? partyNote({ mode: s.mode } as PartyState, p as unknown as PartyCar, s.startTick, getTrack(s.track).length) : undefined, tint: this.race?.session.party && sideTint(this.race.session.party, p.slot), me: id === room.sessionId }));
          const next = !series ? 'Rematch' : more ? `Next: round ${s.round + 1} of ${s.rounds}` : 'New series';
          const table = series ? screens.standings(list.map(([, p]) => p), s.players.get(room.sessionId), s.round, s.rounds) : undefined;
          const buttons = [host ? h('button.primary', { onclick: () => room.send('rematch') }, next) : h('p.hint', {}, series && more ? 'The host starts the next round.' : 'The host can start a rematch.'), h('button.ghost', { onclick: () => this.leaveRoom() }, 'Leave room')];
          // Back from a page reload with the race already over: there is a result to show, but no car to drive.
          if (this.race) this.showResults(rows, buttons, undefined, 0, table, all ? this.missionHead(rows) : this.headline(this.race)); else { this.page.replaceChildren(screens.results(rows, [], buttons, { table })); this.hideLoading(); }
        }
      } catch (e) { if (this.lobby.room === room) { console.error(e); this.toast('Something went wrong joining the race'); this.leaveRoom(); } } finally { busy = false; }
    };
    room.onStateChange(() => void sync()); void sync();
    // State may settle while a track is loading, with no further patch to wake us.
    const poll = setInterval(() => { if (this.lobby.room !== room) clearInterval(poll); else void sync(); }, 500);
    room.onDrop(() => { this.connected = false; this.toast('Connection lost. Reconnecting'); }); room.onReconnect(() => { this.connected = true; this.toast('Reconnected'); });
    room.onLeave((code) => { if (this.lobby.room !== room) return; this.toast(code === 4100 ? 'The host removed you from the room' : code === 4101 ? 'Loading took too long, so the race started without you' : 'Disconnected from the room'); this.leaveRoom(); });
  }
  /** Covers the grid until every invited player has finished loading. */
  private waiting = h('section.panel.paused.waiting'); private waitingFor = '';
  private showWaiting(room: RaceRoomClient) {
    const s = room.state, list = [...s.players.entries()] as [string, PlayerState][], sig = JSON.stringify([s.race, s.host, list.map(([id, p]) => [id, p.loaded, p.connected])]);
    if (!s.players.get(room.sessionId)?.loaded) room.send('loaded', s.race); // lost in a dropped connection
    if (!this.waiting.isConnected) this.page.append(this.waiting); if (sig === this.waitingFor) return; this.waitingFor = sig;
    const left = list.filter(([, p]) => !p.loaded || !p.connected);
    this.waiting.replaceChildren(h('header', {}, h('h1', {}, 'Waiting for everyone'), h('p', {}, left.length ? `${left.map(([, p]) => p.name).join(', ')} still loading. The countdown starts when all cars are ready.` : 'All ready.')),
      h('ul.drivers', {}, list.map(([id, p]) => { const ok = p.loaded && p.connected; return h('li', {}, h('b', {}, p.name), h(ok ? 'em.ok' : 'em', {}, ok ? 'Ready' : p.connected ? 'Loading' : 'Reconnecting'), !ok && p.connected && s.host === room.sessionId && id !== room.sessionId && h('button.kick', { onclick: () => room.send('kick', id) }, 'Remove')); })),
      h('button.ghost', { onclick: () => this.leaveRoom() }, 'Leave room'));
  }
  leaveRoom() { void this.lobby.leave(); this.lobbyScreen = undefined; this.hadCar = ''; void this.showCar(); this.adminPanel.follow(); history.replaceState(null, '', location.pathname); void this.toMenu('menu'); }

  // --- Frame ---------------------------------------------------------------
  /** Display refresh interval, as the median of recent animation-frame gaps; frames skipped by the cap still count. */
  private vsync = 1000 / 60; private gaps: number[] = []; private rawLast = 0; private waited = 0;
  private advised = false;
  /** The player's own limit, or the steady rate chosen for slow hardware before the race. */
  private get cap() { return this.settings.fpsCap || (this.settings.quality === 'auto' && this.settings.tier?.cap) || 0; }
  /** True when this animation frame should be skipped to honour the frame-rate cap. Skips whole display
   *  refreshes, so a 60 cap on a 144 Hz screen renders every second refresh (72) instead of an uneven 2-3-2-3. */
  private capped(): boolean {
    const t = performance.now(), gap = t - this.rawLast; this.rawLast = t;
    if (gap > 2 && gap < 60) { this.gaps.push(gap); if (this.gaps.length > 48) this.gaps.shift(); if (this.gaps.length % 12 === 0) { const g = [...this.gaps].sort((a, b) => a - b); this.vsync = g[g.length >> 1]; } }
    const cap = this.cap; if (!cap) return false;
    const every = Math.max(1, Math.floor(1000 / this.vsync / cap + 0.25));
    if (++this.waited < every) return true;
    this.waited = 0; return false;
  }
  /** Start lights over the grid (circuits only): one more each step of the countdown, all out at the start. */
  private lights(r: Race) {
    const { sim } = r.session, total = COUNTDOWN_TICKS / TICK_RATE, left = (sim.startTick - sim.tick) / TICK_RATE;
    this.world!.startLights(left > 0 && left < total ? Math.min(5, Math.ceil(((total - left) / (total - 0.5)) * 5)) : 0);
  }
  /** Gamepad vibration from what the car is doing. Runs before the view clears the frame's impacts. */
  private lastGear = 1;
  private feel(car: Race['view']['local']['car']) {
    const { tel, state: st } = car, i = this.input;
    if (tel.impact > 0.1) i.rumble(Math.min(1, 0.25 + tel.impact * 1.2), 0.7, 160 + tel.impact * 200);
    else if (tel.scrape) i.rumble(0.2, 0.45, 90);
    else if (tel.rough > 0.15) i.rumble(0.12 + tel.rough * 0.3, 0.1, 90);
    else if (st.drift && st.slide > 0.4) i.rumble(0.05, 0.12 + 0.2 * Math.min(1, Math.abs(tel.slipAngle) * 2), 90);
    else if (st.boosting || st.surge > 0) i.rumble(0.18, 0.22, 90);
    if (st.gear !== this.lastGear) { if (st.gear > this.lastGear && this.lastGear > 0) i.rumble(0.35, 0.1, 70); this.lastGear = st.gear; }
  }
  private frame() {
    if (this.capped()) return;
    const now = performance.now(), ms = now - this.last; this.last = now; const dt = Math.min(ms / 1000, 0.1), r = this.race; this.input.poll();
    if (r) {
      const stop = this.paused && !r.session.online;
      if (!stop) {
        r.session.update(dt, () => { const i = this.input.sample(); return r.show?.out ? NEUTRAL : i; });
        if (r.view.local.car.tel.impact > 0.12 && now - r.hitAt > 600) { r.hits++; r.hitAt = now; }
        this.feel(r.view.local.car);
        const me = r.view.local, i = Math.max(0, me.car.state.hint), tick = me.car;
        if (!tick.progress.finish) { r.top = Math.max(r.top, tick.tel.speed); if (tick.state.drift) r.drift += dt; }
        this.audio.update(me, this.engine.camera, this.world!.sky[i], dt, false); r.style.update(dt); this.world!.items.update(dt); r.coach?.update(dt, me.car, r.session.sim.tick > r.session.sim.startTick); r.view.update(dt, this.input.lookBack); this.lights(r); r.hud.update(dt, this.lobby.rtt, this.connected); r.show?.update(dt); r.talk.update(dt);
        if (r.show && !r.done && r.session.party!.over && MODE_INFO[r.session.party!.mode].timed) { if (!r.finale) this.partyOver(r); else if (!r.session.online && now > r.finale) this.finishParty(r); }
        if (r.reacts && !r.done) r.reacts.open = r.view.watched !== me;
        if (tick.progress.finish && !r.done) { if (!r.finale) this.celebrate(r); else if (now > r.finale) { if (r.session.mission) this.guessing(r); else if (!r.session.online) this.finishSolo(r); } } else if (!r.done && r.session.mission && r.session.party!.over) this.guessing(r);
      } else this.audio.update(r.view.local, this.engine.camera, 1, dt, true);
    } else this.stage?.update(dt);
    // Colour drains from the picture while a lost race sinks in. Done here, as a filter on the page would cost a full-screen pass.
    const grey = this.engine.fx.grey; grey.value += ((r?.lost && now < r.finale ? 0.85 : 0) - grey.value) * Math.min(1, dt * 6);
    if (this.world && !this.tuning) this.engine.render(this.world.scene);
    const cpu = performance.now() - now;
    this.perf.frame(ms, cpu, r?.session, this.lobby.rtt); this.recorder.frame(ms, cpu);
    const cap = this.cap, target = cap ? Math.max(1000 / 60, 1000 / cap) : 1000 / 60;
    if (this.settings.quality !== 'auto') {
      if (!this.tuning && !this.advised && this.engine.struggling(ms, target)) { this.advised = true; this.toast('These graphics are too heavy for this computer. Settings, Quality, Auto finds what it can run smoothly.', true); }
    } else if (!r) {
      const seen = this.engine.pace;
      if (!this.tuning && !this.retuned && !this.lobby.room && !this.loading.classList.contains('on') && this.engine.struggling(ms, target)) { this.retuned = true; if (!this.settings.tier?.cap) void this.remeasure(seen); }
    } else if (!this.paused && this.engine.struggling(ms, target)) {
      // Switching now would recompile every shader mid-corner, so the lighter tier waits for the next race.
      const order = ladder.names, n = order.indexOf(this.engine.quality.name);
      if (n > 0 || this.engine.scale > 0.71 || !this.settings.tier?.cap) { this.settings.tier = n > 0 ? { gpu: this.gpuKey, name: order[n - 1] } : this.engine.scale > 0.71 ? { gpu: this.gpuKey, name: order[0], scale: Math.max(0.7, this.engine.scale * 0.85), cap: this.settings.tier?.cap } : { gpu: this.gpuKey, name: order[0], scale: this.engine.scale, cap: STEADY }; this.save(); this.toast('Graphics will be lighter from the next race'); }
    }
  }
}
