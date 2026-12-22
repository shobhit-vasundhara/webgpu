import { CARS, MAX_UPGRADE, type UpgradeKind } from '../../shared/cars';
import type { Settings } from './settings';

/** TEMPORARY, for play testing: every car and event open, upgrades free. Set to false to bring back normal progress. */
export const TEST_MODE = true;

export type Mode = 'race' | 'time' | 'drift';
/** Goals run from one star to three: finishing place, lap time in seconds, or drift points. */
export interface CareerEvent { id: string; name: string; track: string; mode: Mode; laps: number; rivals: number; difficulty: number; goals: [number, number, number] }
export const EVENTS: CareerEvent[] = [
  { id: 'first', name: 'First Light', track: 'coastal', mode: 'race', laps: 1, rivals: 3, difficulty: 0.1, goals: [3, 2, 1] },
  { id: 'slide', name: 'Sunset Slide', track: 'coastal', mode: 'drift', laps: 1, rivals: 0, difficulty: 0, goals: [500, 1200, 2200] },
  { id: 'neon', name: 'Neon Debut', track: 'city', mode: 'race', laps: 1, rivals: 5, difficulty: 0.35, goals: [3, 2, 1] },
  { id: 'curfew', name: 'Beat the Curfew', track: 'city', mode: 'time', laps: 1, rivals: 0, difficulty: 0, goals: [105, 95, 87] },
  { id: 'summit', name: 'Summit Run', track: 'mountain', mode: 'race', laps: 1, rivals: 5, difficulty: 0.6, goals: [3, 2, 1] },
  { id: 'switchback', name: 'Switchback Style', track: 'mountain', mode: 'drift', laps: 1, rivals: 0, difficulty: 0, goals: [900, 2000, 3500] },
  { id: 'tide', name: 'Race the Tide', track: 'coastal', mode: 'time', laps: 1, rivals: 0, difficulty: 0, goals: [95, 87, 81] },
  { id: 'quays', name: 'Quayside Dash', track: 'harbor', mode: 'race', laps: 2, rivals: 5, difficulty: 0.7, goals: [3, 2, 1] },
  { id: 'ridge', name: 'Ridge Line', track: 'drift', mode: 'drift', laps: 1, rivals: 0, difficulty: 0, goals: [700, 1600, 2800] },
  { id: 'hotlap', name: 'Rossa Hot Lap', track: 'valley', mode: 'time', laps: 1, rivals: 0, difficulty: 0, goals: [97, 88, 80] },
  { id: 'grid', name: 'Full Grid', track: 'city', mode: 'race', laps: 2, rivals: 7, difficulty: 0.85, goals: [3, 2, 1] },
  { id: 'crown', name: 'Falken Crown', track: 'mountain', mode: 'race', laps: 2, rivals: 7, difficulty: 1.05, goals: [3, 2, 1] },
  { id: 'gp', name: 'Rossa Grand Prix', track: 'valley', mode: 'race', laps: 3, rivals: 7, difficulty: 1.1, goals: [3, 2, 1] },
];
/** Stars needed before a car can be driven in solo events. Friends' rooms always offer every car. */
export const CAR_STARS: Record<string, number> = { m4: 0, rx7: 2, e36: 4, rs5: 5, gt3rs: 7, supersport: 8, m3gtr: 9, roadster: 11, svj: 13, sian: 15, agera: 17, mcl35: 19,
  z350: 3, nsx: 4, stratos: 5, r34: 6, clk: 6, rwb: 8, r34eddie: 10, countach: 10, viper: 12, batmobile: 14, noire: 18, p1gtr: 18, rx7han: 9, ambassador: 2, nano: 1, swift: 2, scorpio: 3, fortuner: 4, omni: 5, zen: 5 };
const PRICES = [400, 800, 1400, 2200, 3200];
/** Cost of the next level, or 0 when fully upgraded. */
export const price = (s: Settings, k: UpgradeKind) => (s.upgrades[k] >= MAX_UPGRADE ? 0 : PRICES[s.upgrades[k]]);
/** Buying several levels at once costs each rung in between; selling one back refunds half what it cost. */
export const levelCost = (from: number, to: number) => { let c = 0; for (let i = from; i < to; i++) c += PRICES[i]; return c; };
export function buy(s: Settings, k: UpgradeKind) { return setLevel(s, k, s.upgrades[k] + 1); }
export function setLevel(s: Settings, k: UpgradeKind, level: number) {
  level = Math.max(0, Math.min(MAX_UPGRADE, Math.floor(level) || 0));
  const cur = s.upgrades[k]; if (level === cur) return true;
  if (level > cur) { const cost = levelCost(cur, level); if (!TEST_MODE) { if (s.credits < cost) return false; s.credits -= cost; } }
  else if (!TEST_MODE) s.credits += Math.round(levelCost(level, cur) * 0.5);
  s.upgrades[k] = level; return true;
}
export const prize = (place: number, newStars: number, style: number) => 200 + ([300, 200, 100][place - 1] ?? 0) + newStars * 250 + Math.min(300, Math.round(style / 200) * 10);
export const totalStars = (s: Settings) => Object.values(s.stars).reduce((a, b) => a + b, 0);
export const unlocked = (s: Settings, car: string) => TEST_MODE || totalStars(s) >= (CAR_STARS[car] ?? CARS.find((c) => c.id === car)?.stars ?? 0);
export const eventOpen = (s: Settings, i: number) => TEST_MODE || i === 0 || (s.stars[EVENTS[i - 1].id] ?? 0) > 0;
export const nextEvent = (s: Settings) => EVENTS.find((e, i) => eventOpen(s, i) && !s.stars[e.id]) ?? EVENTS.find((e) => (s.stars[e.id] ?? 0) < 3) ?? EVENTS[0];
export const starsFor = (e: CareerEvent, v: number) => e.goals.filter((g) => (e.mode === 'drift' ? v >= g : v > 0 && v <= g)).length;
export const brief = (e: CareerEvent) => e.mode === 'race' ? `Finish in the top 3 of ${e.rivals + 1}. Win for three stars.` : e.mode === 'time' ? `Finish the lap under ${e.goals[0]} seconds.` : `Score ${e.goals[0]} drift points in one lap.`;
export const goalText = (e: CareerEvent, i: number) => e.mode === 'race' ? ['3rd', '2nd', '1st'][i] : e.mode === 'time' ? `${e.goals[i]} s` : e.goals[i].toLocaleString('en');
