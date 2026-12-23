import { CARS, PAINTS, STOCK, type Upgrades } from '../../shared/cars';
import type { Rival } from './rivals';
import { ladder, type QualityName } from '../render/quality';

export type Action = 'throttle' | 'brake' | 'left' | 'right' | 'handbrake' | 'nitro' | 'shiftUp' | 'shiftDown' | 'recover' | 'camera' | 'lookBack';
export const DEFAULT_KEYS: Record<Action, string[]> = {
  throttle: ['KeyW', 'ArrowUp'], brake: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'],
  handbrake: ['Space'], nitro: ['ShiftLeft', 'ShiftRight'], shiftUp: ['KeyE'], shiftDown: ['KeyQ'], recover: ['KeyR'], camera: ['KeyC'], lookBack: ['KeyB'],
};
export interface Settings {
  name: string; car: string; paint: string;
  /** Chat name colour, an index into CHAT_COLORS. Unset: one picked from the name. */
  chatColor?: number;
  quality: QualityName | 'auto';
  units: 'kmh' | 'mph';
  master: number; engine: number; effects: number;
  shake: number; speedBlur: boolean;
  deadZone: number; padSensitivity: number; keySensitivity: number;
  /** Stick response: 1 is linear, higher is finer near the centre. */
  padCurve: number;
  /** Gamepad vibration strength, 0 off. */
  rumble: number;
  gearbox: 'auto' | 'manual';
  /** Frame rate limit; 0 runs as fast as the display. Capping saves power and heat and keeps pacing even. */
  fpsCap: number;
  keys: Record<Action, string[]>;
  best: Record<string, number>;
  /** The commentator: a voice with captions, captions alone, or nothing; and how loud the voice is. */
  commentary: 'voice' | 'text' | 'off'; voice: number;
  /** Rival book (game/rivals.ts). */
  rivals?: Record<string, Rival>;
  /** Shortcuts this player has driven, by track: they appear on the map from then on. */
  found: Record<string, number[]>;
  races: number; wins: number; onboarded: boolean; /** Asked for a driver name once (answered or skipped). */ named?: boolean; /** Seconds with the game open and on screen. */ playTime?: number; stars: Record<string, number>;
  credits: number; upgrades: Upgrades;
  /** Tier that Auto settled on for this graphics hardware. */
  tier?: { gpu: string; name: QualityName; scale?: number; /** Steady frame rate for hardware that cannot keep a fast one. */ cap?: number };
  version: number;
}
const KEY = 'apex-horizon:settings';
/** A page with its own save sets a suffix before the game starts. It begins as a copy of the main save, then goes its own way. */
export const save = { suffix: '' };
const defaults = (): Settings => ({
  name: `Driver ${Math.floor(100 + Math.random() * 900)}`, car: CARS[0].id, paint: PAINTS[0].id,
  quality: 'auto', units: 'kmh', master: 0.8, engine: 0.8, effects: 0.9, shake: 0.7, speedBlur: true,
  deadZone: 0.12, padSensitivity: 1, keySensitivity: 1, padCurve: 1.45, rumble: 0.8, gearbox: 'auto', fpsCap: 0, keys: structuredClone(DEFAULT_KEYS), best: {}, commentary: 'voice', voice: 1, found: {}, races: 0, wins: 0, onboarded: false, stars: {}, credits: 500, upgrades: { ...STOCK }, version: 8,
});
export function loadSettings(): Settings {
  const d = defaults();
  try {
    const s = JSON.parse(localStorage.getItem(KEY + save.suffix) ?? localStorage.getItem(KEY) ?? '{}');
    if ((s.version ?? 1) < 3) { s.version = 3; s.car = CARS[0].id; } // show the new cars first
    if (s.version < 5) { s.version = 5; delete s.assist; } // driving help was removed: the player does all the steering and braking
    if (s.version < 6) { s.version = 6; if (s.fpsCap === 60) s.fpsCap = 0; }
    if (s.version < 7) { s.version = 7; if (s.fpsCap < 0) s.fpsCap = 0; } // Auto is gone: it dropped to 60 in the middle of a race
    if (s.version < 8) { s.version = 8; if (!s.paint || s.paint === 'carmine' || s.paint === CARS.find((c) => c.id === s.car)?.paint) s.paint = PAINTS[0].id; } // the partner skin is the new default; a colour the player picked stays
    if (s.quality !== 'auto' && !ladder.names.includes(s.quality)) { s.quality = 'auto'; delete s.tier; }
    if (s.tier && !ladder.names.includes(s.tier.name)) delete s.tier;
    if (s.car && !CARS.some((c) => c.id === s.car)) s.car = CARS[0].id; // the saved car was removed
    return { ...d, ...s, upgrades: { ...d.upgrades, ...s.upgrades }, keys: { ...d.keys, ...s.keys } };
  } catch { return d; }
}
export function saveSettings(s: Settings) { try { localStorage.setItem(KEY + save.suffix, JSON.stringify(s)); } catch { /* private mode */ } }
