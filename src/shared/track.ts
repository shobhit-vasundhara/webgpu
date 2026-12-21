import { CHECKPOINTS } from './constants';
import { buildItems, RAMP, type Item } from './items';
import { clamp, lerp, lookRotation, normalize, vec, cross, type Quat, type Vec3 } from './math';

export type TrackTheme = 'coast' | 'city' | 'mountain' | 'circuit';
/** A stretch of road, in fractions of a lap, with special construction or width. */
export interface Section { from: number; to: number; kind: 'bridge' | 'tunnel' | 'inland' | 'narrow' }
/** Lighting and sky mood a track can override on top of its theme's defaults, so two tracks sharing a
 *  theme (and so its textures and building kit) can still look distinct - at no extra asset cost, since
 *  every sky id here must already ship with the client. */
export interface TrackLook {
  sky?: { id: string; azimuth: number; gain: number; ground: number; haze: number; hazeAmount: number; hazeTop?: number; max?: number };
  sun?: number; sunPower?: number; sunHeight?: number; env?: number; exposure?: number;
  fog?: number; fogNear?: number; fogDensity?: number; night?: boolean;
  /** Metres of open ground between the barrier and the first trees. Wider keeps tree shadows off the road. */
  treeGap?: number;
}
export interface TrackDef {
  id: string;
  name: string;
  subtitle: string;
  theme: TrackTheme;
  laps: number;
  halfWidth: number;
  /** Distance from asphalt edge to barrier. */
  shoulder: number;
  shoulderSurface: 'grass' | 'gravel' | 'concrete';
  wetness: number;
  /** Closed loop of x, elevation, z. */
  points: [number, number, number][];
  sections: Section[];
  look?: TrackLook;
  /** Most jump ramps the item builder may place; default 5. A circuit sets 0. */
  ramps?: number;
  /** False for a real racing circuit: no boost pads, canisters or ramps on the road. */
  items?: boolean;
  /** Use one in this many straight-line pad spots; default 3. 1 puts a pad on every straight that can take one. */
  padEvery?: number;
  /** Pit lane beside the main straight, as lap fractions, on the left (1) or right (-1). Scenery only. */
  pit?: { from: number; to: number; side: 1 | -1 };
  /** Hidden side roads that rejoin the lap further on. The AI never takes them. */
  shortcuts?: ShortcutDef[];
}
/** A side road. It leaves the lap at `from` and rejoins at `to` (fractions of a lap, from < to unless it
 *  crosses the line), passing through `via` points placed relative to the main road: lap fraction, metres
 *  to the left (negative: right) of the centre line, and height above the straight-line blend of the
 *  two junction heights. The barrier opens wherever this road meets it. */
export interface ShortcutDef {
  from: number; to: number;
  via: [f: number, lateral: number, dy?: number][];
  halfWidth: number;
  surface: 'gravel' | 'dirt' | 'paved';
}
const SHORTCUT_GRIP = { gravel: 0.8, dirt: 0.74, paved: 0.95 }, SHORTCUT_ROUGH = { gravel: 0.45, dirt: 0.7, paved: 0 };
export interface Surface {
  height: number; nx: number; ny: number; nz: number;
  lateral: number; // + is left of the centre line of the road in use
  index: number; t: number; // main-loop sample (on a shortcut: the one level with it), and fraction to the next
  grip: number; rough: number;
  /** -1 on the main road, else the shortcut's number. */
  road: number;
  /** Barrier distance from the centre line here, and the unit lateral axis it is measured along. */
  wall: number; ax: number; az: number;
  /** Metres along the lap, for progress. On a shortcut it runs evenly from one junction to the other. */
  s: number;
}
export const newSurface = (): Surface => ({ height: 0, nx: 0, ny: 1, nz: 0, lateral: 0, index: 0, t: 0, grip: 1, rough: 0, road: -1, wall: 0, ax: 1, az: 0, s: 0 });

const STEP = 3;
/** Metres past the track edge that stay paved on a circuit: the kerb and the painted strip behind it. */
export const PAVED_STRIP = 2.2;

