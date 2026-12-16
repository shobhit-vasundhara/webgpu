import * as THREE from 'three/webgpu';
import { clamp, damp, lerp } from '../../shared/math';
import type { Telemetry } from '../../shared/vehicle';

export type CameraMode = 'chase' | 'far' | 'hood' | 'bumper';
const UP = new THREE.Vector3(0, 1, 0);
const ORDER: CameraMode[] = ['chase', 'far', 'hood', 'bumper'];
// Scratch vectors: the camera runs every frame, and per-frame garbage shows up as collector pauses.
const F = new THREE.Vector3(), P = new THREE.Vector3(), U = new THREE.Vector3(), Q = new THREE.Quaternion();

/** Chase camera. Tracks the interpolated chassis, so it is never out of step with the car. */
export class ChaseCamera {
  mode: CameraMode = 'chase';
  shakeScale = 1;
  /** Admin settings: distance, height and follow speed as multiples, field of view in extra degrees. */
  tweak: { distance?: number; height?: number; fov?: number; follow?: number } = {};
  private yaw = 0; private pitch = 0; private dist = 5; private fov = 62; private roll = 0; private lagX = 0;
  private kick = 0; private prevSpeed = 0; private accel = 0; private y = 0; private t = 0; private ready = false;
  private lift = 0;
  private look = new THREE.Vector3();

  snap() { this.ready = false; }
  cycle() { this.mode = ORDER[(ORDER.indexOf(this.mode) + 1) % ORDER.length]; this.snap(); }

  /** A jolt from something other than the car's own collisions. */
  bump(k: number) { this.kick = Math.max(this.kick, k); }

  update(cam: THREE.PerspectiveCamera, pos: THREE.Vector3, rot: THREE.Quaternion, tel: Telemetry, vel: { x: number; y: number; z: number }, boost: number, lookBack: boolean, dt: number, punch = 0) {
    const f = F.set(0, 0, 1).applyQuaternion(rot), speed = Math.hypot(vel.x, vel.z), k = clamp(speed / 90, 0, 1.2);
    const heading = Math.atan2(f.x, f.z);
    // In a slide, look part of the way toward where the car is actually going.
    const travel = speed > 6 && tel.speed > 0 ? Math.atan2(vel.x, vel.z) : heading;
    const off = clamp(wrap(travel - heading), -0.8, 0.8), target = tel.spin ? travel : heading + off * 0.58; // a spin turns the car, not the view
    const pitch = Math.asin(clamp(tel.spin ? vel.y / Math.max(speed, 6) : f.y, -1, 1));
    if (!this.ready) { this.yaw = target; this.pitch = pitch; this.y = pos.y; this.prevSpeed = speed; this.accel = 0; this.ready = true; }
    this.yaw += wrap(target - this.yaw) * (1 - Math.exp(-dt * lerp(7, 11, k) * (this.tweak.follow ?? 1)));
    this.pitch = damp(this.pitch, pitch, 5, dt);
    this.y = damp(this.y, pos.y, 26, dt);
    const a = clamp((speed - this.prevSpeed) / Math.max(dt, 1e-3), -40, 30); this.prevSpeed = speed;
    this.accel = damp(this.accel, a, 4, dt);
    this.kick = Math.max(0, damp(this.kick, 0, 7, dt));
    if (tel.impact > 0.04) this.kick = Math.max(this.kick, tel.impact);
    this.t += dt;

    const far = this.mode === 'far';
    const wantDist = (far ? 7.6 : 5.75) * (this.tweak.distance ?? 1) + k * 0.55 + this.accel * 0.028 + boost * 0.55 + punch * 1.5; // the car leaps ahead as the nitro lights, then the view catches up
    this.dist = damp(this.dist, wantDist, 5, dt);
    this.fov = damp(this.fov, 60 + (this.tweak.fov ?? 0) + 15 * k * k + boost * 8 + punch * 7, 4.5 + punch * 4, dt);
    const buzz = (0.0022 * k * k + boost * 0.0035 + punch * 0.008 + tel.rough * 0.006 + this.kick * 0.03) * this.shakeScale;
    const n = (s: number) => Math.sin(this.t * s) * 0.6 + Math.sin(this.t * s * 1.73 + 1.3) * 0.4;

    const yaw = this.yaw + (lookBack ? Math.PI : 0), dx = Math.sin(yaw), dz = Math.cos(yaw);
    if (this.mode === 'hood' || this.mode === 'bumper') {
      // Bumper sits low at the nose for the strongest sense of speed; hood keeps the bonnet in view.
      // In a spin these views ride above the roof facing down the road, while the car turns underneath.
      this.lift = damp(this.lift, tel.spin ? 1 : 0, 14, dt);
      if (tel.spin) { rot = Q.setFromAxisAngle(UP, this.yaw); f.set(Math.sin(this.yaw), 0, Math.cos(this.yaw)); }
      const bumper = this.mode === 'bumper', p = P.set(0, bumper ? 0.62 : 1.02, bumper ? 2.05 : 0.95).applyQuaternion(rot).add(pos);
      p.y += this.lift * (bumper ? 1 : 0.6); cam.position.copy(p);
      this.look.copy(p).addScaledVector(lookBack ? f.negate() : f, 10); this.look.y += n(37) * buzz * (bumper ? 16 : 12);
      cam.up.copy(UP).lerp(U.set(0, 1, 0).applyQuaternion(rot), bumper ? 0.7 : 0.5).normalize();
      cam.lookAt(this.look);
      const fov = this.fov + (bumper ? 4 : 8);
      if (cam.fov !== fov) { cam.fov = fov; cam.updateProjectionMatrix(); }
      return;
    }
    const slope = lookBack ? -Math.sin(this.pitch) : Math.sin(this.pitch);
    this.lagX = damp(this.lagX, -tel.slipAngle * 0.5, 4, dt);
    const h = (far ? 2.3 : 1.72) * (this.tweak.height ?? 1);
    cam.position.set(pos.x - dx * this.dist + dz * this.lagX, this.y + h - slope * this.dist, pos.z - dz * this.dist - dx * this.lagX);
    cam.position.x += n(41) * buzz * 5; cam.position.y += n(47) * buzz * 5;
    this.look.set(pos.x + dx * 7, this.y + 0.82 + slope * 7, pos.z + dz * 7);
    cam.up.copy(UP); cam.lookAt(this.look);
    this.roll = damp(this.roll, clamp(tel.steerAngle * k * 0.22 + tel.slipAngle * 0.06, -0.05, 0.05), 4, dt);
    cam.rotateZ(this.roll * this.shakeScale + n(33) * buzz * 0.5);
    if (Math.abs(cam.fov - this.fov) > 0.01) { cam.fov = this.fov; cam.updateProjectionMatrix(); }
  }
}
export const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
