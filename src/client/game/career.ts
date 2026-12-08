import type { Settings } from './settings';

export type Mode = 'race' | 'time' | 'drift';
/** Goals run from one star to three: finishing place, lap time in seconds, or drift points. */
export interface CareerEvent { id: string; name: string; track: string; mode: Mode; laps: number; rivals: number; difficulty: number; goals: [number, number, number] }
export const EVENTS: CareerEvent[] = [
  { id: 'first', name: 'First Light', track: 'coastal', mode: 'race', laps: 1, rivals: 3, difficulty: 0.1, goals: [3, 2, 1] },
  { id: 'slide', name: 'Sunset Slide', track: 'coastal', mode: 'drift', laps: 1, rivals: 0, difficulty: 0, goals: [500, 1200, 2200] },
  { id: 'neon', name: 'Neon Debut', track: 'city', mode: 'race', laps: 1, rivals: 5, difficulty: 0.35, goals: [3, 2, 1] },
  { id: 'curfew', name: 'Beat the Curfew', track: 'city', mode: 'time', laps: 1, rivals: 0, difficulty: 0, goals: [100, 90, 83] },
  { id: 'summit', name: 'Summit Run', track: 'mountain', mode: 'race', laps: 1, rivals: 5, difficulty: 0.6, goals: [3, 2, 1] },
  { id: 'switchback', name: 'Switchback Style', track: 'mountain', mode: 'drift', laps: 1, rivals: 0, difficulty: 0, goals: [900, 2000, 3500] },
  { id: 'tide', name: 'Race the Tide', track: 'coastal', mode: 'time', laps: 1, rivals: 0, difficulty: 0, goals: [90, 80, 74] },
  { id: 'grid', name: 'Full Grid', track: 'city', mode: 'race', laps: 2, rivals: 7, difficulty: 0.85, goals: [3, 2, 1] },
  { id: 'crown', name: 'Falken Crown', track: 'mountain', mode: 'race', laps: 2, rivals: 7, difficulty: 1.05, goals: [3, 2, 1] },
];
/** Stars needed before a car can be driven in solo events. Friends' rooms always offer every car. */
export const CAR_STARS: Record<string, number> = { vantara: 0, kestrel: 4, ronin: 10 };
export const totalStars = (s: Settings) => Object.values(s.stars).reduce((a, b) => a + b, 0);
export const unlocked = (s: Settings, car: string) => totalStars(s) >= (CAR_STARS[car] ?? 0);
export const eventOpen = (s: Settings, i: number) => i === 0 || (s.stars[EVENTS[i - 1].id] ?? 0) > 0;
export const nextEvent = (s: Settings) => EVENTS.find((e, i) => eventOpen(s, i) && !s.stars[e.id]) ?? EVENTS.find((e) => (s.stars[e.id] ?? 0) < 3) ?? EVENTS[0];
export const starsFor = (e: CareerEvent, v: number) => e.goals.filter((g) => (e.mode === 'drift' ? v >= g : v > 0 && v <= g)).length;
export const brief = (e: CareerEvent) => e.mode === 'race' ? `Finish in the top 3 of ${e.rivals + 1}. Win for three stars.` : e.mode === 'time' ? `Finish the lap under ${e.goals[0]} seconds.` : `Score ${e.goals[0]} drift points in one lap.`;
export const goalText = (e: CareerEvent, i: number) => e.mode === 'race' ? ['3rd', '2nd', '1st'][i] : e.mode === 'time' ? `${e.goals[i]} s` : e.goals[i].toLocaleString('en');
