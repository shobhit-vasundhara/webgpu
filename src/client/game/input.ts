import { clamp, clamp01 } from '../../shared/math';
import { F_HANDBRAKE, F_NITRO, F_RECOVER, quantize, type DriverInput } from '../../shared/input';
import type { Action, Settings } from './settings';

type PadButton = 'confirm' | 'back' | 'pause' | 'up' | 'down' | 'left' | 'right';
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

  constructor(private settings: Settings) {
    addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement;
      if (t.tagName === 'INPUT' || t.tagName === 'SELECT') return;
      if (this.enabled && this.isBound(e.code)) e.preventDefault();
      if (!e.repeat) {
        if (e.code === 'Escape') this.onAction?.('pause');
        if (this.settings.keys.camera.includes(e.code)) this.onAction?.('camera');
      }
      this.down.add(e.code); this.pad = false;
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => this.down.clear());
    addEventListener('gamepadconnected', (e) => { this.padName = e.gamepad.id; this.onPadChange?.(e.gamepad.id); });
    addEventListener('gamepaddisconnected', () => { this.padName = null; this.pad = false; this.onPadChange?.(null); });
  }
  private isBound(code: string) { return Object.values(this.settings.keys).some((k) => k.includes(code)); }
  private key(a: Action) { return this.settings.keys[a].some((k) => this.down.has(k)); }
  private gamepad() { return navigator.getGamepads?.().find((g) => g?.connected && g.mapping === 'standard') ?? navigator.getGamepads?.().find((g) => g?.connected) ?? null; }

  /** Edge-triggered buttons for menus, once per frame. */
  poll() {
    const g = this.gamepad(); if (!g) return;
    const now = g.buttons.map((b) => b.pressed), hit = (i: number) => now[i] && !this.prev[i];
    const map: [number, PadButton][] = [[0, 'confirm'], [1, 'back'], [9, 'pause'], [12, 'up'], [13, 'down'], [14, 'left'], [15, 'right']];
    for (const [i, b] of map) if (hit(i)) this.onPad?.(b);
    if (hit(9)) this.onAction?.('pause');
    if (hit(3)) this.onAction?.('camera');
    this.prev = now;
  }

  sample(): DriverInput {
    if (!this.enabled) return { throttle: 0, brake: 0, steer: 0, flags: 0 };
    const s = this.settings, g = this.gamepad();
    if (g) {
      const raw = g.axes[0] ?? 0, mag = clamp01((Math.abs(raw) - s.deadZone) / (1 - s.deadZone));
      const thr = g.buttons[7]?.value ?? 0, brk = g.buttons[6]?.value ?? 0;
      if (mag > 0.05 || thr > 0.05 || brk > 0.05) this.pad = true;
      if (this.pad) {
        this.lookBack = !!g.buttons[11]?.pressed;
        const b = (i: number) => !!g.buttons[i]?.pressed;
        return quantize({
          throttle: thr, brake: brk, steer: clamp(-Math.sign(raw) * Math.pow(mag, 1.45) * s.padSensitivity, -1, 1),
          flags: (b(0) || b(5) ? F_HANDBRAKE : 0) | (b(1) || b(4) ? F_NITRO : 0) | (b(8) ? F_RECOVER : 0),
        });
      }
    }
    if (this.touch) {
      const b = (k: string) => this.touch!.has(k);
      return quantize({ throttle: b('brake') ? 0 : 1, brake: b('brake') ? 1 : 0, steer: (b('left') ? 0.85 : 0) - (b('right') ? 0.85 : 0), flags: (b('drift') ? F_HANDBRAKE : 0) | (b('nitro') ? F_NITRO : 0) });
    }
    this.lookBack = this.key('lookBack');
    return quantize({
      throttle: this.key('throttle') ? 1 : 0, brake: this.key('brake') ? 1 : 0,
      steer: ((this.key('left') ? 1 : 0) - (this.key('right') ? 1 : 0)) * clamp(s.keySensitivity, 0.5, 1),
      flags: (this.key('handbrake') ? F_HANDBRAKE : 0) | (this.key('nitro') ? F_NITRO : 0) | (this.key('recover') ? F_RECOVER : 0),
    });
  }
}
