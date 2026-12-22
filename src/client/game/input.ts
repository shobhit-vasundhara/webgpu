import { clamp, clamp01 } from '../../shared/math';
import { F_ANALOG, F_HANDBRAKE, F_MANUAL, F_NITRO, F_RECOVER, F_SHIFT_DOWN, F_SHIFT_UP, F_SPIN, quantize, type DriverInput } from '../../shared/input';
import type { Action, Settings } from './settings';

type PadButton = 'confirm' | 'back' | 'pause' | 'up' | 'down' | 'left' | 'right';
/** Standard-mapping button indices. */
const PAD = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, lt: 6, rt: 7, back: 8, start: 9, rs: 11 } as const;
/** Past this deflection the stick counts as fully over: worn sticks rarely reach 1.0. */
const OUTER = 0.95;
/** Two presses of the drift button within this many milliseconds are a double tap. */
const DOUBLE_TAP = 300;

/** Keyboard and gamepad, sampled once per simulation tick. The most recently used device wins. */
export class InputSystem {
  enabled = true;
  lookBack = false;
  onAction?: (a: 'camera' | 'pause') => void;
  onPad?: (b: PadButton) => void;
  onPadChange?: (name: string | null) => void;
  padName: string | null = null;
  /** Buttons held on the on-screen controls; null until they are used. Throttle is automatic. */
  touch: Set<string> | null = null;
  private down = new Set<string>(); private pad = false; private prev: boolean[] = [];
  private tapped = -Infinity;
  /** Steering key pressed last: with both held, it wins, as in arcade racers, so a quick left-right swap never goes dead. */
  private lastTurn = 0;
  /** Gear changes and spins pressed since the last tick. Each is delivered to exactly one tick, so none is lost or repeated. */
  private shifts = 0;
  private rumbleUntil = 0;

