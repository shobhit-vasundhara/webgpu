import { CARS, PAINTS, STOCK, type Upgrades } from '../../shared/cars';
import type { AssistLevel } from './assist';
import type { QualityName } from '../render/quality';

export type Action = 'throttle' | 'brake' | 'left' | 'right' | 'handbrake' | 'nitro' | 'recover' | 'camera' | 'lookBack';
export const DEFAULT_KEYS: Record<Action, string[]> = {
  throttle: ['KeyW', 'ArrowUp'], brake: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'],
  handbrake: ['Space'], nitro: ['ShiftLeft', 'ShiftRight'], recover: ['KeyR'], camera: ['KeyC'], lookBack: ['KeyB'],
};
export interface Settings {
  name: string; car: string; paint: string;
  quality: QualityName | 'auto';
  units: 'kmh' | 'mph'; assist: AssistLevel;
  master: number; engine: number; effects: number;
  shake: number; speedBlur: boolean;
  deadZone: number; padSensitivity: number; keySensitivity: number;
  keys: Record<Action, string[]>;
  best: Record<string, number>; races: number; wins: number; onboarded: boolean; stars: Record<string, number>;
  credits: number; upgrades: Upgrades;
  /** Tier that Auto settled on for this graphics hardware. */
  tier?: { gpu: string; name: QualityName };
  version: number;
}
const KEY = 'apex-horizon:settings';
const defaults = (): Settings => ({
  name: `Driver ${Math.floor(100 + Math.random() * 900)}`, car: CARS[0].id, paint: PAINTS[0].id,
  quality: 'auto', units: 'kmh', assist: 'off', master: 0.8, engine: 0.8, effects: 0.9, shake: 0.7, speedBlur: true,
  deadZone: 0.12, padSensitivity: 1, keySensitivity: 1, keys: structuredClone(DEFAULT_KEYS), best: {}, races: 0, wins: 0, onboarded: false, stars: {}, credits: 500, upgrades: { ...STOCK }, version: 4,
});
export function loadSettings(): Settings {
  const d = defaults();
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if ((s.version ?? 1) < 2) { s.version = 2; s.assist = 'full'; } // Easy became the default
    if (s.version < 3) { s.version = 3; s.car = CARS[0].id; } // show the new cars first
    if (s.version < 4) { s.version = 4; s.assist = 'off'; } // Pro became the default
    return { ...d, ...s, upgrades: { ...d.upgrades, ...s.upgrades }, keys: { ...d.keys, ...s.keys } };
  } catch { return d; }
}
export function saveSettings(s: Settings) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ } }
