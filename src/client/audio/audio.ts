import type * as THREE from 'three/webgpu';
import { getCar } from '../../shared/cars';
import { clamp01, damp, lerp } from '../../shared/math';
import type { CarView } from '../car/view';
import type { Settings } from '../game/settings';
import { LOOP_RPM, renderEngine } from './engine-synth';

/** Crossfades engine loops around the current RPM. */
class EngineVoice {
  readonly out: GainNode; private lp: BiquadFilterNode; private src: AudioBufferSourceNode[]; private g: GainNode[]; private load = 0;
  constructor(private ctx: AudioContext, loops: AudioBuffer[], dest: AudioNode) {
    this.out = ctx.createGain(); this.out.gain.value = 0; this.lp = ctx.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.Q.value = 0.6;
    this.lp.connect(this.out).connect(dest);
    this.g = loops.map(() => { const g = ctx.createGain(); g.gain.value = 0; g.connect(this.lp); return g; });
    this.src = loops.map((b, i) => { const s = ctx.createBufferSource(); s.buffer = b; s.loop = true; s.connect(this.g[i]); s.start(0, Math.random() * b.duration); return s; });
  }
  set(rpm: number, throttle: number, volume: number, dt: number) {
    const t = this.ctx.currentTime; this.load = damp(this.load, throttle, 14, dt);
    for (let i = 0; i < LOOP_RPM.length; i++) {
      const lo = LOOP_RPM[i - 1] ?? 0, mid = LOOP_RPM[i], hi = LOOP_RPM[i + 1] ?? 1e5;
      const w = rpm < mid ? clamp01((rpm - lo) / (mid - lo)) : clamp01((hi - rpm) / (hi - mid));
      this.g[i].gain.setTargetAtTime(Math.sin(((i === 0 && rpm < mid ? 1 : w) * Math.PI) / 2), t, 0.015);
      this.src[i].playbackRate.setTargetAtTime(rpm / mid, t, 0.012);
    }
    this.lp.frequency.setTargetAtTime(lerp(900, 2600, rpm / 8400) + this.load * lerp(1600, 7000, rpm / 8400), t, 0.03);
    this.out.gain.setTargetAtTime(volume * lerp(0.42, 1, this.load), t, 0.03);
  }
  stop() { this.out.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05); for (const s of this.src) s.stop(this.ctx.currentTime + 0.3); }
}