  constructor(private settings: Settings) {
    addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement;
      if (t.tagName === 'INPUT' || t.tagName === 'SELECT') return;
      if (this.enabled && this.isBound(e.code)) e.preventDefault();
      if (!e.repeat) {
        if (e.code === 'Escape') this.onAction?.('pause');
        if (this.settings.keys.camera.includes(e.code)) this.onAction?.('camera');
        if (this.settings.keys.handbrake.includes(e.code)) this.driftTap();
        if (this.settings.keys.shiftUp?.includes(e.code)) this.shifts |= F_SHIFT_UP;
        if (this.settings.keys.shiftDown?.includes(e.code)) this.shifts |= F_SHIFT_DOWN;
      }
      if (!e.repeat) { if (this.settings.keys.left.includes(e.code)) this.lastTurn = 1; if (this.settings.keys.right.includes(e.code)) this.lastTurn = -1; }
      this.down.add(e.code); this.pad = false;
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => this.down.clear());
    addEventListener('gamepadconnected', (e) => { this.padName = e.gamepad.id; this.onPadChange?.(e.gamepad.id); });
    addEventListener('gamepaddisconnected', () => { this.padName = null; this.pad = false; this.onPadChange?.(null); });
  }
  /** Call on every fresh press of the drift button. The second of a quick pair asks for a spin. Judged on presses rather
   *  than on what each tick sees held, so a fast double tap counts at any frame rate. */
  driftTap() {
    if (!this.enabled) return;
    const now = performance.now();
    if (now - this.tapped < DOUBLE_TAP) { this.shifts |= F_SPIN; this.tapped = -Infinity; } else this.tapped = now;
  }
  get manual() { return this.settings.gearbox === 'manual'; }
  /** The gamepad is the device in use, so rumble and button hints apply. */
  get usingPad() { return this.pad; }
  private isBound(code: string) { return Object.values(this.settings.keys).some((k) => k.includes(code)); }
  private key(a: Action) { return (this.settings.keys[a] ?? []).some((k) => this.down.has(k)); }
  private gamepad() { return navigator.getGamepads?.().find((g) => g?.connected && g.mapping === 'standard') ?? navigator.getGamepads?.().find((g) => g?.connected) ?? null; }

  /** Edge-triggered buttons, once per frame. */
  poll() {
    const g = this.gamepad(); if (!g) return;
    const now = g.buttons.map((b) => b.pressed), hit = (i: number) => now[i] && !this.prev[i];
    const map: [number, PadButton][] = [[PAD.a, 'confirm'], [PAD.b, 'back'], [PAD.start, 'pause'], [12, 'up'], [13, 'down'], [14, 'left'], [15, 'right']];
    for (const [i, b] of map) if (hit(i)) this.onPad?.(b);
    if (hit(PAD.start)) this.onAction?.('pause');
    if (hit(PAD.y)) this.onAction?.('camera');
    if (hit(PAD.a) || (!this.manual && hit(PAD.rb))) this.driftTap();
    // Manual gearbox takes the bumpers: right shifts up, left shifts down.
    if (this.manual && this.enabled) { if (hit(PAD.rb)) this.shifts |= F_SHIFT_UP; if (hit(PAD.lb)) this.shifts |= F_SHIFT_DOWN; }
    this.prev = now;
  }

  sample(): DriverInput {
    if (!this.enabled) { this.shifts = 0; return { throttle: 0, brake: 0, steer: 0, flags: 0 }; }
    const s = this.settings, g = this.gamepad(), manual = this.manual;
    const gear = (manual ? F_MANUAL : 0) | this.shifts; this.shifts = 0;
    if (g) {
      const raw = g.axes[0] ?? 0, mag = clamp01((Math.abs(raw) - s.deadZone) / (OUTER - s.deadZone));
      const thr = g.buttons[PAD.rt]?.value ?? 0, brk = g.buttons[PAD.lt]?.value ?? 0;
      if (mag > 0.05 || thr > 0.05 || brk > 0.05) this.pad = true;
      if (this.pad) {
        this.lookBack = !!g.buttons[PAD.rs]?.pressed;
        const b = (i: number) => !!g.buttons[i]?.pressed;
        return quantize({
          throttle: thr, brake: brk, steer: clamp(-Math.sign(raw) * Math.pow(mag, clamp(s.padCurve ?? 1.45, 1, 2.6)) * s.padSensitivity, -1, 1),
          flags: F_ANALOG | gear | (b(PAD.a) || (!manual && b(PAD.rb)) ? F_HANDBRAKE : 0) | (b(PAD.b) || (!manual && b(PAD.lb)) ? F_NITRO : 0) | (b(PAD.back) ? F_RECOVER : 0),
        });
      }
    }
    if (this.touch) {
      const b = (k: string) => this.touch!.has(k);
      return quantize({ throttle: b('brake') ? 0 : 1, brake: b('brake') ? 1 : 0, steer: b('left') && !b('right') ? 1 : b('right') && !b('left') ? -1 : 0, flags: (gear & F_SPIN) | (b('drift') ? F_HANDBRAKE : 0) | (b('nitro') ? F_NITRO : 0) });
    }
    this.lookBack = this.key('lookBack');
    return quantize({
      throttle: this.key('throttle') ? 1 : 0, brake: this.key('brake') ? 1 : 0,
      steer: this.keySteer() * clamp(s.keySensitivity, 0.5, 1),
      flags: gear | (this.key('handbrake') ? F_HANDBRAKE : 0) | (this.key('nitro') ? F_NITRO : 0) | (this.key('recover') ? F_RECOVER : 0),
    });
  }

  private keySteer() {
    const l = this.key('left'), r = this.key('right');
    return l && r ? this.lastTurn : l ? 1 : r ? -1 : 0;
  }

  /** Vibrates the gamepad in use. `strong` is the low-frequency motor, `weak` the high one, both 0..1.
   *  A new effect replaces a weaker one still running, so constant sources (kerbs, slides) can call it every frame. */
  rumble(strong: number, weak: number, ms: number) {
    const k = this.settings.rumble ?? 0; if (!this.pad || k <= 0) return;
    const now = performance.now(); if (now < this.rumbleUntil && strong + weak < 0.5) return;
    const act = (this.gamepad() as (Gamepad & { vibrationActuator?: { playEffect?: (t: string, p: object) => Promise<unknown> } }) | null)?.vibrationActuator;
    if (!act?.playEffect) return;
    this.rumbleUntil = now + ms * 0.8;
    void act.playEffect('dual-rumble', { duration: ms, strongMagnitude: clamp01(strong * k), weakMagnitude: clamp01(weak * k) }).catch(() => undefined);
  }
}
