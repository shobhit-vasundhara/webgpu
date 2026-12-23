import type { RigidBody } from '@dimforge/rapier3d-compat';
import { BODY, type TunedSpec } from './cars';
import { DT, GRAVITY } from './constants';
import { F_ANALOG, F_HANDBRAKE, F_MANUAL, F_NITRO, F_SHIFT_DOWN, F_SHIFT_UP, F_SPIN, type DriverInput } from './input';
import { add, approach, clamp, clamp01, cross, dot, lerp, rotate, vec, type Vec3 } from './math';
import { newSurface, type Track } from './track';

/** Simulation state outside the rigid body. Everything that influences future ticks must live here. */
export interface VehicleState {
  steer: number; // smoothed driver input, -1..1
  gear: number; // -1 reverse, 1..7
  shift: number; // seconds of torque cut left
  rpm: number;
  nitro: number; // 0..1
  boosting: number; // 0 or 1
  drift: number; // direction of the active drift: -1, 0, 1
  slide: number; // 0..1, smoothed rear grip release
  air: number; // seconds since last ground contact
  draft: number; // 0..1 slipstream
  surge: number; // seconds of boost-pad thrust left
  item: number; // item group last used, -1 once well past it
  hint: number; // nearest track sample
  spin: number; // seconds left of a full-turn spin, signed by direction (+ left), 0 when not spinning
  out: number; // 1 while that spin is a knockout dealt by a rival
  rest: number; // seconds until the player may spin again
  gift: number; // seconds until a spin pays a free boost again; the boost itself runs while this is above GIFT_REST
  guard: number; // seconds during which no rival's spin can knock this car out again
  launch: number; // seconds the throttle has been held on the grid, judged when the lights go out
}
export const newVehicleState = (): VehicleState => ({
  steer: 0, gear: 1, shift: 0, rpm: 900, nitro: 0.35, boosting: 0, drift: 0, slide: 0, air: 0, draft: 0, surge: 0, item: -1, hint: -1, spin: 0, out: 0, rest: 0, gift: 0, guard: 0, launch: 0,
});

/** Read-only output for visuals and sound. Never feeds back into the simulation. */
export interface Telemetry {
  speed: number; slipAngle: number; steerAngle: number; throttle: number; brake: number;
  compression: [number, number, number, number];
  contact: [boolean, boolean, boolean, boolean];
  wheelSpeed: [number, number, number, number]; // rad/s
  slip: [number, number, number, number]; // 0..1 sliding intensity
  rough: number; scrape: number; impact: number; lateral: number; offTrack: boolean;
  /** Road under the car's centre: -1 the main road, else the shortcut's number. */
  road: number;
  contactPoint: Vec3;
  /** In a full-turn spin. Speed is then measured along the path, and the slip angle reads 0. */
  spin: boolean;
  /** Reward earned this tick: 0 none, BONUS_LAUNCH or BONUS_SHIFT. */
  bonus: number;
}
export const BONUS_LAUNCH = 1, BONUS_SHIFT = 2;
/** Throttle first pressed this close to the green light, and still held, gives a launch surge. */
export const LAUNCH_WINDOW = 1.0;
/** Upshifts in a manual gearbox inside this rev band are clean: no torque cut and a short surge. */
export const SHIFT_BAND = [0.88, 1.0] as const;
export const newTelemetry = (): Telemetry => ({
  speed: 0, slipAngle: 0, steerAngle: 0, throttle: 0, brake: 0,
  compression: [0, 0, 0, 0], contact: [true, true, true, true], wheelSpeed: [0, 0, 0, 0], slip: [0, 0, 0, 0],
  rough: 0, scrape: 0, impact: 0, lateral: 0, offTrack: false, road: -1, contactPoint: vec(), spin: false, bonus: 0,
});

export const IDLE_RPM = 900, REDLINE = 8200;
const SPRING_HZ = 2.7, TRAVEL = 0.17, REST = 0.14;
const MAX_STEER = 0.58; // rad
// Arcade handling, judged with tools/human-lab.ts.
/** Cornering grip on top of a car's own figure. A big-winged car already turns hard at speed and tips over with more. */
const CORNER_GRIP = 1.5, CORNER_GRIP_WINGED = 1.1;
/** How fast a held key winds the steering in, per second, at walking pace and at 230 km/h: full lock in about a tenth of a
 *  second. Slower than this, a player has to press well before the bend, which reads as a car that will not turn. */
const KEY_WIND = [12.5, 10] as const;
/** How quickly the body takes up the turn the wheels ask for, per second, in town and at speed. */
const TURN_IN = [8, 14] as const;
/** Braking, m/s² at full pedal before the tyres' limit: arcade-strong, so a late brake still makes the corner. */
const BRAKE = 27;
/** How firmly the body settles onto its path once the steering is released, per second. */
const RELEASE = 14;
/** Share of the speed a real tyre would scrub off in a bend that the player gets back on the throttle. */
const KEEP_SPEED = 0.4;
/** How much of the load moved by braking, power and cornering is left out of side grip: 0 all of it counts, 1 none. */
const LOAD_EVEN = 0.7;
/** A player's spin: one full turn. A knockout: two, and it takes longer. Seconds. */
export const SPIN_TIME = 0.9, OUT_TIME = 1.3;
/** Slowest speed a spin starts from, m/s, and the wait before the next one. */
const SPIN_SPEED = 12, SPIN_REST = 0.6;
/** Speed into the road, m/s, from which a touch of the car's floor counts as a landing rather than a brush. */
const LANDING = 0.5;
/** A spin fires the nitro for this long at no cost, then needs a while before the next one pays, or spinning on the spot
 *  after spinning would be endless nitro. Seconds. */
export const GIFT_TIME = 2, GIFT_REST = 3;
/** A car that was knocked out is left alone for this long afterwards. */
const OUT_GUARD = 2.5;
/** A slide at full lock turns this much tighter than gripping through the bend: what a drift is for. */
const DRIFT_TURN = 1.1;
/** With the drift button held and no steering, the slide carries on round a wide arc: this share of its tightest. */
const DRIFT_ARC = 0.4;
/** Tightest radius of a slide, metres: about that of the sharpest corners, so full lock follows one instead of diving inside. */
const DRIFT_RADIUS = 30;
const WHEELS = [
  { x: BODY.wheelX, z: BODY.frontZ, front: true }, { x: -BODY.wheelX, z: BODY.frontZ, front: true },
  { x: BODY.wheelX, z: BODY.rearZ, front: false }, { x: -BODY.wheelX, z: BODY.rearZ, front: false },
].map((w) => ({ ...w, z: w.z - BODY.comZ }));
const corners = new Map<string, Vec3[]>();
function cornersOf({ id, hull: h }: TunedSpec) {
  let c = corners.get(id);
  if (!c) corners.set(id, (c = [vec(h.halfWidth, 0, h.front - 0.25 - BODY.comZ), vec(-h.halfWidth, 0, h.front - 0.25 - BODY.comZ), vec(h.halfWidth, 0, -h.rear + 0.1 - BODY.comZ), vec(-h.halfWidth, 0, -h.rear + 0.1 - BODY.comZ)]));
  return c;
}
const WHEELBASE = BODY.frontZ - BODY.rearZ;

/** Torque multiplier over the rev range: strong midrange, soft fall-off before the limiter. */
export function torqueCurve(rpm: number) {
  const r = rpm / REDLINE;
  if (r > 1.02) return 0;
  return clamp(0.55 + 1.35 * r - 1.0 * r * r, 0, 1);
}
/** Normalised lateral tyre force against slip angle: peak near 8 degrees, about 85 % when fully sliding. */
export function tyreCurve(alpha: number) { return Math.sin(1.38 * Math.atan(10.5 * alpha)); }

export function inertia(mass: number): Vec3 {
  // Box approximation, with yaw inertia reduced for quicker turn-in.
  return vec((mass * (4.3 ** 2 + 1.1 ** 2)) / 12, (mass * (4.3 ** 2 + 2.1 ** 2)) / 14, (mass * (2.1 ** 2 + 1.1 ** 2)) / 12);
}

const surf = newSurface();
/** Contact begins this far before the barrier, so a car leaning on it stays in touch instead of tapping it. */
const SKIN = 0.03;
/** How a car that meets a barrier nose-in is turned to run along it: per second of the angle left, and at most rad/s. */
const WALL_ALIGN = 5, WALL_YAW = 2.4;

/** Counts a timer down one tick. The last half tick counts as none: a snapshot rounds timers to 32 bits, and a rewound race
 *  must still end them on the same tick. */
const run = (t: number) => (t > DT * 1.5 ? t - DT : 0);

/** Turn that lines a car's nose up with a barrier, radians, + to the left; `ax`, `az` point to the left of the road. Down the
 *  road, unless the car clearly faces back up it. Everything that settles a car on a wall must ask this: when two parts of
 *  it disagreed about a car that was nearly square to the wall, they swung the nose left and right for ever. */
function alignTurn(f: Vec3, ax: number, az: number) {
  const back = f.z * ax - f.x * az < -0.35 ? -1 : 1, tx = -az * back, tz = ax * back;
  return { turn: Math.atan2(f.z * tx - f.x * tz, f.x * tx + f.z * tz), back };
}

export function stepVehicle(body: RigidBody, st: VehicleState, spec: TunedSpec, input: DriverInput, track: Track, tel: Telemetry, locked: boolean) {
  const m = spec.mass, I = inertia(m);
  const p = body.translation(), q = body.rotation();
  let v: Vec3 = body.linvel(), w: Vec3 = body.angvel();
  const fwd = rotate(q, vec(0, 0, 1)), left = rotate(q, vec(1, 0, 0)), up = rotate(q, vec(0, 1, 0));
  const vLong = dot(v, fwd), vLat = dot(v, left), speed = Math.hypot(vLong, vLat);
  const F = vec(), T = vec(); // accumulated force and torque about the centre of mass
  const push = (f: Vec3, r: Vec3) => {
    F.x += f.x; F.y += f.y; F.z += f.z;
    const t = cross(r, f); T.x += t.x; T.y += t.y; T.z += t.z;
  };

  // --- Driver intent -------------------------------------------------------
  let throttle = input.throttle, brake = input.brake;
  st.rest = run(st.rest); st.guard = run(st.guard); st.gift = run(st.gift);
  if (input.flags & F_SPIN && !locked && !st.spin && !st.rest && vLong > SPIN_SPEED && up.y > 0.6) {
    st.spin = (Math.sign(input.steer) || st.drift || 1) * SPIN_TIME;
    if (!st.gift) st.gift = GIFT_TIME + GIFT_REST;
  }
  // In a spin the body turns freely on its path: the tyres let go, steering still bends the path, and speed is kept.
  const spinning = st.spin !== 0, out = spinning && st.out > 0, pace = spinning ? speed : vLong;
  if (out) { throttle = 0; brake = 0; }
  const handbrake = !spinning && (input.flags & F_HANDBRAKE) !== 0 || locked;
  if (spinning) st.gear = Math.max(1, st.gear);
  else if (st.gear < 0) { const t = throttle; throttle = brake; brake = t; }
  if (!spinning && vLong < 1.2 && input.brake > 0.1 && input.throttle < 0.1 && !locked) st.gear = -1;
  else if (st.gear < 0 && vLong > -1.5 && (input.throttle > 0.1 || input.brake < 0.05)) st.gear = 1;

  const analog = (input.flags & F_ANALOG) !== 0;
  // Winding into a turn ramps in smoothly and grows slower with speed, so the car leans into a bend instead of snapping
  // to full lock. Letting go or countersteering is quicker, or a late key-up would carry the car on into a weave. A stick or wheel is already metered by the driver's hand, so
  // it only gets a light filter against jitter.
  const reversing = input.steer * st.steer < 0 || Math.abs(input.steer) < Math.abs(st.steer);
  const wind = analog ? lerp(24, 18, clamp01(speed / 65)) : lerp(KEY_WIND[0], KEY_WIND[1], clamp01(speed / 65)) * (spec.steerResponse ?? 1);
  st.steer = approach(st.steer, input.steer, DT * (reversing ? 14 * (spec.steerReturn ?? 1) : wind));
  tel.bonus = 0;

  // --- Ground under the car ------------------------------------------------
  track.surface(p.x, p.z, st.hint, surf);
  st.hint = surf.index;
  const gripHere = surf.grip, here = { lateral: surf.lateral, wall: surf.wall, ax: surf.ax, az: surf.az, road: surf.road, bend: surf.road < 0 ? track.curvature[surf.index] : 0 };
  tel.lateral = surf.lateral; tel.road = surf.road;
  const n0 = vec(surf.nx, surf.ny, surf.nz), surfY = surf.height;

  // --- Drift state ---------------------------------------------------------
  const beta = Math.atan2(-vLat, Math.max(Math.abs(vLong), 2)); // + when the nose points left of travel
  // Sliding into the barrier on the side being steered to: no slide there, the car runs along the wall instead.
  const swung = Math.min(1, Math.abs(beta)), side = spec.hull.halfWidth * Math.cos(swung) + spec.hull.front * Math.sin(swung);
  const walled = (d: number, room = 0.5) => d * here.lateral > 0 && Math.abs(here.lateral) > here.wall - side - room;
  if (spinning) st.drift = 0;
  else if (!st.drift) {
    // Handbrake kicks the tail out on command; easing off the throttle or just carrying too much
    // speed into a bend lets the rear step out on its own, same as a real lift-off or power slide.
    // Brake drift: a stab of the brake while staying on the throttle into a bend at speed. Both pedals at
    // once never happens by accident, so it cannot surprise a driver who is simply braking for a corner.
    const feint = throttle > 0.5 && brake > 0.3 && Math.abs(st.steer) > 0.4 && speed > 18;
    const kicked = (handbrake && Math.abs(st.steer) > 0.25) || feint;
    // Needs real steering input committed into the slide, not just zero steer "agreeing" with it -
    // otherwise plain straight-line instability (hard braking, a bump) silently started a drift.
    // The threshold sits well past the tyre's own peak-grip angle (8 deg, see tyreCurve): a tight,
    // grip-limited corner already runs a natural slip close to that peak, and triggering off it would
    // escalate ordinary hard cornering into a much wider involuntary drift the driver never asked for.
    // Raised from 15 to 22 degrees with the stability control below: hard cornering on a keyboard brushes 15 now and
    // then, and an unasked-for slide mid-bend is exactly what makes a car feel like it can't be turned cleanly.
    // Not while braking: a player braking into a bend wants to slow and turn, and the stability control below
    // handles any swing. Deliberate brake drifts go through the brake-and-throttle feint or the handbrake.
    // Nor right after bouncing off a barrier, which throws the tail out without the driver asking for anything.
    const natural = Math.abs(beta) > 0.38 && Math.abs(st.steer) > 0.15 && Math.sign(beta) === Math.sign(st.steer) && brake < 0.3;
    if (!locked && speed > 12 && st.air < 0.1 && (kicked || (natural && !walled(st.steer, 2))) && !walled(st.steer)) st.drift = Math.sign(st.steer);
  } else {
    const counter = st.steer * st.drift;
    // The drift button holds the slide for as long as it is down: steering in tightens it, letting go of the steering
    // leaves a wide arc, steering out straightens the car and then swings it into a slide the other way. With the button
    // up, steering in on the throttle keeps the slide going, and opposite lock or no steering always gathers the car up.
    if (speed < 9 || vLong < 0 || st.air > 0.5 || walled(st.drift)) st.drift = 0;
    else if (handbrake) { if (counter < -0.55 && beta * st.drift < 0.08) st.drift = -st.drift; }
    else if (counter < -0.55 || (throttle < 0.1 && (counter < 0.2 || Math.abs(beta) < 0.2)) || (counter < 0.12 && Math.abs(beta) < 0.16)) st.drift = 0;
  }
  st.slide = approach(st.slide, st.drift ? 1 : 0, DT * (st.drift ? 7 : walled(st.steer) ? 9 : 2.6));

  // --- Engine and gearbox --------------------------------------------------
  const ratio = (st.gear < 0 ? 3.2 : spec.gears[st.gear - 1]) * spec.finalDrive;
  const wheelRpm = Math.abs(pace) / BODY.wheelRadius * ratio * 9.549;
  const launch = IDLE_RPM + throttle * 3600;
  const targetRpm = locked ? IDLE_RPM + throttle * 5200 : Math.max(wheelRpm, speed < 14 ? launch : IDLE_RPM) + st.slide * 1300 * throttle;
  st.rpm = lerp(st.rpm, Math.min(targetRpm, REDLINE * 1.03), 0.28);
  st.shift = Math.max(0, st.shift - DT);
  const down = st.gear > 1 ? wheelRpm * (spec.gears[st.gear - 2] / spec.gears[st.gear - 1]) : Infinity;
  if ((input.flags & F_MANUAL) !== 0) {
    if (st.gear > 0 && !locked) {
      if (input.flags & F_SHIFT_UP && st.gear < spec.gears.length) {
        const clean = throttle > 0.5 && wheelRpm >= REDLINE * SHIFT_BAND[0] && wheelRpm <= REDLINE * SHIFT_BAND[1];
        st.gear++; st.shift = clean ? 0 : 0.11;
        if (clean) { st.surge = Math.max(st.surge, 0.08); tel.bonus = BONUS_SHIFT; }
      } else if (input.flags & F_SHIFT_DOWN && st.gear > 1 && down < REDLINE * 1.04) { st.gear--; st.shift = 0.08; } // refuses a shift that would over-rev
      else if (pace < 3 && st.gear > 1) st.gear = 1; // rolled to a stop: pull away in first
    }
  } else if (st.gear > 0 && !st.shift && !locked) {
    if (wheelRpm > REDLINE * 0.93 && st.gear < spec.gears.length) { st.gear++; st.shift = 0.11; }
    else if (down < REDLINE * (throttle > 0.6 ? 0.76 : 0.62)) { st.gear--; st.shift = 0.08; }
  }
  // Launch: judged on the first tick after the lights go out.
  if (locked) st.launch = throttle > 0.5 ? st.launch + DT : 0;
  else if (st.launch > 0) {
    if (st.launch <= LAUNCH_WINDOW + DT && throttle > 0.5) { st.surge = Math.max(st.surge, 0.3); tel.bonus = BONUS_LAUNCH; }
    st.launch = 0;
  }
  // No torque cut in a slide: each gear change used to jerk the nose round in the middle of a drift.
  let drive = (st.shift && st.slide < 0.3) || locked ? 0 : (throttle * spec.torque * torqueCurve(Math.max(wheelRpm, 2600)) * ratio * 0.92) / BODY.wheelRadius;
  drive *= clamp01((spec.cap - vLong) / 2.5); // governor
  if (st.gear < 0) drive = vLong > -13 ? -throttle * 7500 : 0;

  // --- Nitro ---------------------------------------------------------------
  const wantBoost = (input.flags & F_NITRO) !== 0 && !locked && !out && st.gear > 0;
  // The boost a spin pays. Braking holds it back: the driver's foot always wins.
  const free = st.gift > GIFT_REST + DT / 2 && !locked && !out && st.gear > 0 && brake < 0.3;
  st.boosting = free || (wantBoost && st.nitro > (st.boosting ? 0 : 0.06)) ? 1 : 0;
  if (st.boosting && !free) st.nitro = Math.max(0, st.nitro - DT / spec.nitroBurn);
  else if (!locked) st.nitro = Math.min(1, st.nitro + DT * (0.028 + 0.17 * st.slide * clamp01(Math.abs(beta) * 3) + 0.1 * st.draft));

  // --- Steering ------------------------------------------------------------
  // Downforce adds grip, capped at 0.8 g: past that the tyres' side force outweighs the car and tips it over in a fast
  // slide or off a wall. Only cars with big wings at very high speed reach the cap.
  const aero = Math.min(spec.downforce * speed * speed, m * GRAVITY * 0.8);
  const g = GRAVITY + aero / m;
  const grip = lerp(CORNER_GRIP, CORNER_GRIP_WINGED, clamp01((spec.downforce - 3) / 4));
  const gripAccel = spec.gripFront * grip * g * gripHere;
  const share = spec.steerAngle ?? 1, asked = gripAccel * share; // the hardest turn full steering asks for
  const limit = Math.min(MAX_STEER, Math.atan((WHEELBASE * asked) / Math.max(speed * speed, 20)) + 0.1 * share);
  let wheelAngle = st.steer * limit;
  // Against a barrier (lean, 0..1) the car settles along it: steering further in does nothing, the tyres stop pushing, and
  // the nose is eased parallel below. Otherwise tyres and wall fight each other and the car shakes left and right. Judged
  // from where the car is, not from the last contact, so a replayed tick gives the same answer. Not at a shortcut's mouth.
  let lean = 0, along = 0, facing = 1;
  const toWall = Math.sign(here.lateral) || 1, open = here.road < 0 ? (toWall > 0 ? track.gapL : track.gapR) : null;
  // At any angle and down to walking pace: a car that has just hit hard and lost its speed needs it most.
  if (!spinning && speed > 1 && vLong > 0 && st.steer * toWall > -0.3 && !(open && (open[st.hint] || open[(st.hint + 3) % track.count] || open[(st.hint + 6) % track.count]))) {
    const out = clamp((fwd.x * here.ax + fwd.z * here.az) * toWall, -1, 1); // above 0 the nose points at the wall
    const reach = Math.abs(here.lateral) + spec.hull.halfWidth * Math.sqrt(1 - out * out) + (out > 0 ? spec.hull.front : spec.hull.rear) * Math.abs(out);
    if (out > -0.02) { lean = clamp01((reach - here.wall + 0.5) / 0.4); const a = alignTurn(fwd, here.ax, here.az); along = a.turn; facing = a.back; }
    if (wheelAngle * toWall > 0) wheelAngle *= 1 - lean;
  }
  // In a slide the front wheels point along the direction of travel, as a good driver would hold them.
  // Right at the kick, the slip angle (beta) has not built up yet, so the formula leans on direct steering
  // instead - without this the car would briefly go near-straight no matter how hard the wheel is turned,
  // which also stalls beta from ever developing: steering must lead the slide into existing, not follow it.
  if (st.slide > 0 && !lean) wheelAngle = lerp(wheelAngle, clamp(-beta + st.steer * lerp(0.7, 0.2, st.slide), -MAX_STEER, MAX_STEER), st.slide);
  if (spinning) wheelAngle = 0;
  tel.steerAngle = wheelAngle;

  // --- Wheels --------------------------------------------------------------
  const k = (m / 4) * (2 * Math.PI * SPRING_HZ) ** 2, c = 2 * 0.62 * Math.sqrt((k * m) / 4);
  const sag = (m * GRAVITY) / 4 / k;
  const anchorY = BODY.wheelRadius - BODY.comHeight + REST - sag;
  const loads = [0, 0, 0, 0], comps = [0, 0, 0, 0];
  const staticLoad = (m * g) / 4;
  const rs: Vec3[] = [];
  let grounded = 0;
  for (let i = 0; i < 4; i++) {
    const wheel = WHEELS[i];
    const r = rotate(q, vec(wheel.x, anchorY, wheel.z));
    rs.push(r);
    const ax = p.x + r.x, ay = p.y + r.y, az = p.z + r.z;
    track.surface(ax, az, st.hint, surf);
    // Ray along -up against the local tangent plane.
    const denom = Math.max(0.3, up.x * surf.nx + up.y * surf.ny + up.z * surf.nz);
    let dist = ((ay - surf.height) * surf.ny) / denom;
    if (surf.rough > 0 && speed > 2) dist -= surf.rough * 0.016 * Math.sin(ax * 2.7 + az * 3.1) * Math.sin(az * 1.9 - ax * 1.3);
    const comp = BODY.wheelRadius + REST - dist;
    comps[i] = clamp(comp, 0, TRAVEL + REST);
    const contact = comp > 0 && up.y > 0.1;
    tel.contact[i] = contact;
    if (!contact) continue;
    grounded++;
    const pv = add(v, cross(w, r));
    const closing = -(pv.x * surf.nx + pv.y * surf.ny + pv.z * surf.nz);
    let N = k * comp + c * closing;
    if (comp > TRAVEL) N += (comp - TRAVEL) * k * 5 + Math.max(0, closing) * c * 1.5; // bump stop
    loads[i] = clamp(N, 0, m * 60);
  }
  for (const [a, b] of [[0, 1], [2, 3]]) { // anti-roll bars
    if (!loads[a] || !loads[b]) continue;
    const d = clamp((comps[a] - comps[b]) * k * 0.45, -loads[b], loads[a]);
    loads[a] += d; loads[b] = Math.max(0, loads[b] - d);
  }
  const cs = Math.cos(wheelAngle), sn = Math.sin(wheelAngle);
  // Downforce presses the body onto its wheels, which is where the extra grip comes from.
  if (grounded >= 2) { F.x -= n0.x * aero; F.y -= n0.y * aero; F.z -= n0.z * aero; }
  let rough = 0, scrubbed = 0; // power the tyres take out of the car by turning it
  for (let i = 0; i < 4; i++) {
    const wheel = WHEELS[i], N = loads[i];
    tel.compression[i] = comps[i] - sag;
    const r = rs[i];
    let sliding = 0, spin = vLong;
    if (N > 0) {
      track.surface(p.x + r.x, p.z + r.z, st.hint, surf);
      rough = Math.max(rough, surf.rough);
      const n = vec(surf.nx, surf.ny, surf.nz);
      push(vec(n.x * N, n.y * N, n.z * N), r);
      if (spinning) { tel.slip[i] = 1; tel.wheelSpeed[i] = (wheel.front ? 0.4 : 1) * speed / BODY.wheelRadius; continue; }
      // Contact frame.
      const dir = wheel.front ? add(vec(fwd.x * cs, fwd.y * cs, fwd.z * cs), left, sn) : fwd;
      const side0 = cross(n, dir), sl = Math.hypot(side0.x, side0.y, side0.z) || 1;
      const side = vec(side0.x / sl, side0.y / sl, side0.z / sl), fd = cross(side, n);
      const foot = vec(r.x - up.x * (anchorY + BODY.comHeight), r.y - up.y * (anchorY + BODY.comHeight), r.z - up.z * (anchorY + BODY.comHeight));
      const pv = add(v, cross(w, foot));
      const a = dot(pv, fd), b = dot(pv, side);
      spin = a;

      const rearSlide = wheel.front ? 0 : st.slide;
      const mu = (wheel.front ? spec.gripFront : spec.gripRear) * grip * surf.grip;
      const load = N;
      const cap = mu * load;
      // Longitudinal: engine, brakes, rolling resistance.
      let fx = (drive * (wheel.front ? spec.driveFront : 1 - spec.driveFront)) / 2;
      // Rear brakes stop short of the tyre's limit so it keeps side grip: a hard stop while turning would otherwise
      // leave the tail with nothing to hold it, and the car swaps ends instead of slowing (arcade brake balance).
      const brakeF = locked ? cap : Math.min(brake * m * BRAKE * (spec.brakes ?? 1) * (wheel.front ? 0.31 : 0.19), wheel.front ? Infinity : cap * 0.55);
      const resist = brakeF + (handbrake && !wheel.front ? cap * 0.35 * (st.drift ? 1 - throttle : 1) : 0) + m * 0.05 + (throttle < 0.05 ? m * 0.28 : 0) + surf.rough * m * 0.3;
      fx -= clamp((a * m) / 4 / DT * 0.8, -resist, resist);
      const fxMax = cap * 0.94; // traction control and ABS
      sliding = clamp01(Math.abs(fx) / fxMax - 0.85) * 0.8;
      fx = clamp(fx, -fxMax, fxMax);
      // Lateral: slip-angle curve inside the friction circle, with a stiction clamp at walking pace.
      const alpha = Math.atan2(b, Math.max(Math.abs(a), 2.5));
      // Side grip follows the load on the tyre only in part. Fully, the nose dive of every brake piled grip on the front and
      // took it off the rear, and a tap of the brake swung the car round much further than the same tap off it.
      let fy = -tyreCurve(alpha) * mu * lerp(load, staticLoad, LOAD_EVEN);
      // While drifting, steering meters how hard the tyres pull the car around the bend.
      fy *= lerp(1, 0.82 + 0.2 * clamp(st.steer * st.drift, -1, 1), st.slide);
      // Friction circle, softened: full braking or drive still leaves most of the side grip, so a player can brake
      // into a bend without the car washing out or spinning. Only half the penalty a real tyre would take.
      const room = Math.sqrt(Math.max(0.12, 1 - (fx / cap) ** 2 * 0.5 * (1 - 0.6 * rearSlide)));
      fy *= room * (1 - 0.7 * lean);
      const stop = (Math.abs(b) * m) / 4 / DT * 0.7;
      fy = clamp(fy, -stop, stop);
      sliding = Math.max(sliding, clamp01((Math.abs(alpha) - 0.15) * 4.5) * clamp01(speed / 8));
      if (handbrake && !wheel.front && !locked && !(st.drift && throttle > 0.3)) spin *= 0.15;
      // On the power in a slide the driven wheels turn faster than the road goes by. For show and sound only: the force
      // of it is already in the slide model.
      else if (!wheel.front && st.drift) spin = lerp(spin, speed * (1 + 0.45 * throttle), st.slide);
      if (!wheel.front && drive > fxMax * 1.6 && speed < 16) { spin += 14 * throttle; sliding = Math.max(sliding, 0.7); }
      // Lift the lateral force toward the centre of mass to limit roll (arcade roll centre).
      const high = add(foot, up, BODY.comHeight * 0.62);
      push(vec(fd.x * fx, fd.y * fx, fd.z * fx), foot);
      push(vec(side.x * fy, side.y * fy, side.z * fy), high);
      scrubbed += Math.max(0, -(side.x * v.x + side.z * v.z) * fy);
    }
    tel.slip[i] = sliding;
    tel.wheelSpeed[i] = spin / BODY.wheelRadius;
  }
  tel.rough = rough * clamp01(speed / 15);

  // --- Whole-car forces ----------------------------------------------------
  const dragK = spec.drag * (1 - 0.35 * st.draft);
  const vl = Math.hypot(v.x, v.y, v.z);
  const way = spinning && speed > 1 ? vec(v.x / vl, v.y / vl, v.z / vl) : fwd; // where pushes act: along the path in a spin
  // Settles back to the governed speed after a boost or a long descent.
  if (pace > spec.cap && !st.boosting && !st.surge) { const a = m * Math.min(7, (pace - spec.cap) * 0.9); F.x -= way.x * a; F.y -= way.y * a; F.z -= way.z * a; }
  F.x -= v.x * vl * dragK; F.y -= v.y * vl * dragK * 0.3; F.z -= v.z * vl * dragK;
  if (st.surge > 0) {
    st.surge = Math.max(0, st.surge - DT);
    const a = m * 17 * clamp01((spec.nitroCap - pace) / 8);
    F.x += way.x * a; F.y += way.y * a; F.z += way.z * a;
  }
  if (st.boosting) {
    const a = m * spec.nitroThrust * clamp01((spec.nitroCap - pace) / 8);
    F.x += way.x * a; F.y += way.y * a; F.z += way.z * a;
  }
  // Slide path, set by the steering alone: holding the turn bends it as tight as the tyres could at best, so a drift
  // holds the same line as gripping through the bend; easing off widens it, letting go runs straight and countersteer pushes it wide. Keeps answering to the
  // keys while a finished slide fades, or the tyres would drag the car on toward the inside after the key is released.
  // Nothing here may look at the road ahead: the player does all of the driving.
  const hold = st.steer * st.drift, held = handbrake && st.drift !== 0 && !locked;
  let turn = 0; // sideways acceleration asked for, + to the car's left
  if (!spinning && st.slide > 0.02 && grounded >= 2 && speed > 8 && vLong > 0) {
    const hv = Math.hypot(v.x, v.z) || 1, ux = v.x / hv, uz = v.z / hv;
    const bend = held ? st.drift * (hold >= 0 ? lerp(DRIFT_ARC, 1, hold) : lerp(DRIFT_ARC, -0.5, -hold)) : st.steer, most = gripAccel * lerp(1, DRIFT_TURN, Math.abs(st.drift));
    turn = bend * Math.min(most, (speed * speed) / lerp(13, DRIFT_RADIUS, Math.abs(st.drift)));
    const have = (F.x * uz - F.z * ux) / m, push = clamp(turn - have, -most, most) * st.slide * (1 - lean), scrub = clamp01(hold) * st.slide;
    F.x += m * (push * uz - scrub * ux); F.z += m * (-push * ux - scrub * uz);
  }
  if (scrubbed > 0 && speed > 10 && !st.drift) {
    const a = (scrubbed / (v.x * v.x + v.z * v.z)) * KEEP_SPEED * throttle * (1 - brake) * clamp01((spec.cap - speed) / 4);
    F.x += v.x * a; F.z += v.z * a;
  }
  if (spinning) {
    const hv = Math.hypot(v.x, v.z) || 1, ux = v.x / hv, uz = v.z / hv;
    turn = grounded >= 2 && !out ? st.steer * Math.min(gripAccel * 0.9, (speed * speed) / 13) : 0;
    const slow = grounded >= 2 && speed > 8 ? (out ? 12 : brake * 12) : 0;
    F.x += m * (turn * uz - slow * ux); F.z += m * (-turn * ux - slow * uz);
    // The nose follows a smooth curve round to where it started, measured from the path, so every spin ends straight.
    const dir = Math.sign(st.spin), total = out ? OUT_TIME : SPIN_TIME, round = dir * Math.PI * (out ? 4 : 2);
    const rest = run(Math.abs(st.spin)), u = 1 - rest / total;
    const angle = round * u * u * u * (10 - 15 * u + 6 * u * u), rate = (round * 30 * u * u * (1 - u) * (1 - u)) / total; // starts and ends without a jerk
    const off = angle - Math.atan2(-vLat, vLong), err = Math.atan2(Math.sin(off), Math.cos(off));
    const t = (rate + turn / Math.max(speed, 12) + err * 12 - dot(w, up)) * 30 * I.y;
    T.x += up.x * t; T.y += up.y * t; T.z += up.z * t;
    if (grounded < 2) { const lvl = cross(up, n0); T.x += I.x * (lvl.x * 9 - w.x * 2.2); T.z += I.z * (lvl.z * 9 - w.z * 2.2); st.air += DT; } else st.air = 0;
    st.spin = dir * rest;
    if (!rest) { st.spin = 0; if (out) st.guard = OUT_GUARD; st.out = 0; st.rest = SPIN_REST; }
  } else if (grounded >= 2) {
    // Yaw assistance: damps spins in grip, holds the requested angle in a drift.
    const r = dot(w, up);
    let want: number, gain: number, steady = 0;
    if (st.drift) {
      // Steering asks for the angle, down to none with the key released, and the throttle holds it there: full power
      // keeps the tail wide, a lighter foot narrows the slide, lifting off tucks it in.
      const power = handbrake ? 1.12 : lerp(0.3, 1.08, throttle);
      const share = held ? (hold >= 0 ? 0.65 + 0.35 * hold : 0.65 + 0.9 * hold) : clamp01(hold * 1.5) * clamp(0.62 + 0.38 * hold, 0, 1);
      const target = st.drift * spec.driftAngle * share * power;
      // The car's weight takes time to come back: slower to straighten than to swing out.
      want = turn / Math.max(speed, 12) + (target - beta) * (target * beta >= 0 && Math.abs(target) < Math.abs(beta) && hold > -0.3 ? 2.6 : 5); gain = lerp(3.2, 18, st.slide); // ramps in with st.slide, not a snap on entry
    } else {
      want = clamp((vLong * Math.tan(wheelAngle)) / WHEELBASE, -asked / Math.max(speed, 6), asked / Math.max(speed, 6));
      // Firmer at speed: a key tap at 200 km/h used to swing the nose to a yaw rate five times what the tyres could
      // turn the car at, so the body weaved left and right of its path. Settling the yaw onto the path makes a tap a
      // clean lane change instead of a wobble.
      gain = lerp(lerp(TURN_IN[0], TURN_IN[1], clamp01((speed - 15) / 35)), 6, st.slide);
      // Steering released: the nose falls back in line with the car's path at once. Left to the tyres it carried on
      // turning after the key came up, which sent every correction too far and the car weaving into the wall.
      const free = clamp01(1 - Math.abs(input.steer) * 4) * clamp01((speed - 12) / 12);
      want -= beta * RELEASE * free; gain = lerp(gain, 11, free);
      // Braking lifts the rear and hands the front more bite than the car can use, which used to swing the tail round on
      // its own. Holding the yaw firmly to what the wheel asks for keeps a braked corner a corner.
      // Only the authority rises, never the gain: a firmer gain made the same key tap turn the car half as far again
      // under braking as off it, so a turn could not be judged.
      steady = clamp01(brake * 1.5) * clamp01((speed - 8) / 10);
      // Stability control outside a drift: once the tail swings past about 10 degrees, steer the yaw back against
      // the slide, harder the further it goes. Snap oversteer from a lift, a brake or a quick left-right flick then
      // never turns into a spin; a deliberate drift (handbrake or brake tap) is a different state and is left alone.
      // Kicks in earlier the faster the car goes: at F1 speeds 10 degrees of slip is already most of a spin.
      const swing = clamp01((Math.abs(beta) - lerp(0.17, 0.085, clamp01((speed - 30) / 40))) * 5);
      if (swing > 0 && speed > 8) { want -= beta * 3.5 * swing; gain = Math.max(gain, lerp(3.2, 8, swing)); }
    }
    if (lean) { want = lerp(want, vLong * here.bend * facing + clamp(along * WALL_ALIGN, -WALL_YAW, WALL_YAW), lean); gain = lerp(gain, 10, lean); }
    // More authority at speed: a light, high-grip car could out-torque the old fixed limit and overshoot its yaw.
    const lim = Math.max(st.drift ? 26 : lerp(14, 28, clamp01((speed - 30) / 40)), lean * 36, steady * 50);
    const t = clamp((want - r) * gain, -lim, lim) * I.y * Math.max(lean * 0.6, Math.min(1, speed / 5));
    T.x += up.x * t; T.y += up.y * t; T.z += up.z * t;
    // Drifting should reward, not punish: a powered slide may only slow the car gently, and settles at a speed it can
    // keep up for as long as the player holds it. Lifting off or braking still sheds speed.
    if (st.drift && throttle > 0.2) {
      const hv = Math.hypot(v.x, v.z) || 1, along = (F.x * v.x + F.z * v.z) / (hv * m), loss = lerp(0.5, 4.5, clamp01((speed - 18) / 30));
      const a = clamp(-loss - along, 0, 30) * clamp01(st.slide * 3) * throttle * (1 - brake) * clamp01((spec.cap - speed) / 3) * m / hv;
      F.x += v.x * a; F.z += v.z * a;
    }
    if (st.air > 0.25) tel.impact = Math.max(tel.impact, clamp01(st.air * 0.9));
    st.air = 0;
  } else {
    st.air += DT;
    // Unsettled rather than jumping: a hop off a wall, or a road falling away at speed, used to leave the car floating with
    // no steering. Near the road and not thrown upward (a ramp does that), it is pressed back down onto its wheels.
    const gap = (p.y - surfY) * n0.y - BODY.comHeight, rise = dot(v, n0);
    if (gap < 0.7 && rise < 1.5) { const a = m * 18 * clamp01((rise + 4) / 3); F.x -= n0.x * a; F.y -= n0.y * a; F.z -= n0.z * a; }
    // Airborne: level out toward the road and stop tumbling.
    const lvl = cross(up, n0);
    T.x += I.x * (lvl.x * 9 - w.x * 2.2); T.y += I.y * (lvl.y * 9 - w.y * 3.5); T.z += I.z * (lvl.z * 9 - w.z * 2.2);
  }
  body.applyImpulse(vec(F.x * DT, F.y * DT, F.z * DT), true);
  body.applyTorqueImpulse(vec(T.x * DT, T.y * DT, T.z * DT), true);

  barriers(body, spec, st, track, tel, m);

  tel.spin = spinning;
  tel.speed = pace; tel.slipAngle = spinning ? 0 : beta; tel.throttle = throttle; tel.brake = st.gear < 0 ? input.throttle : brake;
}

/** Continuous barrier and underbody contact. Contact normals follow the spline, so the car slides along smoothly
 *  instead of catching on the joints of a segmented collision mesh. */
function barriers(body: RigidBody, spec: TunedSpec, st: VehicleState, track: Track, tel: Telemetry, m: number) {
  const q = body.rotation(), p = body.translation();
  let fixY = 0, deep = 0, nx = 0, nz = 0, rx = 0, rz = 0, cy = 0, ax = 0, az = 0;
  // Every corner answers to the road the car's centre is on. Judged corner by corner, a car that met the tip of the
  // fence between the road and a shortcut had its left side pushed one way and its right side the other, and stuck.
  const road = track.surface(p.x, p.z, st.hint, surf).road;
  for (const corner of cornersOf(spec)) {
    const r = rotate(q, corner), x = p.x + r.x, z = p.z + r.z;
    track.surface(x, z, st.hint, surf, road);
    // The floor of the car, which cushions hard landings a little above the road. How hard is judged against the road
    // itself: judged against level ground, every fast descent looked like a landing, and the car was kicked into the air
    // again and again, out of the driver's control.
    const low = surf.height - (p.y + r.y - 0.28);
    if (low > -0.1) {
      const v = add(body.linvel(), cross(body.angvel(), r)), closing = -(v.x * surf.nx + v.y * surf.ny + v.z * surf.nz), landing = closing > LANDING;
      fixY = Math.max(fixY, (landing ? low + 0.1 : low) * 0.5);
      if (landing) body.applyImpulseAtPoint(vec(0, closing * m * 0.2, 0), vec(x, p.y + r.y, z), true);
    }
    const depth = Math.abs(surf.lateral) - surf.wall;
    if (depth <= -SKIN || depth + SKIN <= deep) continue;
    // No barrier stands across a shortcut's mouth, so crossing that line is not a touch.
    if (depth <= 0 && surf.road < 0 && (surf.lateral > 0 ? track.gapL : track.gapR)[surf.index]) continue;
    // Deepest corner only: several corners each adding their own kick is what made a car rattle along a wall.
    const side = -Math.sign(surf.lateral);
    deep = depth + SKIN; nx = side * surf.ax; nz = side * surf.az; rx = r.x; rz = r.z; cy = p.y + r.y; ax = surf.ax; az = surf.az;
  }
  tel.scrape = deep > 0 ? 1 : 0;
  if (deep > 0) {
    tel.contactPoint.x = p.x + rx; tel.contactPoint.y = cy; tel.contactPoint.z = p.z + rz;
    const v = body.linvel(), w = body.angvel(), f = rotate(q, vec(0, 0, 1)), hv = Math.hypot(v.x, v.z);
    const into = -(v.x * nx + v.z * nz); // speed of the whole car into the wall
    const corner = into - w.y * (rz * nx - rx * nz); // and of the corner that touches
    let vx = v.x, vz = v.z, wy = w.y;
    // A spinning car brushes the wall with whichever end comes round: only the speed of the whole car counts as a hit.
    const hit = st.spin ? into : corner;
    if (hit > 0) tel.impact = Math.max(tel.impact, clamp01((hit - 1.5) / 16));
    if (into > 0) {
      // Take out the speed into the wall, a little back on a hard hit, and rub off some of the speed along it.
      const bounce = into > 5 ? 0.12 : 0, rub = Math.min(into * 0.1, hv * 0.15) / (hv || 1);
      vx += nx * into * (1 + bounce) - v.x * rub; vz += nz * into * (1 + bounce) - v.z * rub;
    }
    // Swing the nose to run along the wall, at a rate that eases off as it lines up, and never let it turn further in.
    // A steady slide: no kick, so no left-right shudder however long the player leans on the wall.
    const err = alignTurn(f, ax, az).turn;
    const nose = f.x * nx + f.z * nz; // below 0 the nose points into the wall
    // Gentler than it was (8 per second, up to 4 rad/s, half of it each tick): a hit at an angle used to whip the car
    // straight in a single jerk, which read as a bounce or a spin rather than a scrape.
    if (hv > 1 && nose < 0.02 && !st.spin) {
      wy = lerp(wy, clamp(err * WALL_ALIGN, -WALL_YAW, WALL_YAW), 0.3);
    }
    body.setLinvel(vec(vx, v.y, vz), true); body.setAngvel(vec(w.x, wy, w.z), true);
  }
  const out = Math.max(0, deep - SKIN);
  if (out || fixY) body.setTranslation(vec(p.x + nx * out, p.y + fixY, p.z + nz * out), true);
}