/** All sound is synthesised, and every race sound follows live vehicle telemetry. */
export class GameAudio {
  private ctx?: AudioContext; private master!: GainNode; private fx!: GainNode; private dry!: GainNode; private wet!: GainNode;
  private noise!: AudioBuffer; private loops = new Map<string, AudioBuffer[]>();
  private mine?: EngineVoice; private others: { v: CarView; e: EngineVoice; pan: PannerNode }[] = [];
  private beds: Record<string, { g: GainNode; f: BiquadFilterNode }> = {}; private gear = 1; private boosting = 0; private lastHit = 0;
  constructor(private settings: Settings) {
    const unlock = () => { this.init(); void this.ctx?.resume(); };
    for (const e of ['pointerdown', 'keydown', 'gamepadconnected']) addEventListener(e, unlock);
    document.addEventListener('visibilitychange', () => { if (document.hidden) void this.ctx?.suspend(); else void this.ctx?.resume(); });
  }
  private init() {
    if (this.ctx) return;
    const c = (this.ctx = new AudioContext({ latencyHint: 'interactive' })), limiter = c.createDynamicsCompressor();
    limiter.threshold.value = -12; limiter.ratio.value = 8; limiter.attack.value = 0.004;
    this.master = c.createGain(); this.master.connect(limiter).connect(c.destination);
    this.dry = c.createGain(); this.dry.connect(this.master); this.wet = c.createGain(); this.wet.gain.value = 0;
    const len = Math.floor(c.sampleRate * 1.7), ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2); }
    const conv = c.createConvolver(); conv.buffer = ir; this.dry.connect(this.wet).connect(conv).connect(this.master);
    this.fx = c.createGain(); this.fx.connect(this.dry);
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate); const n = this.noise.getChannelData(0); for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
    const bed = (name: string, type: BiquadFilterType, freq: number, q: number) => {
      const s = c.createBufferSource(); s.buffer = this.noise; s.loop = true; const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
      const g = c.createGain(); g.gain.value = 0; s.connect(f).connect(g).connect(this.fx); s.start(0, Math.random()); this.beds[name] = { g, f };
    };
    bed('wind', 'bandpass', 500, 0.5); bed('skid', 'bandpass', 1050, 9); bed('scrub', 'bandpass', 480, 1.2); bed('road', 'lowpass', 190, 0.5); bed('gravel', 'bandpass', 1700, 0.5); bed('nitro', 'bandpass', 900, 0.8); bed('scrape', 'bandpass', 2700, 2.5); bed('air', 'lowpass', 420, 0.3);
    if (this.pending) { const p = this.pending; this.pending = undefined; this.startRace(p.me, p.all); }
  }
  private pending?: { me: CarView; all: CarView[] };
  private engine(id: string) {
    let l = this.loops.get(id);
    if (!l && getCar(id).bike) this.loops.set(id, (l = renderEngine(this.ctx!, 10, 5))); // revs far higher than the cars: more firings per turn gives the pitch
    if (!l) this.loops.set(id, (l = renderEngine(this.ctx!, /^(m4|e36|gt3rs|rx7|rx7tuned|rs5|mcl35|r35|r35gt|p9\d+|jzx100|amr23)$/.test(id) ? 6 : 8, id.length * 7 + id.charCodeAt(0))));
    return l;
  }
  startRace(me: CarView, all: CarView[]) {
    if (!this.ctx) { this.pending = { me, all }; return; }
    this.stopRace();
    this.mine = new EngineVoice(this.ctx, this.engine(me.car.spec.id), this.dry);
    for (const v of all) if (v !== me) {
      const pan = this.ctx.createPanner(); pan.panningModel = 'equalpower'; pan.distanceModel = 'inverse'; pan.refDistance = 5; pan.rolloffFactor = 1.3; pan.connect(this.dry);
      this.others.push({ v, pan, e: new EngineVoice(this.ctx, this.engine(v.car.spec.id), pan) });
    }
  }
  stopRace() {
    this.pending = undefined; this.mine?.stop(); this.mine = undefined; for (const o of this.others) o.e.stop(); this.others = [];
    if (this.ctx) for (const b of Object.values(this.beds)) b.g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
  }
  private spinning = false;
  /** The commentator is speaking: everything else steps back a little. */
  duck = false;
  private bed(name: string, gain: number, freq?: number) {
    const b = this.beds[name], t = this.ctx!.currentTime; b.g.gain.setTargetAtTime(gain, t, 0.04); if (freq) b.f.frequency.setTargetAtTime(freq, t, 0.05);
  }

  update(me: CarView, cam: THREE.Camera, sky: number, dt: number, muted: boolean) {
    const c = this.ctx; if (!c || !this.mine) return;
    const s = this.settings, { tel, state } = me.car, v = Math.abs(tel.speed), k = clamp01(v / 90), t = c.currentTime;
    this.master.gain.setTargetAtTime(muted ? 0 : s.master * (this.duck ? 0.55 : 1), t, this.duck ? 0.12 : 0.05); this.fx.gain.value = s.effects; this.wet.gain.setTargetAtTime((1 - sky) * 0.5, t, 0.1);
    this.mine.set(state.rpm, state.shift ? 0.1 : tel.throttle, s.engine * 0.85, dt);
    const slip = Math.max(...tel.slip.map((x, i) => (tel.contact[i] ? x : 0))), tar = tel.rough < 0.5 ? 1 : 0;
    this.bed('wind', k * k * 0.4, 350 + k * 900); this.bed('road', Math.min(1, v / 30) * 0.22 + tel.rough * 0.5, 120 + k * 160);
    this.bed('skid', tar * clamp01((slip - 0.25) * 1.5) * clamp01(v / 12) * 0.75, 850 + slip * 220 + Math.sin(t * 23) * 45); this.bed('scrub', tar * slip * clamp01(v / 12) * 0.28);
    this.bed('gravel', tel.rough > 0.5 ? clamp01(v / 25) * 0.4 : 0); this.bed('nitro', me.boost * 0.5, 700 + me.boost * 900); this.bed('scrape', tel.scrape * clamp01(v / 25) * 0.35);
    this.bed('air', 0.07 + Math.sin(t * 0.45) * 0.03);
    if (state.gear !== this.gear) { if (state.gear > this.gear && this.gear > 0) this.burst(0.07, 420, 0.22, 'lowpass'); this.gear = state.gear; }
    if (state.boosting && !this.boosting) { this.burst(0.5, 1400, 0.4, 'bandpass'); this.burst(0.22, 260, 0.7, 'lowpass'); this.tone(95, 0.3, 0.35, 'sine', 36); }
    if (!state.boosting && this.boosting) setTimeout(() => this.burst(0.09, 620, 0.5, 'lowpass'), 230); // with the pop of the flame
    this.boosting = state.boosting;
    const spin = !!state.spin; if (spin && !this.spinning) this.burst(0.6, 700, 0.45, 'bandpass'); this.spinning = spin;
    if (tel.impact > 0.06 && t - this.lastHit > 0.14) { this.lastHit = t; this.burst(0.28, 900, 0.35 + tel.impact, 'lowpass'); this.tone(70, 0.2, 0.5 * tel.impact + 0.15, 'sine', 35); }
    const L = c.listener, f = cam.matrixWorld.elements;
    if (L.positionX) { L.positionX.value = f[12]; L.positionY.value = f[13]; L.positionZ.value = f[14]; L.forwardX.value = -f[8]; L.forwardY.value = -f[9]; L.forwardZ.value = -f[10]; L.upX.value = f[4]; L.upY.value = f[5]; L.upZ.value = f[6]; }
    else { L.setPosition(f[12], f[13], f[14]); L.setOrientation(-f[8], -f[9], -f[10], f[4], f[5], f[6]); }
    for (const o of this.others) {
      o.pan.positionX.value = o.v.pos.x; o.pan.positionY.value = o.v.pos.y; o.pan.positionZ.value = o.v.pos.z;
      const dx = me.pos.x - o.v.pos.x, dz = me.pos.z - o.v.pos.z, d = Math.hypot(dx, dz) || 1, a = me.car.body.linvel(), b = o.v.car.body.linvel();
      const closing = ((b.x - a.x) * dx + (b.z - a.z) * dz) / d; // Doppler
      o.e.set(o.v.car.state.rpm * (1 + Math.max(-0.25, Math.min(0.25, closing / 340))), o.v.car.tel.throttle, o.v.car.active ? s.engine * 0.8 : 0, dt);
    }
  }
  private burst(len: number, freq: number, vol: number, type: BiquadFilterType) {
    const c = this.ctx; if (!c) return;
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(); s.buffer = this.noise; f.type = type; f.frequency.value = freq;
    g.gain.setValueAtTime(vol, c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + len); s.connect(f).connect(g).connect(this.fx); s.start(0, Math.random(), len + 0.05);
  }
  private tone(freq: number, len: number, vol: number, type: OscillatorType, to = freq) {
    const c = this.ctx; if (!c) return;
    const o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(freq, c.currentTime); o.frequency.exponentialRampToValueAtTime(to, c.currentTime + len);
    g.gain.setValueAtTime(vol, c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + len); o.connect(g).connect(this.fx); o.start(); o.stop(c.currentTime + len);
  }
  ui(kind: 'move' | 'select' | 'back') { if (kind === 'move') this.tone(1500, 0.03, 0.035, 'triangle'); else if (kind === 'select') { this.tone(620, 0.09, 0.12, 'triangle', 980); } else this.tone(640, 0.09, 0.09, 'triangle', 380); }
  /** Someone tagged the player in the chat: two soft rising notes, the second a moment after the first. */
  ping() { this.tone(1320, 0.16, 0.07, 'sine'); const c = this.ctx; if (c) setTimeout(() => this.tone(1760, 0.22, 0.06, 'sine'), 110); }
  beep(go: boolean) { this.tone(go ? 1040 : 520, go ? 0.7 : 0.2, 0.28, 'square'); this.tone(go ? 1560 : 780, go ? 0.7 : 0.2, 0.12, 'sine'); }
  pickup(pad: boolean) { if (pad) { this.tone(180, 0.5, 0.2, 'sawtooth', 900); } else { this.tone(900, 0.1, 0.14, 'triangle', 1400); setTimeout(() => this.tone(1500, 0.16, 0.12, 'triangle', 2100), 70); } }
  knock() { this.burst(0.35, 1100, 0.9, 'lowpass'); this.tone(80, 0.28, 0.5, 'sine', 32); }
  /** The finish: a rising fanfare for the podium, a sad trombone below it. */
  finale(lost: boolean) {
    const at = (ms: number, f: number, len: number, to = f) => setTimeout(() => this.tone(f, len, 0.2, lost ? 'sawtooth' : 'triangle', to), ms);
    if (lost) { at(250, 311, 0.4, 294); at(650, 294, 0.4, 277); at(1050, 277, 0.4, 262); at(1450, 262, 1.3, 208); } else { at(0, 523, 0.22); at(130, 659, 0.22); at(260, 784, 0.22); at(400, 1047, 1); at(400, 1319, 1); at(400, 784, 1); }
  }
  // --- Party modes
  /** One tick of the bomb. */
  tick(vol: number, hurry: boolean) { this.tone(hurry ? 1900 : 1250, 0.05, 0.16 * vol, 'square'); this.tone(hurry ? 950 : 620, 0.07, 0.12 * vol, 'triangle'); }
  passed(toMe: boolean) { if (toMe) { this.tone(420, 0.16, 0.24, 'sawtooth', 300); setTimeout(() => this.tone(300, 0.3, 0.24, 'sawtooth', 170), 130); } else { this.tone(660, 0.1, 0.16, 'triangle', 990); setTimeout(() => this.tone(1320, 0.2, 0.14, 'triangle'), 90); } }
  blast(vol: number) { this.burst(0.9, 420, 1.5 * vol, 'lowpass'); this.burst(0.25, 2400, 0.7 * vol, 'highpass'); this.burst(2.2, 160, 1.3 * vol, 'lowpass'); this.tone(110, 1.1, 0.8 * vol, 'sine', 24); }
  gone(me: boolean) { this.tone(me ? 330 : 520, 0.22, 0.2, 'sawtooth', me ? 247 : 392); setTimeout(() => this.tone(me ? 220 : 392, 0.5, 0.2, 'sawtooth', me ? 110 : 330), 200); }
  private wail = false;
  siren(vol: number) { this.wail = !this.wail; this.tone(this.wail ? 720 : 540, 0.4, 0.07 * vol, 'sawtooth', this.wail ? 760 : 520); }
  /** Oil, cones or a sign: put down by this player, or driven into. */
  dropped() { this.tone(880, 0.08, 0.14, 'triangle', 420); this.burst(0.12, 700, 0.3, 'lowpass'); }
  trap(kind: number, vol: number) { if (kind === 0) { this.burst(0.7, 1500, 0.6 * vol, 'bandpass'); this.tone(900, 0.6, 0.1 * vol, 'sine', 260); } else { this.burst(0.2, 1300, 1.1 * vol, 'lowpass'); for (let i = 1; i < 5; i++) setTimeout(() => this.burst(0.08, 900 + i * 260, 0.5 * vol, 'bandpass'), i * 85); } }
  /** The picture freezing on the line. */
  shutter() { this.burst(0.05, 3200, 0.8, 'highpass'); setTimeout(() => this.burst(0.06, 2200, 0.6, 'highpass'), 70); }
  lap() { this.tone(880, 0.12, 0.15, 'triangle'); setTimeout(() => this.tone(1320, 0.25, 0.15, 'triangle'), 110); }
}
