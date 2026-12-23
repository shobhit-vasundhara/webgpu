import { CARS, PAINTS } from './cars';
import { TICK_RATE } from './constants';
import { TRACKS } from './tracks';

/** A recorded lap, from the line to the line, that somebody else can race against. */
export interface GhostLap {
  id?: string; name: string; car: string; paint: string; track: string;
  /** Lap time in seconds. */
  time: number;
  /** One pose every GHOST_EVERY ticks: three floats and four 16-bit numbers each, as base64. */
  data: string;
  /** The ghost this lap was driven against, when it beat one. */
  beat?: string;
}
export const GHOST_EVERY = 4, GHOST_STEP = GHOST_EVERY / TICK_RATE, POSE_BYTES = 20;
export const GHOST_ID = /^[a-z0-9]{8}$/;
const MAX_TIME = 360;

/** Number of poses a lap of this length must have. */
const poses = (time: number) => Math.floor(time / GHOST_STEP) + 1;
/** Bytes a base64 text stands for. */
const bytesIn = (b64: string) => Math.floor(b64.length * 3 / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);

/** A ghost as sent by a browser, or undefined when anything about it is off. Nothing in it is ever run or shown as markup. */
export function cleanGhost(v: unknown): Omit<GhostLap, 'id'> | undefined {
  const g = v as GhostLap | null; if (!g || typeof g !== 'object') return undefined;
  const { car, paint, track, time, data, beat } = g, name = typeof g.name === 'string' ? g.name.replace(/[^\p{L}\p{N} ._'-]/gu, '').trim().slice(0, 16) : '';
  if (!name || !CARS.some((c) => c.id === car) || !PAINTS.some((p) => p.id === paint) || typeof track !== 'string' || !Object.hasOwn(TRACKS, track)) return undefined;
  if (typeof time !== 'number' || !(time > 8 && time < MAX_TIME) || typeof data !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return undefined;
  const n = bytesIn(data) / POSE_BYTES; if (!Number.isInteger(n) || Math.abs(n - poses(time)) > 3) return undefined;
  return { name, car, paint, track, time: Math.round(time * 1000) / 1000, data, beat: typeof beat === 'string' && GHOST_ID.test(beat) ? beat : undefined };
}
/** Sent to the owner of a ghost that was beaten, when they next have the game open. */
export interface Beaten { by: string; track: string; time: number; was: number; ghost: string }

/** The ghost a chat line links to: its number, and the line without the link. */
export function ghostOf(text: string): { id: string; link: string } | undefined {
  const m = /https?:\/\/[^\s]*[?&]ghost=([a-z0-9]{8})(?![a-z0-9])[^\s]*/.exec(text); return m ? { id: m[1], link: m[0] } : undefined;
}
