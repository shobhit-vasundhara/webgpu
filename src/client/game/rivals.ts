import type { Settings } from './settings';

/** One opponent in the rival book: how every meeting went. Kept on this computer, like best laps. */
export interface Rival { name: string; bot?: boolean; w: number; l: number; /** Wins in a row, or losses when below zero. */ run: number; /** The last ten meetings, W or L, newest last. */ log: string; at: number }
export interface Meeting { name: string; bot?: boolean; /** The player came out ahead. */ won: boolean }
export interface Change { now: Rival; /** The run before this meeting. */ was: number; won: boolean }

const KEEP = 80, key = (name: string, bot?: boolean) => (bot ? '~' : '') + name.toLowerCase();
export const rivalOf = (s: Settings, name: string, bot?: boolean): Rival | undefined => { const b = s.rivals ?? {}, k = key(name, bot); return Object.hasOwn(b, k) ? b[k] : undefined; };
/** People first, then the most races together. */
export const rivalList = (s: Settings) => Object.values(s.rivals ?? {}).sort((a, b) => +!!a.bot - +!!b.bot || b.w + b.l - a.w - a.l || b.at - a.at);

export function meet(s: Settings, list: Meeting[], now = Date.now()): Change[] {
  const book = (s.rivals ??= {}), out: Change[] = [];
  for (const m of list) {
    if (!m.name || m.name.toLowerCase() === s.name.toLowerCase()) continue; const k = key(m.name, m.bot), r = (Object.hasOwn(book, k) ? book[k] : undefined) ?? { name: m.name, bot: m.bot, w: 0, l: 0, run: 0, log: '', at: 0 }, was = r.run;
    book[k] = r; r.name = m.name; r.at = now; if (m.won) r.w++; else r.l++; r.run = m.won ? Math.max(0, was) + 1 : Math.min(0, was) - 1; r.log = (r.log + (m.won ? 'W' : 'L')).slice(-10); out.push({ now: r, was, won: m.won });
  }
  const names = Object.keys(book); if (names.length > KEEP) for (const k of names.sort((a, b) => book[a].at - book[b].at).slice(0, names.length - KEEP)) delete book[k];
  return out;
}
const times = (n: number) => (n === 2 ? 'twice' : `${n} times`);
/** What stands between the two, or nothing while there is no story yet. */
export function story(r: Rival | undefined): string {
  if (!r) return '';
  if (r.run <= -2) return `${r.name} has beaten you ${times(-r.run)} in a row.`;
  if (r.run >= 2) return `You have beaten ${r.name} ${times(r.run)} in a row.`;
  return r.w + r.l >= 4 && r.w === r.l ? `You and ${r.name} are level at ${r.w} each.` : '';
}
/** The rival worth a word before the start: the longest run either way, losses first. */
export function nemesis(s: Settings, names: { name: string; bot?: boolean }[]): Rival | undefined {
  const known = names.map((n) => rivalOf(s, n.name, n.bot)).filter((r): r is Rival => !!r && !!story(r)); return known.sort((a, b) => +!!a.bot - +!!b.bot || (Math.abs(b.run) + (b.run < 0 ? 0.5 : 0)) - (Math.abs(a.run) + (a.run < 0 ? 0.5 : 0)))[0];
}
/** The line for a run that has just ended or grown. */
export function verdict(c: Change): string {
  if (c.won && c.was <= -2) return `Beaten at last, after ${-c.was} losses in a row`;
  if (!c.won && c.was >= 2) return `Ended your run of ${c.was}`;
  if (c.won) return c.now.run > 1 ? `${c.now.run} wins in a row` : c.now.w === 1 && !c.now.l ? 'First meeting, first win' : 'You win this one';
  return c.now.run < -1 ? `${-c.now.run} losses in a row` : c.now.l === 1 && !c.now.w ? 'First meeting. Not yours' : 'They win this one';
}
/** The most telling changes of a race, for the results. */
export const telling = (list: Change[], n = 3) => [...list].sort((a, b) => +!!a.now.bot - +!!b.now.bot || weight(b) - weight(a)).slice(0, n);
const weight = (c: Change) => (c.won && c.was <= -2 ? 20 - c.was : !c.won && c.was >= 2 ? 15 + c.was : Math.abs(c.now.run));
