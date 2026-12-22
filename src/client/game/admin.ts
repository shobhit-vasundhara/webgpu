import { getCar, type CarSpec } from '../../shared/cars';
import { cleanTuning, type Knob, type Tuning, type Values } from './tuning';

const KEY = 'apex-horizon:admin', CALM = 'apex-horizon:admin-stock';

/** One player's own changes to the game's default handling. Kept in their browser. In solo races and in rooms they
 *  change only this player's vehicle; other players keep the defaults or their own changes. */
export class Admin {
  private own: Tuning = { cars: {}, camera: {} };
  /** Vehicles with a hidden boost (a `listed` spec) that this player drives at their listed, normal power instead. */
  private calm: Record<string, boolean> = {};
  onChange?: () => void;

  constructor() {
    try { this.own = cleanTuning(JSON.parse(localStorage.getItem(KEY) ?? '{}')); } catch { /* unreadable: start from the defaults */ }
    try { this.calm = JSON.parse(localStorage.getItem(CALM) ?? '{}') ?? {}; } catch { /* unreadable: every boost stays on */ }
  }

  /** Whether a vehicle with a hidden boost has it. On unless this player turned it off. */
  boosted(id: string) { return !!getCar(id).listed && !this.calm[id]; }
  setBoosted(id: string, on: boolean) {
    if (on) delete this.calm[id]; else this.calm[id] = true;
    try { localStorage.setItem(CALM, JSON.stringify(this.calm)); } catch { /* private mode */ }
    this.onChange?.();
  }
  /** The listed figures, when the boost is off: they replace the hidden ones under this player's own changes. */
  private base(id: string): Values { const l = getCar(id).listed; return l && this.calm[id] ? { ...l } as Values : {}; }

  spec(id: string): CarSpec { return { ...getCar(id), ...this.base(id), ...this.own.cars[id] }; }
  get camera() { return this.own.camera; }
  /** Only this vehicle's changes, as sent to a room. */
  overrides(id: string) { return { ...this.base(id), ...this.own.cars[id] }; }

  /** `id` is a vehicle, or null for the camera. */
  standard(id: string | null, k: Knob): number { return (id ? { ...(getCar(id) as unknown as Values), ...this.base(id) }[k.key] : undefined) ?? k.base ?? 0; }
  value(id: string | null, k: Knob): number { return (id ? this.own.cars[id] : this.own.camera)?.[k.key] ?? this.standard(id, k); }
  changed(id: string | null, k: Knob) { return (id ? this.own.cars[id] : this.own.camera)?.[k.key] !== undefined; }
  set(id: string | null, k: Knob, v: number) { (id ? (this.own.cars[id] ??= {}) : this.own.camera)[k.key] = v; this.store(); }
  reset(id: string | null, k?: Knob) {
    if (k) delete (id ? this.own.cars[id] : this.own.camera)?.[k.key]; else if (id) delete this.own.cars[id]; else this.own.camera = {};
    this.store();
  }
  private store() { try { localStorage.setItem(KEY, JSON.stringify(this.own)); } catch { /* private mode */ } this.onChange?.(); }
}
