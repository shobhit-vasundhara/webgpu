import * as THREE from 'three/webgpu';
import { damp } from '../../shared/math';
import { getCar } from '../../shared/cars';
import { CarModel } from '../car/model';
import type { Assets } from '../render/assets';
import type { Engine } from '../render/engine';
import { extras } from '../render/extras';
import type { World } from '../world';

export type Shot = 'menu' | 'garage' | 'lobby' | 'side' | 'fly';
const SHOTS: Record<Shot, { yaw: number; pitch: number; dist: number; fov: number; shift: number; spin: number }> = {
  menu: { yaw: 0.62, pitch: 0.1, dist: 6.6, fov: 38, shift: -0.17, spin: 0.025 }, garage: { yaw: 0.85, pitch: 0.16, dist: 10, fov: 34, shift: -0.215, spin: 0 },
  fly: { yaw: 0, pitch: 0, dist: 8, fov: 58, shift: -0.17, spin: 0 },
  lobby: { yaw: -0.7, pitch: 0.12, dist: 8.6, fov: 36, shift: -0.185, spin: 0.02 }, side: { yaw: 1.5, pitch: 0.07, dist: 8.6, fov: 36, shift: -0.185, spin: 0.015 },
};
/** The car parked on the actual track: backdrop for every menu, and the garage turntable. */
export class Stage {
  private model?: CarModel; private key = ''; private custom: File | null = null; private yaw = 0.2; private pitch = 0.12; private dist = 9; private fov = 40; private shift = 0; private drag = 0; private lift = 0; private t = 0; private token = 0;
  shot: Shot = 'menu'; private fly = 0; private dip = 0; private aim?: THREE.Vector3; get flown() { return (this.fly / this.world.track.length) % 1; } private key1?: THREE.SpotLight; private key2?: THREE.SpotLight;
  constructor(private engine: Engine, private assets: Assets, readonly world: World, private at: number) { if (import.meta.env.DEV) (window as any).__stage = this; engine.renderer.toneMappingExposure = extras.on?.exposure(world.look.exposure, world.look.night) ?? world.look.exposure;
    if (!world.look.night) return;
    // Night streets leave paint black, so the parked car gets a warm key and a cool rim.
    const { pos } = world.track.pose(at * world.track.length, -2.2), lamp = (c: number, i: number, x: number, y: number, z: number) => { const l = new THREE.SpotLight(c, i, 30, 0.6, 0.9, 1.6); const p = world.track.pose(at * world.track.length + z, x - 2.2, y).pos; l.position.set(p.x, p.y, p.z); l.target.position.set(pos.x, pos.y + 0.5, pos.z); world.scene.add(l, l.target); return l; };
    // Car sits only ~5-7 units from these lamps, far closer than any streetlight on track, so intensity
    // must drop a lot to land at the same irradiance - 520/420 here blew out to a solid white flare with bloom on.
    this.key1 = lamp(0xffd9b0, 70, 5, 5.5, 5); this.key2 = lamp(0x59b8ff, 55, -5, 3.5, -5);
  }
  /** Swaps in a player-supplied .glb for the parked car; pass null to go back to the stock model. */
  setCustom(file: File | null) { this.custom = file; this.key = ''; }
  /** The same, but leaves the car alone when nothing changes. */
  useCustom(file: File | null) { if (file !== this.custom) this.setCustom(file); }
  async show(car: string, paint: string) {
    if (this.key !== car) {
      const mine = ++this.token; this.key = car;
      const m = (await (this.custom ? CarModel.createCustom(this.custom, getCar(car), paint) : CarModel.create(this.assets, car, paint, true))).hero();
      if (mine !== this.token) { m.dispose(); return; }
      const { pos, rot } = this.world.track.pose(this.at * this.world.track.length, -2.2); m.root.position.set(pos.x, pos.y, pos.z); m.root.quaternion.set(rot.x, rot.y, rot.z, rot.w);
      m.setState({ steer: 0.32, compression: [0, 0, 0, 0], spin: [0, 0.4, 0.9, 0.2], brake: 0, boost: 0, lights: 1, airborne: 0 }); m.setPaint(paint); if (!this.world.look.night) m.showcase(this.world.scene); else if (this.world.scene.environmentNode) m.mirror(this.world.scene); this.world.scene.add(m.root);
      // The old car stays until the new one is ready to draw, then they swap in a single frame.
      if (this.model) await this.engine.prepare(this.world.scene).catch(() => undefined);
      if (mine !== this.token) { m.dispose(); return; }
      this.model?.dispose(); this.model = m;
    }
    this.model?.setPaint(paint);
  }
  /** Dev tools only (tools/bake-thumbs.mjs): the parked car's box on screen, in CSS pixels, to frame its thumbnail. */
  screenBox() {
    if (!this.model) return null;
    const cam = this.engine.camera, v = new THREE.Vector3(), r = { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 };
    this.model.root.updateMatrixWorld(true); cam.updateMatrixWorld();
    // Solid parts only: not the nitro flames, their glow on the road or the soft shadow under the car.
    this.model.root.traverseVisible((o) => {
      const m = o as THREE.Mesh; const mat = m.material as THREE.Material; if (!m.isMesh || mat.blending === THREE.AdditiveBlending || (mat.transparent && !mat.depthWrite) || !mat.colorWrite) return;
      const P = m.geometry.getAttribute('position'), step = Math.max(1, Math.floor(P.count / 4000));
      for (let i = 0; i < P.count; i += step) {
        v.fromBufferAttribute(P, i).applyMatrix4(m.matrixWorld).project(cam);
        const x = (v.x + 1) / 2 * innerWidth, y = (1 - v.y) / 2 * innerHeight;
        r.x0 = Math.min(r.x0, x); r.x1 = Math.max(r.x1, x); r.y0 = Math.min(r.y0, y); r.y1 = Math.max(r.y1, y);
      }
    });
    return r;
  }
  rotate(dx: number, dy: number) { this.drag -= dx * 0.007; this.lift = Math.max(-0.08, Math.min(0.7, this.lift + dy * 0.004)); }
  setShot(s: Shot) { if (s !== this.shot) { this.shot = s; this.drag = 0; this.lift = 0; this.fly = 0; this.aim = undefined; } }
  update(dt: number) {
    const s = SHOTS[this.shot], cam = this.engine.camera; if (!this.model) return; this.t += dt;
    const targetYaw = s.yaw + this.drag + Math.sin(this.t * 0.12) * s.spin * 8;
    // A long drag (or a shot change dropping it back to 0) can leave the target many turns away from
    // where the car last sat; catch this.yaw up by whole turns first so it always eases the short way,
    // instead of visibly spinning through every turn in between to get there.
    this.yaw += Math.round((targetYaw - this.yaw) / (Math.PI * 2)) * Math.PI * 2;
    this.yaw = damp(this.yaw, targetYaw, 4, dt); this.pitch = damp(this.pitch, s.pitch + this.lift, 4, dt); this.dist = damp(this.dist, s.dist, 3, dt); this.fov = damp(this.fov, s.fov, 3, dt); this.shift = damp(this.shift, innerWidth > 900 ? s.shift : 0, 3, dt);
    if (this.shot === 'fly') {
      // Tour of the circuit, a few metres above the racing line.
      const { track } = this.world, s = (this.fly += dt * 48), a = track.pose(s, 0, 7.5).pos, b = track.pose(s + 45, 0, 2).pos, t = new THREE.Vector3(b.x, b.y, b.z);
      if (track.kindAt(s / track.length) === 'tunnel' || track.kindAt((s + 25) / track.length) === 'tunnel' || track.kindAt((s - 12) / track.length) === 'tunnel') this.dip = damp(this.dip, 3.4, 3, dt); else this.dip = damp(this.dip, 0, 1.5, dt);
      cam.up.set(0, 1, 0); cam.position.set(a.x, a.y - this.dip, a.z); this.aim = this.aim ? this.aim.lerp(t, 1 - Math.exp(-dt * 4)) : t; cam.lookAt(this.aim); cam.fov = this.fov; cam.setViewOffset(innerWidth, innerHeight, this.shift * innerWidth, 0, innerWidth, innerHeight); this.world.items.update(dt); this.world.update(cam); return;
    }
    const p = this.model.root.position, q = this.model.root.quaternion, d = new THREE.Vector3(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch)).multiplyScalar(this.dist).applyQuaternion(q);
    cam.up.set(0, 1, 0); cam.position.copy(p).add(d); cam.position.y += 0.55; cam.lookAt(p.x, p.y + 0.62, p.z); cam.fov = this.fov;
    cam.setViewOffset(innerWidth, innerHeight, this.shift * innerWidth, 0, innerWidth, innerHeight);
    const { fx } = this.engine; fx.speedBlur.value = 0; fx.nitro.value = 0; this.world.update(cam, p);
  }
  dispose() { for (const l of [this.key1, this.key2]) if (l) { l.target.removeFromParent(); l.removeFromParent(); l.dispose(); }
    this.token++; this.model?.dispose(); this.model = undefined; this.key = ''; this.engine.camera.clearViewOffset(); }
}
