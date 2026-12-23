import RAPIER from '@dimforge/rapier3d-compat';
import { BODY, getCar, STOCK, tune, type CarSpec, type TunedSpec, type Upgrades } from './cars';
import { CHECKPOINTS, DT, GRAVITY } from './constants';
import { F_RECOVER, NEUTRAL, type DriverInput } from './input';
import { CANISTER, SURGE_TIME } from './items';
import { clamp, clamp01, rotate, vec } from './math';
import { newSurface, type Track } from './track';
import { springTraps, type Trap } from './traps';
import { inertia, newTelemetry, newVehicleState, OUT_TIME, SPIN_TIME, stepVehicle, type Telemetry, type VehicleState } from './vehicle';

const here = newSurface();
let ready: Promise<void> | undefined;
export const initPhysics = () => (ready ??= RAPIER.init());

export interface Progress {
  lap: number; // 0 before the start line is first crossed, then 1..n
  next: number; // next checkpoint index
  s: number; // metres along the lap
  finish: number; // race time in ticks (fractional), 0 while racing
  stuck: number; // seconds flipped or wedged on a barrier
  cooldown: number; // seconds until recovery is allowed again
}
export class SimCar {
  state: VehicleState = newVehicleState();
  tel: Telemetry = newTelemetry();
  progress: Progress = { lap: 0, next: 0, s: 0, finish: 0, stuck: 0, cooldown: 0 };
  input: DriverInput = NEUTRAL;
  spec: TunedSpec;
  active = true;
  /** Last launch or clean-shift reward and the tick it happened on, for callouts. Not simulation state. */
  bonus = { kind: 0, tick: -1 };
  /** Last time a rival's spin knocked this car out: whose, and on which tick, for callouts. Not simulation state. */
  knocked = { by: -1, tick: -1 };
  /** Out of contact with other cars, while spinning or once finished online. Follows the state, so a rewind puts it right. */
  ghost = false;
  /** Party modes only (party.ts), set by the referee's state; as they stand here they change nothing. Out of the game: drives
   *  on without touching anyone. Speed limit shared by the field, m/s, 0 for the car's own. Chasing: an extra push and nitro. */
  benched = false; level = 0; hunter = false;
  private levelled?: { of: TunedSpec; at: number; spec: TunedSpec };
  /** The spec to drive with: the car's own, or the same car held to the field's speed. */
  get drives(): TunedSpec {
    const { spec, level } = this; if (!level) return spec;
    if (this.levelled?.of !== spec || this.levelled.at !== level) this.levelled = { of: spec, at: level, spec: { ...spec, cap: level, nitroCap: level + spec.nitroCap - spec.cap } };
    return this.levelled.spec;
  }
  constructor(readonly id: number, readonly body: RAPIER.RigidBody, specId: string, readonly up: Upgrades) { this.spec = tune(getCar(specId), up); }
}
/** Full per-car state as a flat array, used by snapshots and rollback. */
export const STATE_FLOATS = 36;

/** House rules a room host can change. Client and server must build the race with the same ones. */
export interface Rules {
  /** Boost pads and nitro canisters. Ramps are part of the road and stay. */
  items: boolean;
  /** Cars collide with each other. Off, they pass through, so a race is won on pace alone. */
  contact: boolean;
}
export const DEFAULT_RULES: Readonly<Rules> = Object.freeze({ items: true, contact: true });
/** Rapier collision groups: member of group 1, filtering nothing, so no contact with any collider. Cars are the only colliders. */
const NO_CONTACT = 0x0001_0000, CONTACT = 0xffff_ffff;
/** How far past its own length a spinning car reaches, how hard it throws a rival sideways (m/s), and the nitro that earns. */
const SPIN_REACH = 0.4, SPIN_THROW = 7, SPIN_NITRO = 0.2;

/** The one race simulation. Runs in the browser for single player and prediction, and on the server as authority. */
export class RaceSim {
  readonly world: RAPIER.World;
  readonly cars: SimCar[] = [];
  tick = 0;
  startTick = Infinity;
  /** Online: whoever has finished drives on, but passes through the others, so nobody's race is spoiled. Server and client alike. */
  finishedGhosts = false;
  /** Party modes only: what players who are out have put on the road. Empty in a race or a drift. */
  traps: Trap[] = [];

  constructor(readonly track: Track, readonly laps: number, readonly rules: Readonly<Rules> = DEFAULT_RULES) {
    this.world = new RAPIER.World(vec(0, -GRAVITY, 0));
    this.world.timestep = DT;
  }

