import { CARS, PAINTS, STOCK, type Upgrades } from '../../shared/cars';
import type { AssistLevel } from './assist';
import type { QualityName } from '../render/quality';

export type Action = 'throttle' | 'brake' | 'left' | 'right' | 'handbrake' | 'nitro' | 'shiftUp' | 'shiftDown' | 'recover' | 'camera' | 'lookBack';
export const DEFAULT_KEYS: Record<Action, string[]> = {
  throttle: ['KeyW', 'ArrowUp'], brake: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'],
  handbrake: ['Space'], nitro: ['ShiftLeft', 'ShiftRight'], shiftUp: ['KeyE'], shiftDown: ['KeyQ'], recover: ['KeyR'], camera: ['KeyC'], lookBack: ['KeyB'],
};
export interface Settings {
  name: string; car: string; paint: string;
  quality: QualityName | 'auto';
  units: 'kmh' | 'mph'; assist: AssistLevel;
  master: number; engine: number; effects: number;
  shake: number; speedBlur: boolean;
  deadZone: number; padSensitivity: number; keySensitivity: number;
  /** Stick response: 1 is linear, higher is finer near the centre. */
  padCurve: number;
  /** Gamepad vibration strength, 0 off. */
  rumble: number;
  gearbox: 'auto' | 'manual';
  /** Frame rate limit; 0 follows the display. Capping saves power and heat and keeps pacing even. */
  fpsCap: number;
  keys: Record<Action, string[]>;
  best: Record<string, number>;
  /** Shortcuts this player has driven, by track: they appear on the map from then on. */
  found: Record<string, number[]>;
  races: number; wins: number; onboarded: boolean; stars: Record<string, number>;
  credits: number; upgrades: Upgrades;
  /** Tier that Auto settled on for this graphics hardware. */
  tier?: { gpu: string; name: QualityName };
  version: number;
}
const KEY = 'apex-horizon:settings';
const defaults = (): Settings => ({
  name: `Driver ${Math.floor(100 + Math.random() * 900)}`, car: CARS[0].id, paint: PAINTS[0].id,
  quality: 'auto', units: 'kmh', assist: 'off', master: 0.8, engine: 0.8, effects: 0.9, shake: 0.7, speedBlur: true,
  deadZone: 0.12, padSensitivity: 1, keySensitivity: 1, padCurve: 1.45, rumble: 0.8, gearbox: 'auto', fpsCap: 60, keys: structuredClone(DEFAULT_KEYS), best: {}, found: {}, races: 0, wins: 0, onboarded: false, stars: {}, credits: 500, upgrades: { ...STOCK }, version: 4,
});
export function loadSettings(): Settings {
  const d = defaults();
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if ((s.version ?? 1) < 2) { s.version = 2; s.assist = 'full'; } // Easy became the default
    if (s.version < 3) { s.version = 3; s.car = CARS[0].id; } // show the new cars first
    if (s.version < 4) { s.version = 4; s.assist = 'off'; } // Pro became the default
    if (s.car && !CARS.some((c) => c.id === s.car)) s.car = CARS[0].id; // the saved car was removed
    return { ...d, ...s, upgrades: { ...d.upgrades, ...s.upgrades }, keys: { ...d.keys, ...s.keys } };
  } catch { return d; }
}
export function saveSettings(s: Settings) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ } }
