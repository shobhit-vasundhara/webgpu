import * as THREE from 'three/webgpu';
import { BODY } from '../../shared/cars';
import { damp } from '../../shared/math';
import type { SimCar } from '../../shared/sim';
import type { Particles } from '../fx/particles';
import type { Skids } from '../fx/skids';
import type { World } from '../world';
import type { CarModel } from './model';

const OFFSET = new THREE.Vector3(0, -BODY.comHeight, -BODY.comZ);
const LEFT = new THREE.Vector3(), W = new THREE.Vector3(); // per-frame scratch

/** Binds one simulated car to its model: interpolates between ticks and turns telemetry into motion and effects. */
export class CarView {
  readonly pos = new THREE.Vector3(); readonly rot = new THREE.Quaternion(); // centre of mass
  boost = 0;
  /** 1 the moment a boost starts, gone within half a second. */
  punch = 0;
  private fire = 0; private lit = false; private pop = 0;
  private p0 = new THREE.Vector3(); private p1 = new THREE.Vector3(); private q0 = new THREE.Quaternion(); private q1 = new THREE.Quaternion();
  private spin = [0, 0, 0, 0]; private comp = [0, 0, 0, 0]; private steer = 0; private brake = 0; private smokeAcc = [0, 0, 0, 0];

  private lean = 0; private lift = 0; private pace = 0; private gain = 0; // bikes
  /** Cars: the body's show-only lean on its springs, radians, and how fast it is moving; plus the last speed, to tell
   *  braking and power. A spring with a little overshoot, so the weight of the car shows as it settles. */
  private roll = 0; private rollV = 0; private pitch = 0; private pitchV = 0; private lastSpeed = 0; private accel = 0;

  constructor(readonly car: SimCar, readonly model: CarModel) { this.capture(); this.capture(); }

  /** Call after every tick. */
  capture() {
    const p = this.car.body.translation(), q = this.car.body.rotation();
    this.p0.copy(this.p1); this.q0.copy(this.q1);
    this.p1.set(p.x, p.y, p.z); this.q1.set(q.x, q.y, q.z, q.w);
    if (this.p0.distanceToSquared(this.p1) > 36) { this.p0.copy(this.p1); this.q0.copy(this.q1); } // respawn
  }

  /** After a server correction: move the interpolation window without replaying motion. */
  rebase() {
    const p = this.car.body.translation(), q = this.car.body.rotation();
    this.p0.sub(this.p1); this.p1.set(p.x, p.y, p.z);
    if (this.p0.lengthSq() > 9) this.p0.set(0, 0, 0);
    this.p0.add(this.p1); this.q1.set(q.x, q.y, q.z, q.w);
  }

  update(dt: number, alpha: number, offset: { x: number; y: number; z: number } | undefined, world: World, fx: Particles, skids: Skids, near: boolean) {
    const { tel, state } = this.car, v = this.car.body.linvel();
    this.pos.lerpVectors(this.p0, this.p1, alpha); this.rot.slerpQuaternions(this.q0, this.q1, alpha);
    if (offset) this.pos.add(offset as THREE.Vector3);
    const root = this.model.root;
    // Wheels live in the chassis frame and the suspension moves them, so body roll and squat come from physics.
    root.quaternion.copy(this.rot); root.position.copy(OFFSET).applyQuaternion(this.rot).add(this.pos);
    for (let i = 0; i < 4; i++) {
      this.spin[i] = (this.spin[i] + tel.wheelSpeed[i] * dt) % (Math.PI * 2);
      this.comp[i] = damp(this.comp[i], tel.contact[i] ? tel.compression[i] : -0.09, 40, dt);
    }
    this.steer = damp(this.steer, tel.steerAngle, 22, dt);
    const burning = !!state.boosting || state.surge > 0, lights = burning && !this.lit, dies = !burning && this.lit; this.lit = burning;
    this.boost = damp(this.boost, burning ? 1 : 0, burning ? 14 : 8, dt);
    this.punch = lights ? 1 : damp(this.punch, 0, 5.5, dt);
    // The flame lights at once, burns out more slowly, and the last of the fuel goes off with a pop.
    this.fire = damp(this.fire, burning ? 1 : 0, burning ? 30 : 7, dt);
    if (dies) this.pop = 0.24; let popped = false;
    if (this.pop > 0 && !burning && (this.pop -= dt) <= 0) { this.fire = 0.75; popped = true; }
    this.brake = damp(this.brake, tel.brake > 0.08 ? 1 : 0, 30, dt);
    this.model.sky.value = damp(this.model.sky.value, Math.max(0.12, world.sky[Math.max(0, state.hint)]), 10, dt);
    this.model.travel.value = Math.max(0, state.hint) * world.track.step + (this.pos.x - world.track.px[Math.max(0, state.hint)]) * world.track.tx[Math.max(0, state.hint)] + (this.pos.z - world.track.pz[Math.max(0, state.hint)]) * world.track.tz[Math.max(0, state.hint)];
    this.model.forward.value.set(0, 0, 1).applyQuaternion(this.rot);
    this.model.setState({ steer: this.car.spec.bike ? this.steer * 0.2 : this.steer, compression: this.comp, spin: this.spin, brake: this.brake, boost: this.fire, warm: burning ? this.punch : 1 - this.fire * 0.4, lights: 1, airborne: state.air });
    if (this.car.spec.bike) this.balance(dt, burning); else this.weight(dt);
    if (!near) return;

    // Embers when the nitro lights and when it pops. No puffs of gas: separate balls of light behind the flame looked fake.
    const embers = lights ? 14 : popped ? 7 : 0; 
    if (embers) for (const e of this.model.exhausts) {
      this.model.posed(W.copy(e)).applyQuaternion(this.rot).add(root.position); const b = this.model.forward.value as THREE.Vector3;
      for (let k = 0; k < embers; k++) fx.ember(W.x, W.y, W.z, v.x - b.x * 7, v.y, v.z - b.z * 7);
    }

    const bike = this.car.spec.bike, left = LEFT.set(bike ? 0.7 : 1, 0, 0).applyQuaternion(this.rot), w = W; // a bike's marks are narrower
    for (let i = 0; i < 4; i += bike ? 2 : 1) {
      const front = i < 2;
      w.set(this.model.wheels[i].x, 0, this.model.wheels[i].z).applyQuaternion(root.quaternion).add(root.position);
      const slip = tel.contact[i] ? tel.slip[i] : 0, speed = Math.abs(tel.speed), dirt = tel.rough > 0.5;
      skids.lay(this.car.id * 4 + i, w.x, w.y, w.z, left.x, left.y, left.z, dirt ? 0 : slip);
      const rate = dirt ? Math.min(1, speed / 25) * 26 : tel.spin ? (front ? 0 : 20) : slip > 0.3 && !front ? slip * (46 + 34 * state.slide * tel.throttle) : 0; // a spin leaves a light haze, so the car stays in view
      this.smokeAcc[i] += rate * dt;
      while (this.smokeAcc[i] > 1) { this.smokeAcc[i]--; fx.tyre(w.x, w.y, w.z, v.x, v.z, dirt ? 1 : tel.spin ? 0.35 : Math.min(1, slip * 1.2), dirt, state.slide * tel.throttle); }
    }
    if (tel.scrape && Math.hypot(v.x, v.z) > 9) for (let k = 0; k < 2 + tel.impact * 14; k++) fx.spark(tel.contactPoint.x, tel.contactPoint.y, tel.contactPoint.z, v.x, v.y, v.z);
  }

