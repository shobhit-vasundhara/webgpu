/** Series play between friends: several rounds in one room, points per round, one running table. */

/** Points for each place in a round, the familiar top-eight table. Eight is also MAX_PLAYERS. */
export const POINTS: readonly number[] = [10, 8, 6, 5, 4, 3, 2, 1];
/** Series lengths a host can pick. One is a plain single race. */
export const SERIES: readonly number[] = [1, 3, 5];
/** 'race' and 'drift', and the party modes of party.ts. */
export type Mode = 'race' | 'drift' | 'cops' | 'bomb' | 'knockout' | 'team' | 'paint' | 'mission';
export const MODES: readonly Mode[] = ['race', 'drift', 'team', 'knockout', 'bomb', 'cops', 'paint', 'mission'];

/** The fields of a player the series reads and writes. PlayerState satisfies it, and so does a plain object in tests. */
export interface Entry { place: number; time: number; style: number; points: number; wins: number; gained: number }

/** Drift rounds are decided on style score, not on who crossed the line first; ties keep race order. */
export function driftOrder<T extends Pick<Entry, 'place' | 'style'>>(list: T[]): T[] {
  return [...list].sort((a, b) => b.style - a.style || a.place - b.place);
}

/**
 * Hands out a round's points. `list` must already be in finishing order: race order for a race, driftOrder for a drift.
 * A race scores only for drivers who finished; a drift scores for anyone who banked a slide, since a slow drifter
 * caught out by the finish window still drove the round.
 */
export function award(list: Entry[], mode: Mode) {
  list.forEach((p, i) => {
    const scored = mode === 'drift' ? p.style > 0 : p.time > 0;
    p.gained = scored ? POINTS[i] ?? 0 : 0;
    p.points += p.gained;
    if (i === 0 && p.gained) p.wins++;
  });
}

export function resetSeries(list: Iterable<Entry>) { for (const p of list) { p.points = 0; p.wins = 0; p.gained = 0; } }

/** Running table: points, then round wins, then the latest round's result. */
export function standings<T extends Pick<Entry, 'points' | 'wins' | 'place'>>(list: T[]): T[] {
  return [...list].sort((a, b) => b.points - a.points || b.wins - a.wins || a.place - b.place);
}

/** Places gained (positive) or lost on the table this round, from the points held before it. */
export function movement<T extends Pick<Entry, 'points' | 'gained' | 'wins' | 'place'>>(list: T[], who: T): number {
  const before = [...list].sort((a, b) => (b.points - b.gained) - (a.points - a.gained)), now = standings(list);
  return before.indexOf(who) - now.indexOf(who);
}