/** Road geometry sampled at a constant spacing. The drivable corridor is a continuous analytic surface:
 *  wheels never see polygon seams, and a rollback can replay many ticks cheaply. */
export class Track {
  readonly count: number;
  readonly step: number;
  readonly length: number;
  readonly px: Float64Array; readonly py: Float64Array; readonly pz: Float64Array;
  /** Unit tangent, then horizontal left vector. */
  readonly tx: Float64Array; readonly ty: Float64Array; readonly tz: Float64Array;
  readonly lx: Float64Array; readonly lz: Float64Array;
  readonly bank: Float64Array; // height gain per metre toward the left
  readonly curvature: Float64Array; // + turns left
  /** What lies between the paved strip behind the kerb and the barrier, per side: 0 the usual shoulder, 1 mown grass,
   *  2 a gravel trap. Only grand prix circuits use 1 and 2. */
  readonly vergeL: Uint8Array; readonly vergeR: Uint8Array;
  readonly wall: Float64Array; // barrier distance from centre, both sides

  readonly items: Item[];
  private ramps: Item[] = []; private rampAt: Int8Array; // ramp number per sample, -1 for none
  readonly paths: Path[];
  /** Per sample: 1 where a shortcut passes through the left / right barrier line, so there is no barrier. */
  readonly gapL: Uint8Array; readonly gapR: Uint8Array;

  constructor(readonly def: TrackDef) {
    const dense = sampleCatmullRom(def.points, 60);
    let total = 0;
    const acc = [0];
    for (let i = 1; i <= dense.length; i++) {
      const a = dense[i - 1], b = dense[i % dense.length];
      total += Math.hypot(b[0] - a[0], b[2] - a[2]);
      acc.push(total);
    }
    const n = (this.count = Math.round(total / STEP));
    this.step = total / n;
    this.length = total;
    const arr = () => new Float64Array(n);
    this.px = arr(); this.py = arr(); this.pz = arr();
    this.tx = arr(); this.ty = arr(); this.tz = arr();
    this.lx = arr(); this.lz = arr();
    this.bank = arr(); this.curvature = arr(); this.wall = arr();
    for (let i = 0, j = 0; i < n; i++) {
      const s = i * this.step;
      while (acc[j + 1] < s) j++;
      const t = (s - acc[j]) / (acc[j + 1] - acc[j] || 1);
      const a = dense[j], b = dense[(j + 1) % dense.length];
      this.px[i] = lerp(a[0], b[0], t); this.py[i] = lerp(a[1], b[1], t); this.pz[i] = lerp(a[2], b[2], t);
    }
    smoothLoop(this.px, 4); smoothLoop(this.pz, 4); smoothLoop(this.py, 60);
    for (let i = 0; i < n; i++) {
      const a = (i + n - 1) % n, b = (i + 1) % n;
      const dx = this.px[b] - this.px[a], dy = this.py[b] - this.py[a], dz = this.pz[b] - this.pz[a];
      const l = Math.hypot(dx, dy, dz), h = Math.hypot(dx, dz);
      this.tx[i] = dx / l; this.ty[i] = dy / l; this.tz[i] = dz / l;
      this.lx[i] = dz / h; this.lz[i] = -dx / h; // up x forward
    }
    for (let i = 0; i < n; i++) {
      const a = (i + n - 2) % n, b = (i + 2) % n;
      const ha = Math.atan2(this.tx[a], this.tz[a]), hb = Math.atan2(this.tx[b], this.tz[b]);
      this.curvature[i] = Math.atan2(Math.sin(hb - ha), Math.cos(hb - ha)) / (4 * this.step);
    }
    smoothLoop(this.curvature, 12);
    this.vergeL = new Uint8Array(n); this.vergeR = new Uint8Array(n);
    if (def.theme === 'circuit') this.layVerges();
    for (let i = 0; i < n; i++) {
      // Outside of the bend is higher.
      this.bank[i] = def.theme === 'city' || def.theme === 'circuit' ? 0 : -clamp(this.curvature[i] * 9, -0.1, 0.1);
      const k = this.kindAt(i / n);
      // Tunnels keep the open road's full width: a funnel at the mouth, in the dark, caught cars on its edge.
      // Bends get extra run-off (bridges cannot: their deck is built to width), so running a little wide is not a crash.
      const bend = clamp((Math.abs(this.curvature[i]) - 0.006) / 0.01, 0, 1) * (def.theme === 'city' ? 1.2 : 2.5);
      this.wall[i] = def.halfWidth + (k === 'bridge' || k === 'narrow' ? 0.9 : def.shoulder + (k === 'tunnel' ? 0 : bend));
    }
    smoothLoop(this.bank, 60); smoothLoop(this.wall, 30);
    this.items = buildItems(this); this.ramps = this.items.filter((i) => i.kind === 'ramp'); this.rampAt = new Int8Array(n).fill(-1);
    this.ramps.forEach((r, k) => { for (let i = Math.floor(r.s / this.step); i * this.step < r.s + RAMP.length; i++) this.rampAt[i % n] = k; });
    this.paths = (def.shortcuts ?? []).map((d, k) => new Path(this, d, k));
    this.gapL = new Uint8Array(n); this.gapR = new Uint8Array(n);
    const probe = newSurface();
    for (const p of this.paths) for (let i = 0; i < n; i++) for (const side of [1, -1]) {
      const lat = side * this.wall[i], x = this.px[i] + this.lx[i] * lat, z = this.pz[i] + this.lz[i] * lat;
      if (p.covers(x, z) && p.project(x, z, probe) && Math.abs(probe.lateral) < probe.wall) (side > 0 ? this.gapL : this.gapR)[i] = 1;
    }
  }

