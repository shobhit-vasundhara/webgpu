import { F_NITRO, F_RECOVER, type DriverInput } from './input';
import { clamp, clamp01, rotate, vec } from './math';
import type { RaceSim, SimCar } from './sim';
import type { Track } from './track';

/** Racing line and speed profile, shared by every AI driver on a track. */
export class RacingLine {
  readonly offset: Float64Array;
  readonly speed: Float64Array;
  constructor(readonly track: Track, grip = 31) {
    const n = track.count, off = (this.offset = new Float64Array(n));
    const lim = track.def.halfWidth - 1.7;
    const x = (i: number) => track.px[i] + track.lx[i] * off[i], z = (i: number) => track.pz[i] + track.lz[i] * off[i];
    // Elastic band at several scales: each point moves toward the chord of its neighbours.
    for (const span of [24, 12, 6, 3]) for (let it = 0; it < 160; it++) for (let i = 0; i < n; i++) {
      const a = (i + n - span) % n, b = (i + span) % n;
      const mx = (x(a) + x(b)) / 2 - x(i), mz = (z(a) + z(b)) / 2 - z(i);
      off[i] = clamp(off[i] + (mx * track.lx[i] + mz * track.lz[i]) * 0.5, -lim, lim);
    }
    const sp = (this.speed = new Float64Array(n));
    for (let i = 0; i < n; i++) {
      const a = (i + n - 4) % n, b = (i + 4) % n;
      const ux = x(i) - x(a), uz = z(i) - z(a), vx = x(b) - x(i), vz = z(b) - z(i);
      const ang = Math.abs(Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz));
      const k = ang / ((Math.hypot(ux, uz) + Math.hypot(vx, vz)) / 2);
      sp[i] = Math.min(110, Math.sqrt(grip / Math.max(k, 1e-4)));
    }
    for (let pass = 0; pass < 2; pass++) for (let i = n - 1; i >= 0; i--) {
      const next = sp[(i + 1) % n];
      sp[i] = Math.min(sp[i], Math.sqrt(next * next + 2 * 15 * track.step));
    }
  }
}

export class AiDriver {
  private lane = 0;
  private stuck = 0;
  /** Where on the road this car started, across it, and how far along: the grid box it keeps until the field strings out. */
  private gridLat = NaN; private gridAt = 0;
  constructor(readonly car: SimCar, readonly line: RacingLine, /** 0..1 */ readonly skill: number, /** Metres to the left of the racing line this driver prefers. Party modes steer by it. */ public bias = 0) {}

  drive(sim: RaceSim, leaderDistance: number): DriverInput {
    const { car, line } = this, { track } = line, n = track.count;
    const p = car.body.translation(), q = car.body.rotation();
    const f = rotate(q, vec(0, 0, 1)), l = rotate(q, vec(1, 0, 0));
    const v = Math.max(0, car.tel.speed), i = Math.max(0, car.state.hint);

    // Pick a lane around slower traffic. Only a car actually being caught from behind counts as
    // traffic to go around - a rival holding an even pace alongside is a real fight for the spot,
    // not an obstacle, so it keeps its line instead of reflexively ceding the lane.
    let lane = this.bias, blocked = false;
    for (const o of sim.cars) {
      if (o === car) continue;
      const t = o.body.translation(), dx = t.x - p.x, dz = t.z - p.z;
      const ahead = dx * f.x + dz * f.z, side = dx * l.x + dz * l.z, closing = v - o.tel.speed;
      if (ahead > -3 && ahead < 8 + Math.max(4, closing * 1.4) && Math.abs(side) < 2.9 && closing > 1.5) {
        lane = side > 0 ? -3.4 : 3.4;
        if (ahead > 2 && ahead < 7 && Math.abs(side) < 2 && v > o.tel.speed + 1) blocked = true;
      }
    }
    this.lane += (lane - this.lane) * 0.04;

    // Room for a car alongside: never steer into a rival level with us, ease away from it instead. Without this the
    // whole field would squeeze onto the one racing line and into each other.
    let room = 0;
    for (const o of sim.cars) {
      if (o === car) continue;
      const t = o.body.translation(), dx = t.x - p.x, dz = t.z - p.z;
      const ahead = dx * f.x + dz * f.z, side = dx * l.x + dz * l.z;
      if (Math.abs(ahead) < 5.5 && Math.abs(side) < 3.6) room -= Math.sign(side || 1) * (3.6 - Math.abs(side)) * (1 - Math.abs(ahead) / 5.5);
    }
    // Off the line, each car holds its grid box and drifts toward the racing line over the first few hundred metres,
    // as a real field does: from the lights to the first corner they race side by side, then string out.
    const here = (p.x - track.px[i]) * track.lx[i] + (p.z - track.pz[i]) * track.lz[i];
    if (Number.isNaN(this.gridLat)) { this.gridLat = here; this.gridAt = sim.distance(car); }
    const merge = clamp01((sim.distance(car) - this.gridAt - 120) / 380);

    const look = 7 + v * 0.34, j = (i + Math.round(look / track.step)) % n;
    const lim = track.def.halfWidth - 1.4;
    const lat = clamp(this.gridLat + (line.offset[j] + this.lane - this.gridLat) * merge * merge * (3 - 2 * merge) + room * 1.3, -lim, lim);
    const tx = track.px[j] + track.lx[j] * lat - p.x, tz = track.pz[j] + track.lz[j] * lat - p.z;
    const angle = Math.atan2(tx * l.x + tz * l.z, tx * f.x + tz * f.z);
    // Pure pursuit, expressed against the lock available at this speed.
    const curve = (2 * Math.sin(angle)) / Math.max(look, 1);
    const lock = Math.min(0.58, Math.atan((2.8 * 29) / Math.max(v * v, 20)) + 0.1);
    const steer = clamp((Math.atan(2.8 * curve) / lock) * 1.25, -1, 1);

    // Gentle catch-up: keeps the field together without teleporting speed.
    const gap = leaderDistance - sim.distance(car);
    const pace = (0.9 + 0.1 * this.skill) * (1 + clamp(gap / 1500, -0.07, 0.06));
    const target = Math.min(line.speed[(i + 2) % n], line.speed[(i + 6) % n]) * pace;
    const err = target - v;
    const straight = Math.min(line.speed[(i + 25) % n], line.speed[(i + 50) % n]) > v * 1.08;

    this.stuck = v < 3 && sim.tick > sim.startTick + 120 ? this.stuck + 1 : 0;
    const nitro = straight && err > 8 && v > 35 && Math.abs(steer) < 0.35 && car.state.nitro > (car.state.boosting ? 0.02 : 0.45);
    return {
      throttle: blocked ? 0.3 : clamp01(0.35 + err * 0.3),
      brake: clamp01((-err - 1.2) * 0.22),
      steer,
      flags: (nitro ? F_NITRO : 0) | (this.stuck > 120 ? F_RECOVER : 0),
    };
  }
}
