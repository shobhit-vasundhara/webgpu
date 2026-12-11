import type { RigidBody } from '@dimforge/rapier3d-compat';
import { BODY, type TunedSpec } from './cars';
import { DT, GRAVITY } from './constants';
import { F_ANALOG, F_HANDBRAKE, F_MANUAL, F_NITRO, F_SHIFT_DOWN, F_SHIFT_UP, type DriverInput } from './input';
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
  launch: number; // seconds the throttle has been held on the grid, judged when the lights go out
}
export const newVehicleState = (): VehicleState => ({
  steer: 0, gear: 1, shift: 0, rpm: 900, nitro: 0.35, boosting: 0, drift: 0, slide: 0, air: 0, draft: 0, surge: 0, item: -1, hint: -1, launch: 0,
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
  rough: 0, scrape: 0, impact: 0, lateral: 0, offTrack: false, road: -1, contactPoint: vec(), bonus: 0,
});

export const IDLE_RPM = 900, REDLINE = 8200;
const SPRING_HZ = 2.7, TRAVEL = 0.17, REST = 0.14;
const MAX_STEER = 0.58; // rad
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
  const handbrake = (input.flags & F_HANDBRAKE) !== 0 || locked;
  if (st.gear < 0) { const t = throttle; throttle = brake; brake = t; }
  if (vLong < 1.2 && input.brake > 0.1 && input.throttle < 0.1 && !locked) st.gear = -1;
  else if (st.gear < 0 && vLong > -1.5 && (input.throttle > 0.1 || input.brake < 0.05)) st.gear = 1;

  const reversing = Math.sign(input.steer) !== Math.sign(st.steer) || Math.abs(input.steer) < Math.abs(st.steer);
  const analog = (input.flags & F_ANALOG) !== 0;
  // Winding further into a turn ramps in slower than releasing or countersteering does (still 8.5): a
  // full key-press used to reach the dynamic steer limit in well under 150ms even at normal speed, so
  // any tap read as a snap and left no room to meter a corner in smoothly. Unwinding stays quick.
  // A stick or wheel is already metered by the driver's hand, so it only gets a light filter against
  // jitter: the same slow ramp there felt like the car ignored the first tenth of a second of input.
  const wind = analog ? lerp(11, 6.5, clamp01(speed / 65)) : lerp(5, 3, clamp01(speed / 65));
  st.steer = approach(st.steer, input.steer, DT * (reversing ? (analog ? 14 : 8.5) : wind));
  tel.bonus = 0;

  // --- Ground under the car ------------------------------------------------
  track.surface(p.x, p.z, st.hint, surf);
  st.hint = surf.index;
  const gripHere = surf.grip;
  tel.lateral = surf.lateral; tel.road = surf.road;
  const n0 = vec(surf.nx, surf.ny, surf.nz);

  // --- Drift state ---------------------------------------------------------
  const beta = Math.atan2(-vLat, Math.max(Math.abs(vLong), 2)); // + when the nose points left of travel
  if (!st.drift) {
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
    const natural = Math.abs(beta) > 0.38 && Math.abs(st.steer) > 0.15 && Math.sign(beta) === Math.sign(st.steer) && brake < 0.3;
    if (!locked && speed > 12 && st.air < 0.1 && (kicked || natural)) st.drift = Math.sign(st.steer);
  } else {
    const counter = st.steer * st.drift;
    if (speed < 9 || vLong < 0 || st.air > 0.5 || counter < -0.55 || (throttle < 0.1 && !handbrake && counter < 0.2)
      || (!handbrake && counter < 0.12 && Math.abs(beta) < 0.16)) st.drift = 0;
  }
  st.slide = approach(st.slide, st.drift ? 1 : 0, DT * (st.drift ? 7 : 2.6));

  // --- Engine and gearbox --------------------------------------------------
  const ratio = (st.gear < 0 ? 3.2 : spec.gears[st.gear - 1]) * spec.finalDrive;
  const wheelRpm = Math.abs(vLong) / BODY.wheelRadius * ratio * 9.549;
  const launch = IDLE_RPM + throttle * 3600;
  const targetRpm = locked ? IDLE_RPM + throttle * 5200 : Math.max(wheelRpm, speed < 14 ? launch : IDLE_RPM) + st.slide * 700 * throttle;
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
      else if (vLong < 3 && st.gear > 1) st.gear = 1; // rolled to a stop: pull away in first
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
  let drive = st.shift || locked ? 0 : (throttle * spec.torque * torqueCurve(Math.max(wheelRpm, 2600)) * ratio * 0.92) / BODY.wheelRadius;
  drive *= clamp01((spec.cap - vLong) / 2.5); // governor
  if (st.gear < 0) drive = vLong > -13 ? -throttle * 7500 : 0;

  // --- Nitro ---------------------------------------------------------------
  const wantBoost = (input.flags & F_NITRO) !== 0 && !locked && st.gear > 0;
  st.boosting = wantBoost && st.nitro > (st.boosting ? 0 : 0.06) ? 1 : 0;
  if (st.boosting) st.nitro = Math.max(0, st.nitro - DT / spec.nitroBurn);
  else if (!locked) st.nitro = Math.min(1, st.nitro + DT * (0.028 + 0.17 * st.slide * clamp01(Math.abs(beta) * 3) + 0.1 * st.draft));

  // --- Steering ------------------------------------------------------------
  // Downforce adds grip, capped at 0.8 g: past that the tyres' side force outweighs the car and tips it over in a fast
  // slide or off a wall. Only cars with big wings at very high speed reach the cap.
  const aero = Math.min(spec.downforce * speed * speed, m * GRAVITY * 0.8);
  const g = GRAVITY + aero / m;
  const gripAccel = spec.gripFront * g * gripHere;
  const limit = Math.min(MAX_STEER, Math.atan((WHEELBASE * gripAccel) / Math.max(speed * speed, 20)) + 0.1);
  let wheelAngle = st.steer * limit;
  // In a slide the front wheels point along the direction of travel, as a good driver would hold them.
  // Right at the kick, the slip angle (beta) has not built up yet, so the formula leans on direct steering
  // instead - without this the car would briefly go near-straight no matter how hard the wheel is turned,
  // which also stalls beta from ever developing: steering must lead the slide into existing, not follow it.
  if (st.slide > 0) wheelAngle = lerp(wheelAngle, clamp(-beta + st.steer * lerp(0.7, 0.2, st.slide), -MAX_STEER, MAX_STEER), st.slide);
  tel.steerAngle = wheelAngle;

  // --- Wheels --------------------------------------------------------------
  const k = (m / 4) * (2 * Math.PI * SPRING_HZ) ** 2, c = 2 * 0.62 * Math.sqrt((k * m) / 4);
  const sag = (m * GRAVITY) / 4 / k;
  const anchorY = BODY.wheelRadius - BODY.comHeight + REST - sag;
  const loads = [0, 0, 0, 0], comps = [0, 0, 0, 0];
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
  let rough = 0;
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
      // Contact frame.
      const dir = wheel.front ? add(vec(fwd.x * cs, fwd.y * cs, fwd.z * cs), left, sn) : fwd;
      const side0 = cross(n, dir), sl = Math.hypot(side0.x, side0.y, side0.z) || 1;
      const side = vec(side0.x / sl, side0.y / sl, side0.z / sl), fd = cross(side, n);
      const foot = vec(r.x - up.x * (anchorY + BODY.comHeight), r.y - up.y * (anchorY + BODY.comHeight), r.z - up.z * (anchorY + BODY.comHeight));
      const pv = add(v, cross(w, foot));
      const a = dot(pv, fd), b = dot(pv, side);
      spin = a;

      const rearSlide = wheel.front ? 0 : st.slide;
      const mu = (wheel.front ? spec.gripFront : spec.gripRear) * surf.grip;
      const load = N + aero / 4;
      const cap = mu * load;
      // Longitudinal: engine, brakes, rolling resistance.
      let fx = (drive * (wheel.front ? spec.driveFront : 1 - spec.driveFront)) / 2;
      // Rear brakes stop short of the tyre's limit so it keeps side grip: a hard stop while turning would otherwise
      // leave the tail with nothing to hold it, and the car swaps ends instead of slowing (arcade brake balance).
      const brakeF = locked ? cap : Math.min(brake * m * 23 * (wheel.front ? 0.31 : 0.19), wheel.front ? Infinity : cap * 0.55);
      const resist = brakeF + (handbrake && !wheel.front ? cap * 0.35 : 0) + m * 0.05 + (throttle < 0.05 ? m * 0.28 : 0) + surf.rough * m * 0.3;
      fx -= clamp((a * m) / 4 / DT * 0.8, -resist, resist);
      const fxMax = cap * 0.94; // traction control and ABS
      sliding = clamp01(Math.abs(fx) / fxMax - 0.85) * 0.8;
      fx = clamp(fx, -fxMax, fxMax);
      // Lateral: slip-angle curve inside the friction circle, with a stiction clamp at walking pace.
      const alpha = Math.atan2(b, Math.max(Math.abs(a), 2.5));
      let fy = -tyreCurve(alpha) * cap;
      // While drifting, steering meters how hard the tyres pull the car around the bend.
      fy *= lerp(1, 0.82 + 0.2 * clamp(st.steer * st.drift, -1, 1), st.slide);
      // Friction circle, softened: full braking or drive still leaves most of the side grip, so a player can brake
      // into a bend without the car washing out or spinning. Only half the penalty a real tyre would take.
      const room = Math.sqrt(Math.max(0.12, 1 - (fx / cap) ** 2 * 0.5 * (1 - 0.6 * rearSlide)));
      fy *= room;
      const stop = (Math.abs(b) * m) / 4 / DT * 0.7;
      fy = clamp(fy, -stop, stop);
      sliding = Math.max(sliding, clamp01((Math.abs(alpha) - 0.15) * 4.5) * clamp01(speed / 8));
      if (handbrake && !wheel.front && !locked) spin *= 0.15;
      if (!wheel.front && drive > fxMax * 1.6 && speed < 16) { spin += 14 * throttle; sliding = Math.max(sliding, 0.7); }
      // Lift the lateral force toward the centre of mass to limit roll (arcade roll centre).
      const high = add(foot, up, BODY.comHeight * 0.62);
      push(vec(fd.x * fx, fd.y * fx, fd.z * fx), foot);
      push(vec(side.x * fy, side.y * fy, side.z * fy), high);
    }
    tel.slip[i] = sliding;
    tel.wheelSpeed[i] = spin / BODY.wheelRadius;
  }
  tel.rough = rough * clamp01(speed / 15);

  // --- Whole-car forces ----------------------------------------------------
  const dragK = spec.drag * (1 - 0.35 * st.draft);
  const vl = Math.hypot(v.x, v.y, v.z);
  // Settles back to the governed speed after a boost or a long descent.
  if (vLong > spec.cap && !st.boosting && !st.surge) { const a = m * Math.min(7, (vLong - spec.cap) * 0.9); F.x -= fwd.x * a; F.y -= fwd.y * a; F.z -= fwd.z * a; }
  F.x -= v.x * vl * dragK; F.y -= v.y * vl * dragK * 0.3; F.z -= v.z * vl * dragK;
  if (st.surge > 0) {
    st.surge = Math.max(0, st.surge - DT);
    const a = m * 17 * clamp01((spec.nitroCap - vLong) / 8);
    F.x += fwd.x * a; F.y += fwd.y * a; F.z += fwd.z * a;
  }
  if (st.boosting) {
    const a = m * spec.nitroThrust * clamp01((spec.nitroCap - vLong) / 8);
    F.x += fwd.x * a; F.y += fwd.y * a; F.z += fwd.z * a;
  }
  if (grounded >= 2) {
    // Yaw assistance: damps spins in grip, holds the requested angle in a drift.
    const r = dot(w, up);
    let want: number, gain: number;
    if (st.drift) {
      // Steering sets the angle; throttle adds to it (power on swings the tail wider, lifting tucks it in).
      const target = st.drift * spec.driftAngle * clamp(0.62 + 0.38 * st.steer * st.drift + (handbrake ? 0.12 : 0) + (throttle - 0.6) * 0.2, 0.3, 1.1);
      // Arcade carve: holding the turn bends the slide's path tighter than grip alone could (up to about 1.3 times
      // the car's grip), letting go runs it wider, countersteer straightens it out. Without this a drift turned
      // less sharply than plain cornering, so any slide into a tight bend ended in the outside wall.
      const hold = clamp(st.steer * st.drift, -1, 1), carve = st.slide * 0.58 * clamp01((hold + 0.2) / 1.2) ** 1.3;
      const turn = (st.drift * gripAccel * (0.72 + carve)) / Math.max(speed, 12);
      want = turn + (target - beta) * 3.4; gain = lerp(3.2, 9, st.slide); // ramps in with st.slide, not a snap on entry
      if (carve > 0 && speed > 8) {
        // Push sideways toward the inside of the slide (+ drift turns left; left of travel is (uz, 0, -ux)), then
        // scrub a little speed for it.
        const hv = Math.hypot(v.x, v.z) || 1, ux = v.x / hv, uz = v.z / hv, turnA = st.drift * gripAccel * carve, scrub = 2.2 * carve;
        F.x += m * (turnA * uz - scrub * ux); F.z += m * (-turnA * ux - scrub * uz);
      }
    } else {
      want = clamp((vLong * Math.tan(wheelAngle)) / WHEELBASE, -gripAccel / Math.max(speed, 6), gripAccel / Math.max(speed, 6));
      // Firmer at speed: a key tap at 200 km/h used to swing the nose to a yaw rate five times what the tyres could
      // turn the car at, so the body weaved left and right of its path. Settling the yaw onto the path makes a tap a
      // clean lane change instead of a wobble.
      gain = lerp(lerp(3.2, 7.5, clamp01((speed - 15) / 35)), 6, st.slide);
      // Stability control outside a drift: once the tail swings past about 10 degrees, steer the yaw back against
      // the slide, harder the further it goes. Snap oversteer from a lift, a brake or a quick left-right flick then
      // never turns into a spin; a deliberate drift (handbrake or brake tap) is a different state and is left alone.
      // Kicks in earlier the faster the car goes: at F1 speeds 10 degrees of slip is already most of a spin.
      const swing = clamp01((Math.abs(beta) - lerp(0.17, 0.085, clamp01((speed - 30) / 40))) * 5);
      if (swing > 0 && speed > 8) { want -= beta * 3.5 * swing; gain = Math.max(gain, lerp(3.2, 8, swing)); }
    }
    // More authority at speed: a light, high-grip car could out-torque the old fixed limit and overshoot its yaw.
    const lim = lerp(14, 28, clamp01((speed - 30) / 40));
    const t = clamp((want - r) * gain, -lim, lim) * I.y * Math.min(1, speed / 5);
    T.x += up.x * t; T.y += up.y * t; T.z += up.z * t;
    // Drifting should reward, not punish: hand back part of the speed the tyres scrub off.
    if (st.slide > 0.3 && throttle > 0.2) {
      const a = m * 6.4 * st.slide * throttle * clamp01(Math.abs(beta) * 2.2) * clamp01((spec.cap - speed) / 12) / (speed || 1);
      F.x += v.x * a; F.z += v.z * a;
    }
    if (st.air > 0.25) tel.impact = Math.max(tel.impact, clamp01(st.air * 0.9));
    st.air = 0;
  } else {
    st.air += DT;
    // Airborne: level out toward the road and stop tumbling.
    const lvl = cross(up, n0);
    T.x += I.x * (lvl.x * 9 - w.x * 2.2); T.y += I.y * (lvl.y * 9 - w.y * 1.2); T.z += I.z * (lvl.z * 9 - w.z * 2.2);
  }
  body.applyImpulse(vec(F.x * DT, F.y * DT, F.z * DT), true);
  body.applyTorqueImpulse(vec(T.x * DT, T.y * DT, T.z * DT), true);

  barriers(body, spec, st, track, tel, m, I.y);

  tel.speed = vLong; tel.slipAngle = beta; tel.throttle = throttle; tel.brake = st.gear < 0 ? input.throttle : brake;
}

/** Continuous barrier and underbody contact. Contact normals follow the spline, so the car scrapes along
 *  smoothly instead of catching on the joints of a segmented collision mesh. */
function barriers(body: RigidBody, spec: TunedSpec, st: VehicleState, track: Track, tel: Telemetry, m: number, iy: number) {
  const q = body.rotation(), p = body.translation();
  let fixX = 0, fixY = 0, fixZ = 0, scrape = 0, wnx = 0, wnz = 0;
  for (const corner of cornersOf(spec)) {
    const r = rotate(q, corner), x = p.x + r.x, z = p.z + r.z;
    track.surface(x, z, st.hint, surf);
    const depthY = surf.height + 0.1 - (p.y + r.y - 0.28);
    if (depthY > 0) {
      fixY = Math.max(fixY, depthY * 0.5);
      const v = add(body.linvel(), cross(body.angvel(), r));
      if (v.y < 0) body.applyImpulseAtPoint(vec(0, -v.y * m * 0.2, 0), vec(x, p.y + r.y, z), true);
    }
    const depth = Math.abs(surf.lateral) - surf.wall;
    if (depth <= 0) continue;
    const s = -Math.sign(surf.lateral), nx = s * surf.ax, nz = s * surf.az;
    const v = add(body.linvel(), cross(body.angvel(), r));
    const vn = v.x * nx + v.z * nz;
    fixX = Math.abs(nx * depth) > Math.abs(fixX) ? nx * depth : fixX;
    fixZ = Math.abs(nz * depth) > Math.abs(fixZ) ? nz * depth : fixZ;
    scrape = 1; wnx = nx; wnz = nz;
    if (vn < 0) {
      const lever = r.z * nx - r.x * nz;
      const j = (-vn * 1.12) / (1 / m + (lever * lever * 0.55) / iy);
      const tx = -nz, tz = nx, vt = v.x * tx + v.z * tz;
      const f = clamp(-vt * m * 0.02, -j * 0.16, j * 0.16);
      const J = vec(nx * j + tx * f, 0, nz * j + tz * f);
      body.applyImpulse(J, true);
      // Only a little of the hit becomes spin: open-wheel cars have a wheel at every corner, so most hits land
      // far from the centre and the full lever spun them round on the spot (9.8 rad/s from a glancing touch).
      body.applyTorqueImpulse(vec(0, (r.z * J.x - r.x * J.z) * 0.22, 0), true);
      tel.impact = Math.max(tel.impact, clamp01((-vn - 1.5) / 16));
    }
    tel.contactPoint.x = x; tel.contactPoint.y = p.y + r.y; tel.contactPoint.z = z;
  }
  tel.scrape = scrape;
  // Wall ride: on a glancing contact, turn the car to run along the barrier and drop the speed into it, so it slides
  // off and carries on instead of pinning its nose to the wall or bouncing back across the road.
  if (scrape) {
    const lv = body.linvel(), hv = Math.hypot(lv.x, lv.z), f = rotate(q, vec(0, 0, 1));
    if (hv > 4) {
      // Aim about 6 degrees off the wall, not flat along it, and leave it at a walking pace: lined up exactly
      // parallel, the car just kept rubbing the barrier and felt glued to it.
      let tx = -wnz, tz = wnx; if (tx * lv.x + tz * lv.z < 0) { tx = -tx; tz = -tz; }
      tx += wnx * 0.1; tz += wnz * 0.1;
      const err = Math.atan2(f.z * tx - f.x * tz, f.x * tx + f.z * tz);
      if (Math.abs(err) < 1.05) {
        const w = body.angvel(); body.setAngvel(vec(w.x, lerp(w.y, clamp(err * 5, -3, 3), 0.18), w.z), true);
        const off = lv.x * wnx + lv.z * wnz, push = Math.max(0, 1.6 - off);
        body.setLinvel(vec(lv.x + wnx * push, lv.y, lv.z + wnz * push), true);
      }
    }
  }
  if (fixX || fixY || fixZ) body.setTranslation(vec(p.x + fixX, p.y + fixY, p.z + fixZ), true);
}
