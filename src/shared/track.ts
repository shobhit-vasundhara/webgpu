import { CHECKPOINTS } from './constants';
import { buildItems, RAMP, type Item } from './items';
import { clamp, lerp, lookRotation, normalize, vec, cross, type Quat, type Vec3 } from './math';

export type TrackTheme = 'coast' | 'city' | 'mountain';
/** A stretch of road, in fractions of a lap, with special construction or width. */
export interface Section { from: number; to: number; kind: 'bridge' | 'tunnel' | 'inland' | 'narrow' }
/** Lighting and sky mood a track can override on top of its theme's defaults, so two tracks sharing a
 *  theme (and so its textures and building kit) can still look distinct - at no extra asset cost, since
 *  every sky id here must already ship with the client. */
export interface TrackLook {
  sky?: { id: string; azimuth: number; gain: number; ground: number; haze: number; hazeAmount: number; hazeTop?: number; max?: number };
  sun?: number; sunPower?: number; sunHeight?: number; env?: number; exposure?: number;
  fog?: number; fogNear?: number; fogDensity?: number; night?: boolean;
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
}
export interface Surface {
  height: number; nx: number; ny: number; nz: number;
  lateral: number; // + is left of the centre line
  index: number; t: number;
  grip: number; rough: number;
}

const STEP = 3;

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
  readonly wall: Float64Array; // barrier distance from centre, both sides

  readonly items: Item[];
  private ramps: Item[] = []; private rampAt: Int8Array; // ramp number per sample, -1 for none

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
    for (let i = 0; i < n; i++) {
      // Outside of the bend is higher.
      this.bank[i] = def.theme === 'city' ? 0 : -clamp(this.curvature[i] * 9, -0.1, 0.1);
      const k = this.kindAt(i / n);
      this.wall[i] = def.halfWidth + (k === 'bridge' || k === 'tunnel' || k === 'narrow' ? 0.9 : def.shoulder);
    }
    smoothLoop(this.bank, 60); smoothLoop(this.wall, 30);
    this.items = buildItems(this); this.ramps = this.items.filter((i) => i.kind === 'ramp'); this.rampAt = new Int8Array(n).fill(-1);
    this.ramps.forEach((r, k) => { for (let i = Math.floor(r.s / this.step); i * this.step < r.s + RAMP.length; i++) this.rampAt[i % n] = k; });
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

  surface(x: number, z: number, hint: number, out: Surface): Surface {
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
    const over = Math.abs(lat) - this.def.halfWidth;
    out.grip = 1 - this.def.wetness * 0.12; out.rough = 0;
    if (over > 0) {
      if (over < 0.9) out.rough = 0.25; // rumble strip
      // Concrete still grips better than loose gravel or grass, but cutting a corner always costs something:
      // without this, a paved shoulder made the track limits meaningless and corners free to straight-line.
      else { out.grip *= this.def.shoulderSurface === 'concrete' ? 0.88 : 0.68; out.rough = 1; }
    }
    return out;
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
