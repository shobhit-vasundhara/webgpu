import type { RaceSim, SimCar } from './sim';
import type { Track } from './track';

/** Drift painting: the road cut into cells, each owned by the last car that painted it. */
export const LANES = 8;
const CELL = 5; // metres along the road
/** Half the width of the stripe, metres: driving leaves a line, a drift floods most of the road. */
export const BRUSH = 0.95, WIDE = 3.7;
/** One colour per car, by its number in the room, all told apart at a glance and on dark or light asphalt. */
export const PAINT_COLORS = ['#ff7a2f', '#3fa2ff', '#35e07f', '#ff4fa3', '#ffd42e', '#a56bff', '#2ee6e0', '#ff3a3a'];
export const paintColor = (id: number) => PAINT_COLORS[id % PAINT_COLORS.length];

/** Pieces the road of a track this long is cut into. */
export const paintSize = (length: number) => Math.round(length / CELL) * LANES;
export class PaintMap {
  readonly rows: number; readonly cells: Uint8Array;
  /** Cells painted since the last `take`, for the network and the picture. */
  private fresh = new Set<number>();
  /** Cells per owner; index 0 is bare road. */
  readonly counts = new Uint16Array(17);
  constructor(readonly track: Track) { this.rows = Math.round(track.length / CELL); this.cells = new Uint8Array(this.rows * LANES); this.counts[0] = this.cells.length; }
  get size() { return this.cells.length; }
  row(s: number) { return Math.floor((((s / this.track.length) % 1) + 1) % 1 * this.rows) % this.rows; }
  /** Middle of a lane, metres to the left of the centre line. */
  lane(k: number) { const w = this.track.def.halfWidth * 2 / LANES; return -this.track.def.halfWidth + w * (k + 0.5); }
  set(cell: number, owner: number) {
    const was = this.cells[cell]; if (was === owner || cell >= this.cells.length) return;
    this.counts[was]--; this.counts[owner]++; this.cells[cell] = owner; this.fresh.add(cell);
  }
  /** Lays the car's colour under it. */
  roll(c: SimCar) {
    const { tel, state } = c; if (tel.road >= 0 || state.air > 0.05 || Math.abs(tel.speed) < 2) return;
    const half = state.drift && Math.abs(tel.speed) > 9 ? WIDE : BRUSH, r = this.row(c.progress.s);
    for (let k = 0; k < LANES; k++) if (Math.abs(this.lane(k) - tel.lateral) < half) this.set(r * LANES + k, c.id + 1);
  }
  share(id: number) { return this.counts[id + 1] / this.cells.length; }
  /** Changed cells as bytes: number and owner of each. */
  take(all = false): Uint8Array | undefined {
    const list = all ? [...this.cells.keys()].filter((i) => this.cells[i]) : [...this.fresh]; if (!all) this.fresh.clear(); if (!list.length) return undefined;
    const b = new Uint8Array(list.length * 3), v = new DataView(b.buffer); list.forEach((cell, i) => { v.setUint16(i * 3, cell); v.setUint8(i * 3 + 2, this.cells[cell]); }); return b;
  }
  apply(b: Uint8Array) { const v = new DataView(b.buffer, b.byteOffset, b.byteLength); for (let i = 0; i + 2 < b.byteLength; i += 3) this.set(v.getUint16(i), v.getUint8(i + 2)); }
}

/** Lane, as metres to the left of the centre, with the most road left to take for a car over the next stretch. */
export function bestLane(map: PaintMap, sim: RaceSim, c: SimCar): number {
  const from = c.progress.s + 25; let best = 0, most = -1;
  for (let k = 0; k < LANES; k++) {
    let n = 0; for (let d = 0; d < 110; d += CELL) { const o = map.cells[map.row(from + d) * LANES + k]; if (o !== c.id + 1) n += o ? 1.25 : 1; }
    n -= Math.abs(map.lane(k) - c.tel.lateral) * 0.35; for (const o of sim.cars) if (o !== c && o.active) { let d = o.progress.s - c.progress.s; if (d < 0) d += map.track.length; if (d < 60 && Math.abs(o.tel.lateral - map.lane(k)) < 1.6) n -= 6; }
    if (n > most) { most = n; best = map.lane(k); }
  }
  return best;
}