  /** Shows the car at a recorded pose instead of where it is now. `moved` is the distance rolled since the last frame, metres. */
  show(pos: THREE.Vector3, rot: THREE.Quaternion, moved: number) {
    this.pos.copy(pos); this.rot.copy(rot); const { root } = this.model; root.visible = true;
    root.quaternion.copy(rot); root.position.copy(OFFSET).applyQuaternion(rot).add(pos);
    for (let i = 0; i < 4; i++) this.spin[i] = (this.spin[i] + moved / 0.34) % (Math.PI * 2);
    this.model.setState({ steer: 0, compression: this.comp, spin: this.spin, brake: 0, boost: 0, lights: 1, airborne: 0 });
  }

  /** The body leaning out of a bend and dipping under the brakes, for show: the physics keeps the car flat to keep it
   *  steerable, which made it look weightless. About 2 degrees per g of cornering, at most 3, and 1.6 per g of braking or power. */
  private weight(dt: number) {
    if (dt <= 0) return;
    const { tel, state } = this.car, grounded = state.air < 0.12 && !tel.spin, speed = tel.speed;
    const side = grounded ? Math.max(-30, Math.min(30, speed * this.car.body.angvel().y)) : 0; // m/s², + towards the left
    this.accel = damp(this.accel, grounded ? Math.max(-30, Math.min(30, (speed - this.lastSpeed) / dt)) : 0, 12, dt); this.lastSpeed = speed;
    const wantRoll = Math.max(-0.05, Math.min(0.05, (side / 9.81) * 0.034)), wantPitch = Math.max(-0.045, Math.min(0.03, (this.accel / 9.81) * 0.028));
    // Spring and damper per axis: about 2 Hz, damped to a small overshoot. Stepped in slices so a slow frame stays stable.
    for (let t = dt; t > 0; t -= 1 / 120) {
      const h = Math.min(t, 1 / 120);
      this.rollV += ((wantRoll - this.roll) * 160 - this.rollV * 14) * h; this.roll += this.rollV * h;
      this.pitchV += ((wantPitch - this.pitch) * 140 - this.pitchV * 13) * h; this.pitch += this.pitchV * h;
    }
    this.model.tilt(this.roll, this.pitch);
  }

  /** What a rider does, for show only: leans against the cornering force and lets the front wheel rise under hard drive. */
  private balance(dt: number, burning: boolean) {
    const { tel, state, spec } = this.car, most = spec.leanMax ?? 0.87, grounded = state.air < 0.12 && !tel.spin, speed = Math.max(0, tel.speed);
    if (dt > 0) { this.gain = damp(this.gain, Math.max(-40, Math.min(40, (tel.speed - this.pace) / dt)), 6, dt); this.pace = tel.speed; }
    const side = grounded ? speed * this.car.body.angvel().y : 0, want = Math.max(-most, Math.min(most, Math.atan((side / 9.81) * (spec.lean ?? 0.55))));
    this.lean = damp(this.lean, want, spec.leanSpeed ?? 5, dt);
    const upright = Math.max(0, 1 - Math.abs(this.lean) * 1.8), pull = Math.max(0, Math.min(1, (this.gain - 8) / 9)) * 0.42 + (burning ? this.punch * 0.25 : 0);
    const rise = grounded && tel.throttle > 0.5 && tel.brake < 0.1 ? pull * upright * (spec.wheelie ?? 1) : 0;
    this.lift = damp(this.lift, rise, rise > this.lift ? 5 : 3.5, dt);
    this.model.pose(this.lean, this.lift);
  }
}