  kindAt(f: number): Section['kind'] | undefined {
    f -= Math.floor(f);
    return this.def.sections.find((s) => (s.from <= s.to ? f >= s.from && f < s.to : f >= s.from || f < s.to))?.kind;
  }

  /** Nearest segment. With a hint the search is local, which also keeps parallel roads apart. */
  locate(x: number, z: number, hint = -1): number {
    const { px, pz, count } = this;
    let best = 0, bd = Infinity, edge = false;
    if (hint >= 0) {
      for (let k = -8; k <= 8; k++) {
        const i = (hint + k + count) % count, d = (px[i] - x) ** 2 + (pz[i] - z) ** 2;
        if (d < bd) { bd = d; best = i; edge = k === -8 || k === 8; }
      }
      if (!edge) return best;
    }
    bd = Infinity;
    for (let i = 0; i < count; i++) {
      const d = (px[i] - x) ** 2 + (pz[i] - z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  /** Ground under a point: the main road, or a shortcut when the point is outside the main road's barriers
   *  and inside the shortcut's. Outside both, the nearer barrier decides, so it pushes the car back the right way;
   *  `prefer` names the road that decides instead (-1 the main road), so one car is never pushed both ways at once. */
  surface(x: number, z: number, hint: number, out: Surface, prefer?: number): Surface {
    this.mainSurface(x, z, hint, out);
    const over = Math.abs(out.lateral) - out.wall;
    if (over <= 0 || !this.paths.length) return out;
    for (const p of this.paths) {
      if (!p.covers(x, z) || !p.project(x, z, scratch)) continue;
      const pover = Math.abs(scratch.lateral) - scratch.wall;
      if (pover <= 0 || (prefer === undefined ? pover < over : prefer === p.id)) { Object.assign(out, scratch); return out; }
    }
    return out;
  }

  private mainSurface(x: number, z: number, hint: number, out: Surface): Surface {
    const n = this.count, { px, py, pz, tx, tz, lx, lz } = this;
    let i = this.locate(x, z, hint);
    if ((x - px[i]) * tx[i] + (z - pz[i]) * tz[i] < 0) i = (i + n - 1) % n;
    const j = (i + 1) % n, h = (i + n - 1) % n, k = (i + 2) % n;
    const sx = px[j] - px[i], sz = pz[j] - pz[i];
    const t = clamp(((x - px[i]) * sx + (z - pz[i]) * sz) / (sx * sx + sz * sz), 0, 1);
    let ax = lerp(lx[i], lx[j], t), az = lerp(lz[i], lz[j], t);
    const al = Math.hypot(ax, az); ax /= al; az /= al;
    const lat = (x - lerp(px[i], px[j], t)) * ax + (z - lerp(pz[i], pz[j], t)) * az;
    // Cubic elevation: continuous slope, so crests do not kick the suspension.
    const a = py[h], b = py[i], c = py[j], d = py[k];
    const y = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
    let slope = lerp((c - a) / 2, (d - b) / 2, t) / this.step;
    const bank = lerp(this.bank[i], this.bank[j], t);
    out.height = y + lat * bank;
    if (this.rampAt[i] >= 0) {
      // Kicker: rises with a parabola and ends in a lip.
      const r = this.ramps[this.rampAt[i]], u = ((i + t) * this.step - r.s) / RAMP.length, e = clamp((RAMP.half + 0.6 - Math.abs(lat - r.lat)) / 0.6, 0, 1);
      if (u > 0 && u < 1 && e > 0) { out.height += RAMP.height * u * u * e; slope += ((2 * RAMP.height * u) / RAMP.length) * e; }
    }
    // Normal of the plane spanned by forward (slope) and left (bank); forward = (az*-1, ax) rotated.
    const fx = -az, fz = ax;
    const nx = -slope * fx - bank * ax, nz = -slope * fz - bank * az, nl = Math.hypot(nx, 1, nz);
    out.nx = nx / nl; out.ny = 1 / nl; out.nz = nz / nl;
    out.lateral = lat; out.index = i; out.t = t;
    out.road = -1; out.wall = this.wallAt(i, t); out.ax = ax; out.az = az; out.s = (i + t) * this.step;
    const over = Math.abs(lat) - this.def.halfWidth;
    out.grip = 1 - this.def.wetness * 0.12; out.rough = 0;
    if (over > 0) {
      if (over < 0.9) out.rough = 0.25; // rumble strip
      // Concrete still grips better than loose gravel or grass, but cutting a corner always costs something:
      // without this, a paved shoulder made the track limits meaningless and corners free to straight-line.
      else {
        const verge = over < PAVED_STRIP ? 0 : (lat > 0 ? this.vergeL : this.vergeR)[i];
        out.grip *= verge ? (verge === 1 ? 0.76 : 0.7) : this.def.shoulderSurface === 'concrete' ? 0.88 : 0.68; out.rough = 1;
      }
    }
    return out;
  }

  /** Grand prix verges: mown grass beside the track, gravel on the outside of the fast corners, sealed run-off around
   *  the tight chicanes and along the pit straight. */
  private layVerges() {
    const n = this.count, at = (i: number) => ((i % n) + n) % n, m = (d: number) => Math.round(d / this.step), pit = this.def.pit;
    this.vergeL.fill(1); this.vergeR.fill(1);
    for (let i = 0; i < n; i++) {
      const c = this.curvature[i], r = 1 / Math.max(1e-6, Math.abs(c));
      if (r > 45 && r < 230) for (let k = -m(6); k <= m(54); k++) (c > 0 ? this.vergeR : this.vergeL)[at(i + k)] = 2;
    }
    for (let i = 0; i < n; i++) if (Math.abs(this.curvature[i]) > 1 / 45) for (let k = -m(66); k <= m(54); k++) this.vergeL[at(i + k)] = this.vergeR[at(i + k)] = 0;
    if (pit) for (let i = 0; i < n; i++) { const f = i / n; if (pit.from <= pit.to ? f >= pit.from && f < pit.to : f >= pit.from || f < pit.to) this.vergeL[i] = this.vergeR[i] = 0; }
  }

  wallAt(i: number, t: number) { return lerp(this.wall[i], this.wall[(i + 1) % this.count], t); }

  /** World pose on the road at a distance along the lap and a lateral offset. */
  pose(s: number, lateral = 0, lift = 0): { pos: Vec3; rot: Quat; fwd: Vec3; up: Vec3 } {
    const n = this.count, f = (((s / this.step) % n) + n) % n;
    const i = Math.floor(f), j = (i + 1) % n, t = f - i;
    const L = vec(lerp(this.lx[i], this.lx[j], t), lerp(this.bank[i], this.bank[j], t), lerp(this.lz[i], this.lz[j], t));
    const fwd = normalize(vec(lerp(this.tx[i], this.tx[j], t), lerp(this.ty[i], this.ty[j], t), lerp(this.tz[i], this.tz[j], t)));
    const up = normalize(cross(fwd, normalize(L)));
    const pos = vec(
      lerp(this.px[i], this.px[j], t) + L.x * lateral + up.x * lift,
      lerp(this.py[i], this.py[j], t) + L.y * lateral + up.y * lift,
      lerp(this.pz[i], this.pz[j], t) + L.z * lateral + up.z * lift,
    );
    return { pos, rot: lookRotation(fwd, up), fwd, up };
  }

  gridPose(slot: number, lift: number) { return this.pose(-10 - slot * 7.5, slot % 2 ? -2.9 : 2.9, lift); }

  checkpointAt(s: number) { return Math.floor((s / this.length) * CHECKPOINTS) % CHECKPOINTS; }
}

const scratch = newSurface();

/** A shortcut, sampled like the main road but open-ended. Shares the field names of Track that the world
 *  builders read (positions, axes, bank, wall), so the same sweeps draw it. */
export class Path {
  readonly count: number; readonly step: number; readonly length: number;
  readonly px: Float64Array; readonly py: Float64Array; readonly pz: Float64Array;
  readonly tx: Float64Array; readonly ty: Float64Array; readonly tz: Float64Array;
  readonly lx: Float64Array; readonly lz: Float64Array;
  readonly bank: Float64Array; readonly curvature: Float64Array; readonly wall: Float64Array;
  /** Lap distance where it starts and how far along the lap it reaches (may pass the line). */
  readonly sFrom: number; readonly span: number;
  readonly halfWidth: number; readonly grip: number; readonly rough: number;
  private x0 = Infinity; private x1 = -Infinity; private z0 = Infinity; private z1 = -Infinity;

  constructor(readonly main: Track, readonly def: ShortcutDef, readonly id: number) {
    const L = main.length, lead = 24;
    let sTo = def.to * L; const sFrom0 = def.from * L; if (sTo < sFrom0) sTo += L;
    this.sFrom = sFrom0 - lead; this.span = sTo + lead - this.sFrom;
    const y0 = main.pose(sFrom0).pos.y, y1 = main.pose(sTo).pos.y;
    const side = (lat: number) => Math.sign(lat) || 1, first = side(def.via[0][1]), last = side(def.via.at(-1)![1]);
    const at = (s: number, lat: number, y?: number): [number, number, number] => { const p = main.pose(s, lat).pos; return [p.x, y ?? p.y, p.z]; };
    // Peel-off points: the branch leaves and rejoins along the road at a shallow angle, like a real slip road.
    // Without them the spline went straight from the road edge to a via point far to the side, so both ends met
    // the main road as a blunt T-junction at close to 90 degrees.
    const viaS = def.via.map(([f]) => { let s = f * L; if (s < sFrom0) s += L; return s; });
    // 25 m out at 0.7 m per metre (about 35 degrees) kept every shortcut's tightest bend at 32 m or wider.
    const PEEL = 25, SLOPE = 0.7;
    const peelIn = Math.min(PEEL, (viaS[0] - sFrom0) * 0.3), peelOut = Math.min(PEEL, (sTo - viaS.at(-1)!) * 0.3), edge = main.def.halfWidth + 1.5;
    const ctrl: [number, number, number][] = [
      at(this.sFrom, first * main.def.halfWidth * 0.35), at(sFrom0, first * edge), at(sFrom0 + peelIn, first * (edge + peelIn * SLOPE)),
      ...def.via.map(([, lat, dy = 0], k) => { const s = viaS[k], u = (s - sFrom0) / (sTo - sFrom0); return at(s, lat, y0 + (y1 - y0) * u + dy); }),
      at(sTo - peelOut, last * (edge + peelOut * SLOPE)), at(sTo, last * edge), at(sTo + lead, last * main.def.halfWidth * 0.35),
    ];
    const dense = sampleOpen(ctrl, 40);
    const acc = [0];
    for (let i = 1; i < dense.length; i++) acc.push(acc[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][2] - dense[i - 1][2]));
    const total = acc.at(-1)!, n = (this.count = Math.max(4, Math.round(total / STEP) + 1));
    this.step = total / (n - 1); this.length = total;
    const arr = () => new Float64Array(n);
    this.px = arr(); this.py = arr(); this.pz = arr(); this.tx = arr(); this.ty = arr(); this.tz = arr();
    this.lx = arr(); this.lz = arr(); this.bank = arr(); this.curvature = arr(); this.wall = arr();
    for (let i = 0, j = 0; i < n; i++) {
      const s = Math.min(total, i * this.step);
      while (j < acc.length - 2 && acc[j + 1] < s) j++;
      const t = (s - acc[j]) / (acc[j + 1] - acc[j] || 1), a = dense[j], b = dense[j + 1];
      this.px[i] = lerp(a[0], b[0], t); this.py[i] = lerp(a[1], b[1], t); this.pz[i] = lerp(a[2], b[2], t);
    }
    smoothOpen(this.py, 30);
    this.halfWidth = def.halfWidth; this.grip = SHORTCUT_GRIP[def.surface]; this.rough = SHORTCUT_ROUGH[def.surface];
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
      const dx = this.px[b] - this.px[a], dy = this.py[b] - this.py[a], dz = this.pz[b] - this.pz[a];
      const l = Math.hypot(dx, dy, dz), h = Math.hypot(dx, dz);
      this.tx[i] = dx / l; this.ty[i] = dy / l; this.tz[i] = dz / l; this.lx[i] = dz / h; this.lz[i] = -dx / h;
      // Funnel mouths: the fences stand well back where the branch meets the road, so a car can peel off at speed and the
      // tip between the two roads sits further along, where they have already parted.
      const end = Math.min(i, n - 1 - i) * this.step;
      this.wall[i] = def.halfWidth + 1.2 + 2.6 * clamp((75 - end) / 35, 0, 1);
      const m = this.wall[i] + 2;
      this.x0 = Math.min(this.x0, this.px[i] - m); this.x1 = Math.max(this.x1, this.px[i] + m);
      this.z0 = Math.min(this.z0, this.pz[i] - m); this.z1 = Math.max(this.z1, this.pz[i] + m);
    }
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 2), b = Math.min(n - 1, i + 2);
      const ha = Math.atan2(this.tx[a], this.tz[a]), hb = Math.atan2(this.tx[b], this.tz[b]);
      this.curvature[i] = Math.atan2(Math.sin(hb - ha), Math.cos(hb - ha)) / ((b - a) * this.step);
    }
  }

  /** Cheap bounding-box test before the exact projection. */
  covers(x: number, z: number) { return x > this.x0 && x < this.x1 && z > this.z0 && z < this.z1; }

  /** Fills a surface for this road. False past either end, where the main road takes over. */
  project(x: number, z: number, out: Surface): boolean {
    const n = this.count, { px, py, pz } = this;
    let i = 0, bd = Infinity;
    for (let k = 0; k < n; k++) { const d = (px[k] - x) ** 2 + (pz[k] - z) ** 2; if (d < bd) { bd = d; i = k; } }
    if ((x - px[i]) * this.tx[i] + (z - pz[i]) * this.tz[i] < 0) i--;
    if (i < 0 || i >= n - 1) return false;
    const j = i + 1, sx = px[j] - px[i], sz = pz[j] - pz[i];
    const t = clamp(((x - px[i]) * sx + (z - pz[i]) * sz) / (sx * sx + sz * sz), 0, 1);
    let ax = lerp(this.lx[i], this.lx[j], t), az = lerp(this.lz[i], this.lz[j], t);
    const al = Math.hypot(ax, az); ax /= al; az /= al;
    const lat = (x - lerp(px[i], px[j], t)) * ax + (z - lerp(pz[i], pz[j], t)) * az;
    const slope = (py[j] - py[i]) / this.step, fx = -az, fz = ax;
    const nx = -slope * fx, nz = -slope * fz, nl = Math.hypot(nx, 1, nz);
    out.height = lerp(py[i], py[j], t); out.nx = nx / nl; out.ny = 1 / nl; out.nz = nz / nl;
    out.lateral = lat; out.t = t; out.road = this.id; out.ax = ax; out.az = az; out.wall = this.wall[i];
    const u = (i + t) / (n - 1), s = this.sFrom + u * this.span, L = this.main.length;
    out.s = ((s % L) + L) % L; out.index = Math.floor(out.s / this.main.step) % this.main.count;
    out.grip = this.grip * (1 - this.main.def.wetness * 0.12); out.rough = this.rough;
    if (Math.abs(lat) > this.halfWidth) { out.grip *= 0.8; out.rough = 1; }
    return true;
  }
}

