import { schema, t, type SchemaType } from '@colyseus/schema';
import { INPUT_BYTES, readInput, writeInput, type DriverInput } from './input';
import { STATE_FLOATS } from './sim';

// --- Lobby and race state, synchronised by Colyseus ------------------------
export const PlayerState = schema({
  slot: t.uint8(), name: t.string(), car: t.string(), paint: t.string(),
  ready: t.boolean(), connected: t.boolean(), loaded: t.boolean(),
  place: t.uint8(), time: t.float32(), ping: t.uint16(),
  /** Drift score this round, judged on the server. */
  style: t.uint32(),
  /** Series table: running total, round wins, and what the last round added. */
  points: t.uint16(), wins: t.uint8(), gained: t.uint8(),
  /** Starting position this race, 0 = pole. Set by the server so the host does not always start in front. */
  grid: t.uint8(),
  /** This player's own handling changes from their admin panel (JSON, checked by the server). Only their car uses them. */
  tune: t.string(),
  /** Party modes (party.ts): side, bumps left, tick this player went out, robbers busted. In the lobby `team` is the side asked for. */
  team: t.uint8(), lives: t.uint8(), out: t.uint32(), tags: t.uint8(), score: t.uint16(),
}, 'PlayerState');
export type PlayerState = SchemaType<typeof PlayerState>;
export type Phase = 'lobby' | 'loading' | 'race' | 'results';
export const RoomState = schema({
  phase: t.string(), track: t.string(), host: t.string(), laps: t.uint8(), startTick: t.uint32(), race: t.uint16(),
  /** One of MODES in series.ts. */
  mode: t.string(),
  /** Rounds in the series, and how many are done. A finished series restarts with the next race. */
  rounds: t.uint8(), round: t.uint8(),
  /** House rules, see Rules in sim.ts. */
  items: t.boolean(), contact: t.boolean(),
  /** The server deals the cars (friend-cars.ts) and nobody can pick one. Set by the owner, never changed during a race. */
  random: t.boolean(),
  /** Party modes: the host's length in seconds, the bomb's carrier (255 for none), when the clock ends, when it was decided and for which side. */
  span: t.uint16(), holder: t.uint8(), due: t.uint32(), over: t.uint32(), won: t.uint8(),
  /** What players who are out have put on the road (traps.ts), and after a secret mission who had which (missions.ts, JSON). */
  traps: t.string(), reveal: t.string(),
  players: t.map(PlayerState),
}, 'RoomState');
export type RoomState = SchemaType<typeof RoomState>;

export interface JoinOptions { name?: string; car?: string; paint?: string; track?: string; tune?: unknown }

// --- Binary race traffic ---------------------------------------------------
export const MSG_INPUT = 'i', MSG_SNAPSHOT = 's', MSG_PAINT = 'p';

/** Inputs for consecutive ticks starting at `first`. */
export function encodeInputs(first: number, list: DriverInput[]): Uint8Array {
  const b = new Uint8Array(5 + list.length * INPUT_BYTES), v = new DataView(b.buffer);
  v.setUint32(0, first); v.setUint8(4, list.length);
  list.forEach((i, k) => writeInput(v, 5 + k * INPUT_BYTES, i));
  return b;
}
export function decodeInputs(b: Uint8Array): { first: number; list: DriverInput[] } | null {
  if (!(b instanceof Uint8Array) || b.byteLength < 5) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), n = v.getUint8(4);
  if (n === 0 || n > 16 || b.byteLength !== 5 + n * INPUT_BYTES) return null;
  return { first: v.getUint32(0), list: Array.from({ length: n }, (_, k) => readInput(v, 5 + k * INPUT_BYTES)) };
}

export interface CarSnapshot {
  id: number;
  /** How many ticks early this car's inputs arrive at the server. Drives the client clock. */
  margin: number;
  input: DriverInput; state: Float32Array;
}
export interface Snapshot { tick: number; cars: CarSnapshot[] }
const CAR_BYTES = 2 + INPUT_BYTES + STATE_FLOATS * 4;
export function encodeSnapshot(s: Snapshot): Uint8Array {
  const b = new Uint8Array(5 + s.cars.length * CAR_BYTES), v = new DataView(b.buffer);
  v.setUint32(0, s.tick); v.setUint8(4, s.cars.length);
  let o = 5;
  for (const c of s.cars) {
    v.setUint8(o, c.id); v.setInt8(o + 1, Math.max(-128, Math.min(127, c.margin))); writeInput(v, o + 2, c.input); o += 2 + INPUT_BYTES;
    for (let i = 0; i < STATE_FLOATS; i++, o += 4) v.setFloat32(o, c.state[i]);
  }
  return b;
}
export function decodeSnapshot(b: Uint8Array): Snapshot {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), cars: CarSnapshot[] = [];
  let o = 5;
  for (let k = 0; k < v.getUint8(4); k++) {
    const id = v.getUint8(o), margin = v.getInt8(o + 1), input = readInput(v, o + 2), state = new Float32Array(STATE_FLOATS);
    o += 2 + INPUT_BYTES;
    for (let i = 0; i < STATE_FLOATS; i++, o += 4) state[i] = v.getFloat32(o);
    cars.push({ id, margin, input, state });
  }
  return { tick: v.getUint32(0), cars };
}