  addCar(id: number, specId: string, slot: number, up: Upgrades = STOCK): SimCar {
    const spec = getCar(specId);
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setCanSleep(false).setCcdEnabled(true).setAngularDamping(0.25)
        .setAdditionalMassProperties(spec.mass, vec(), inertia(spec.mass), { x: 0, y: 0, z: 0, w: 1 }),
    );
    const { hull } = spec, len = (hull.front + hull.rear) / 2;
    const shape = RAPIER.ColliderDesc.roundCuboid(hull.halfWidth - 0.2, BODY.halfHeight - 0.15, len - 0.2, 0.15)
      .setTranslation(0, 0.2, (hull.front - hull.rear) / 2 - BODY.comZ).setDensity(0).setFriction(0.12).setRestitution(0.18);
    if (!this.rules.contact) shape.setCollisionGroups(NO_CONTACT);
    this.world.createCollider(shape, body);
    const car = new SimCar(id, body, specId, up);
    this.place(car, slot);
    this.cars.push(car);
    return car;
  }

  /** Changes how a car drives, mid-race if need be. Solo only: a room's server would not know. */
  retune(car: SimCar, spec: CarSpec) {
    car.spec = tune(spec, car.up);
    car.body.setAdditionalMassProperties(spec.mass, vec(), inertia(spec.mass), { x: 0, y: 0, z: 0, w: 1 }, true);
  }

  place(car: SimCar, slot: number) {
    const { pos, rot } = this.track.gridPose(slot, BODY.comHeight);
    car.body.setTranslation(pos, true); car.body.setRotation(rot, true);
    car.body.setLinvel(vec(), true); car.body.setAngvel(vec(), true);
    car.state = newVehicleState();
    car.progress = { lap: 0, next: 0, s: this.track.length - 10 - slot * 7.5, finish: 0, stuck: 0, cooldown: 0 };
  }

  removeCar(id: number) {
    const i = this.cars.findIndex((c) => c.id === id);
    if (i >= 0) { this.world.removeRigidBody(this.cars[i].body); this.cars.splice(i, 1); }
  }

  recover(car: SimCar) {
    const { pos, rot, fwd } = this.track.pose(car.progress.s, 0, BODY.comHeight + 0.1);
    car.body.setTranslation(pos, true); car.body.setRotation(rot, true);
    car.body.setLinvel(vec(fwd.x * 12, fwd.y * 12, fwd.z * 12), true); car.body.setAngvel(vec(), true);
    Object.assign(car.state, { drift: 0, slide: 0, gear: 1, steer: 0, air: 0, hint: this.track.locate(pos.x, pos.z), boosting: 0, surge: 0, spin: 0, out: 0, gift: 0 });
    car.progress.stuck = 0; car.progress.cooldown = 2;
  }

  step() {
    const locked = this.tick < this.startTick;
    this.slipstream();
    for (const c of this.cars) {
      if (!c.active) continue;
      const pr = c.progress;
      pr.cooldown = Math.max(0, pr.cooldown - DT);
      if (c.input.flags & F_RECOVER && !pr.cooldown && !locked) this.recover(c);
      stepVehicle(c.body, c.state, c.drives, c.input, this.track, c.tel, locked);
      if (c.level && !locked) this.carry(c);
      if (c.tel.bonus) c.bonus = { kind: c.tel.bonus, tick: this.tick };
    }
    if (this.traps.length) springTraps(this.traps, this.cars, this.track, this.tick);
    if (this.rules.contact) this.spins();
    this.world.step();
    this.tick++;
    for (const c of this.cars) if (c.active) this.advance(c, locked);
  }

  /** Party modes with levelled engines: helps a car that is slower by nature, and whoever is chasing, up to the shared speed. */
  private carry(c: SimCar) {
    if (c.hunter) c.state.nitro = Math.min(1, c.state.nitro + 0.045 * DT);
    const short = c.hunter || c.spec.cap < c.level, v = c.tel.speed;
    if (!short || c.state.air > 0.1 || c.state.spin || v < 6 || c.input.throttle < 0.5 || c.input.brake > 0.1) return;
    const f = rotate(c.body.rotation(), vec(0, 0, 1)), k = c.spec.mass * 4.5 * clamp01((c.level - v) / 8) * (1 - 0.7 * Math.abs(c.state.steer)) * DT;
    c.body.applyImpulse(vec(f.x * k, f.y * k, f.z * k), true);
  }

  /** A car in a full-turn spin knocks out every rival its ends sweep over. The spinning cars themselves leave the contact
   *  solver: a tail coming round at 30 m/s would fling the other car into the air instead of across the road. */
  private spins() {
    const out = (c: SimCar) => c.benched || (this.finishedGhosts && c.progress.finish > 0);
    for (const a of this.cars) {
      const ghost = a.state.spin !== 0 || out(a);
      if (ghost !== a.ghost) { a.ghost = ghost; a.body.collider(0).setCollisionGroups(ghost ? NO_CONTACT : CONTACT); }
      // The first instant of the spin is only the wind-up.
      if (!a.state.spin || out(a) || !a.active || a.state.out || Math.abs(a.state.spin) > SPIN_TIME * 0.78) continue;
      const p = a.body.translation(), reach = Math.max(a.spec.hull.front, a.spec.hull.rear) + SPIN_REACH;
      for (const b of this.cars) {
        if (a === b || !b.active || out(b)) continue;
        const o = b.body.translation(), x = p.x - o.x, z = p.z - o.z;
        if (Math.abs(p.y - o.y) > 1.6 || x * x + z * z > 36) continue;
        // Distance from this car's centre to the nearest point of the rival's body.
        const f = rotate(b.body.rotation(), vec(0, 0, 1)), fl = Math.hypot(f.x, f.z) || 1, along = (x * f.x + z * f.z) / fl, across = (x * f.z - z * f.x) / fl, { hull } = b.spec;
        if (Math.hypot(along - clamp(along, -hull.rear, hull.front), across - clamp(across, -hull.halfWidth, hull.halfWidth)) > reach) continue;
        // Away from the spinning car, square to its path: never a shove forwards.
        const v = a.body.linvel(), hv = Math.hypot(v.x, v.z) || 1, lx = v.z / hv, lz = -v.x / hv, side = -x * lx - z * lz >= 0 ? 1 : -1, w = b.body.linvel();
        const safe = b.state.spin !== 0 || b.state.guard > 0, push = side * (safe ? 0.4 : SPIN_THROW); // a car that cannot be hit is only eased aside
        b.body.setLinvel(vec(w.x + lx * push, w.y, w.z + lz * push), true);
        if (safe) continue;
        Object.assign(b.state, { spin: side * OUT_TIME, out: 1, gift: 0, drift: 0, boosting: 0, surge: 0 });
        b.tel.impact = Math.max(b.tel.impact, 0.6); b.knocked = { by: a.id, tick: this.tick };
        a.state.nitro = Math.min(1, a.state.nitro + SPIN_NITRO);
      }
    }
  }

  /** Cars tucked in behind another get less drag and extra nitro. */
  private slipstream() {
    for (const a of this.cars) {
      let d = 0;
      if (a.tel.speed > 30) {
        const p = a.body.translation(), f = rotate(a.body.rotation(), vec(0, 0, 1));
        for (const b of this.cars) {
          if (a === b || !b.active || b.benched) continue;
          const o = b.body.translation(), x = o.x - p.x, z = o.z - p.z, ahead = x * f.x + z * f.z;
          if (ahead > 4 && ahead < 32 && Math.abs(x * f.z - z * f.x) < 1.8) d = Math.max(d, clamp01((36 - ahead) / 18));
        }
      }
      a.state.draft += (d - a.state.draft) * 0.05;
    }
  }

  private advance(c: SimCar, locked: boolean) {
    const { track } = this, pr = c.progress, p = c.body.translation();
    let i: number, s: number;
    if (c.tel.road >= 0) {
      // On a shortcut: progress runs along it from one junction to the other, so gates pass in order.
      track.surface(p.x, p.z, c.state.hint, here); i = here.index; s = here.s;
    } else {
      i = track.locate(p.x, p.z, c.state.hint);
      const along = (p.x - track.px[i]) * track.tx[i] + (p.z - track.pz[i]) * track.tz[i];
      s = (i * track.step + along + track.length) % track.length;
    }
    c.state.hint = i;
    // Gates are sequential: a lap only counts after every checkpoint was passed in order.
    const gate = (pr.next / CHECKPOINTS) * track.length;
    let past = s - gate;
    if (past > track.length / 2) past -= track.length; else if (past < -track.length / 2) past += track.length;
    if (!locked && past >= 0 && past < track.length / 8 && !pr.finish) {
      if (pr.next === 0) {
        if (pr.lap === this.laps) pr.finish = Math.max(0.01, this.tick - this.startTick - past / Math.max(5, Math.abs(c.tel.speed)) / DT);
        else pr.lap++;
      }
      if (!pr.finish) pr.next = (pr.next + 1) % CHECKPOINTS;
    }
    pr.s = s;
    if (!locked && this.rules.items) this.useItems(c, s);
    const up = rotate(c.body.rotation(), vec(0, 1, 0));
    const lost = c.tel.road >= 0 ? here.road < 0 && Math.abs(here.lateral) > here.wall + 4 || p.y < here.height - 6 || !Number.isFinite(p.x)
      : Math.abs(c.tel.lateral) > track.wall[i] + 4 || p.y < track.py[i] - 6 || !Number.isFinite(p.x);
    // Wedged on a barrier with a pedal down and going nowhere (a nose caught where a shortcut's fence meets the main one
    // cannot even reverse out): rescued after about three seconds. Counts back down rather than resetting, since a
    // wedged car jitters on and off the wall.
    const wedged = !locked && !pr.finish && c.tel.scrape > 0 && Math.abs(c.tel.speed) < 2 && Math.max(c.input.throttle, c.input.brake) > 0.5;
    pr.stuck = up.y < 0.35 ? pr.stuck + DT : wedged ? pr.stuck + DT * 0.53 : Math.max(0, pr.stuck - DT * 0.4);
    if (lost || pr.stuck > 1.6) this.recover(c);
  }

  private useItems(c: SimCar, s: number) {
    const L = this.track.length, st = c.state, reach = 2.2 + Math.abs(c.tel.speed) * DT;
    let held = false;
    for (const it of this.track.items) {
      let d = Math.abs(s - it.s); if (d > L / 2) d = L - d;
      if (it.group === st.item) { held ||= d < 60; continue; }
      if (d > reach || it.kind === 'ramp' || Math.abs(c.tel.lateral - it.lat) > (it.kind === 'pad' ? 2.5 : 2)) continue;
      if (it.kind === 'pad') { if (st.air > 0.05) continue; st.surge = SURGE_TIME; } else st.nitro = Math.min(1, st.nitro + CANISTER);
      st.item = it.group; held = true;
    }
    if (!held) st.item = -1;
  }

  /** Total metres raced; the basis for positions. Cars still behind the first line count as negative. */
  distance(c: SimCar) {
    const L = this.track.length, pr = c.progress;
    if (pr.finish) return this.laps * L; // driving on after the line adds nothing
    if (pr.lap === 0) return pr.s - L;
    // After the last gate but before the line, s is near L; just after a line crossing backwards it wraps as well.
    const s = pr.next === 1 && pr.s > L / 2 ? pr.s - L : pr.s;
    return (pr.lap - 1) * L + s;
  }

  ranking(): SimCar[] {
    return [...this.cars].sort((a, b) => {
      const fa = a.progress.finish, fb = b.progress.finish;
      if (fa && fb) return fa - fb;
      if (fa || fb) return fa ? -1 : 1;
      return this.distance(b) - this.distance(a);
    });
  }

  save(c: SimCar, out: Float32Array, o = 0) {
    const p = c.body.translation(), q = c.body.rotation(), v = c.body.linvel(), w = c.body.angvel(), s = c.state, g = c.progress;
    out.set([p.x, p.y, p.z, q.x, q.y, q.z, q.w, v.x, v.y, v.z, w.x, w.y, w.z,
      s.steer, s.gear, s.shift, s.rpm, s.nitro, s.boosting, s.drift, s.slide, s.air, s.draft,
      g.lap, g.next, g.finish, g.stuck, g.cooldown, s.surge, s.item, s.launch, s.spin, s.out, s.rest, s.guard, s.gift], o);
  }
  load(c: SimCar, a: ArrayLike<number>, o = 0) {
    const ql = Math.hypot(a[o + 3], a[o + 4], a[o + 5], a[o + 6]) || 1;
    c.body.setTranslation(vec(a[o], a[o + 1], a[o + 2]), true);
    c.body.setRotation({ x: a[o + 3] / ql, y: a[o + 4] / ql, z: a[o + 5] / ql, w: a[o + 6] / ql }, true);
    c.body.setLinvel(vec(a[o + 7], a[o + 8], a[o + 9]), true);
    c.body.setAngvel(vec(a[o + 10], a[o + 11], a[o + 12]), true);
    Object.assign(c.state, {
      steer: a[o + 13], gear: a[o + 14], shift: a[o + 15], rpm: a[o + 16], nitro: a[o + 17], boosting: a[o + 18],
      drift: a[o + 19], slide: a[o + 20], air: a[o + 21], draft: a[o + 22], surge: a[o + 28], item: a[o + 29], launch: a[o + 30],
      spin: a[o + 31], out: a[o + 32], rest: a[o + 33], guard: a[o + 34], gift: a[o + 35],
    });
    Object.assign(c.progress, { lap: a[o + 23], next: a[o + 24], finish: a[o + 25], stuck: a[o + 26], cooldown: a[o + 27] });
  }
  dispose() { this.world.free(); this.cars.length = 0; }
}