/** Open Catmull-Rom through the points, ends extended by mirroring. */
function sampleOpen(p: [number, number, number][], per: number) {
  const ext = [p[0].map((v, e) => 2 * v - p[1][e]) as [number, number, number], ...p, p.at(-1)!.map((v, e) => 2 * v - p.at(-2)![e]) as [number, number, number]];
  const loop = sampleCatmullRom(ext, per), out: [number, number, number][] = [];
  // The closed sampler also returns the wrap-around spans; keep only the ones between real points.
  for (let k = per; k < (ext.length - 2) * per; k++) out.push(loop[k]);
  out.push(p.at(-1)!);
  return out;
}
function smoothOpen(a: Float64Array, passes: number) {
  const n = a.length;
  for (let p = 0; p < passes; p++) { let prev = a[0]; for (let i = 1; i < n - 1; i++) { const cur = a[i]; a[i] = prev * 0.25 + cur * 0.5 + a[i + 1] * 0.25; prev = cur; } }
}

function sampleCatmullRom(p: [number, number, number][], per: number) {
  const out: [number, number, number][] = [], n = p.length;
  for (let i = 0; i < n; i++) {
    const a = p[(i + n - 1) % n], b = p[i], c = p[(i + 1) % n], d = p[(i + 2) % n];
    // Centripetal parameterisation: no loops or cusps on uneven control points.
    const k = (u: number[], v: number[]) => Math.sqrt(Math.hypot(v[0] - u[0], v[2] - u[2])) || 1e-3;
    const t1 = k(a, b), t2 = t1 + k(b, c), t3 = t2 + k(c, d);
    for (let s = 0; s < per; s++) {
      const t = lerp(t1, t2, s / per), q: [number, number, number] = [0, 0, 0];
      for (let e = 0; e < 3; e++) {
        const A1 = ((t1 - t) * a[e] + t * b[e]) / t1;
        const A2 = ((t2 - t) * b[e] + (t - t1) * c[e]) / (t2 - t1);
        const A3 = ((t3 - t) * c[e] + (t - t2) * d[e]) / (t3 - t2);
        const B1 = ((t2 - t) * A1 + t * A2) / t2, B2 = ((t3 - t) * A2 + (t - t1) * A3) / (t3 - t1);
        q[e] = ((t2 - t) * B1 + (t - t1) * B2) / (t2 - t1);
      }
      out.push(q);
    }
  }
  return out;
}
function smoothLoop(a: Float64Array, passes: number) {
  const n = a.length;
  for (let p = 0; p < passes; p++) {
    let prev = a[n - 1];
    const first = a[0];
    for (let i = 0; i < n; i++) {
      const cur = a[i], next = i === n - 1 ? first : a[i + 1];
      a[i] = prev * 0.25 + cur * 0.5 + next * 0.25;
      prev = cur;
    }
  }
}
