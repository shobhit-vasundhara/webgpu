import * as THREE from 'three/webgpu';
import { mix, normalView, smoothstep, uv, vec3 } from 'three/tsl';
import { DT } from '../../shared/constants';
import { TRAP_LIFE, TRAP_MAX, trapLive, type Trap } from '../../shared/traps';
import { grain } from '../render/noise';
import { reflected, type World } from '../world';

/** The board of a fake shortcut: drawn once, large and plain, as a road sign is. */
function board(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256; const g = c.getContext('2d')!;
  g.fillStyle = '#0b7a3b'; g.fillRect(0, 0, 512, 256); g.strokeStyle = '#fff'; g.lineWidth = 10; g.strokeRect(14, 14, 484, 228);
  g.fillStyle = '#fff'; g.font = '800 74px "Saira Variable", sans-serif'; g.textAlign = 'center'; g.fillText('SHORTCUT', 256, 96, 440);
  g.beginPath(); g.moveTo(90, 178); g.lineTo(330, 178); g.lineTo(330, 146); g.lineTo(424, 192); g.lineTo(330, 238); g.lineTo(330, 206); g.lineTo(90, 206); g.closePath(); g.save(); g.translate(0, -22); g.fill(); g.restore();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
interface Flying { m: THREE.Object3D; v: THREE.Vector3; w: THREE.Vector3; t: number }
interface Spot { trap?: number; oil: THREE.Mesh; cones: THREE.Group; sign: THREE.Group; broken: boolean; age: number }
/** Where the five cones of a row stand, metres across and along. */
const ROW = [[-1.9, 0.25], [-0.95, -0.1], [0, 0.2], [0.95, -0.15], [1.9, 0.15]];

/** Oil, cones and fake signs that players who are out put on the road. All made before the start and hidden, so that nothing
 *  is compiled while driving. */
export class TrapsView {
  private spots: Spot[] = []; private flying: Flying[] = []; private trash: { dispose(): void }[] = [];
  constructor(private world: World, private traps: Trap[]) {
    const keep = <T extends { dispose(): void }>(x: T) => { this.trash.push(x); return x; };
    const oil = keep(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 }));
    const p: any = uv().sub(0.5).mul(2), rim: any = p.length().add(grain(p.mul(2.3)).mul(0.2)), film: any = grain(p.mul(3.1).add(4)).mul(0.5).add(0.5), glance: any = (normalView.z.oneMinus() as any).pow(1.5);
    // Black with a rainbow film, strongest seen from low down, as it is from a car. Unlit: a real mirror would show the bright sky there, and look like snow.
    oil.colorNode = vec3(0.006, 0.006, 0.01).add(mix(mix(vec3(0.5, 0.08, 0.5), vec3(0.05, 0.34, 0.6), film), vec3(0.55, 0.4, 0.05), smoothstep(0.62, 0.95, film)).mul(glance.mul(0.5).add(0.04)).mul(smoothstep(0.95, 0.5, rim)).mul(world.look.night ? 0.5 : 1)); oil.opacityNode = smoothstep(0.92, 0.78, rim).mul(0.95);
    const pool = keep(new THREE.PlaneGeometry(4.4, 5.6).rotateX(-Math.PI / 2));
    const orange = keep(new THREE.MeshStandardNodeMaterial({ roughness: 0.55, metalness: 0 })), h: any = uv().y; orange.colorNode = mix(vec3(1, 0.17, 0.015), vec3(0.92, 0.92, 0.9), smoothstep(0.42, 0.45, h).mul(smoothstep(0.68, 0.65, h))); orange.emissiveNode = (orange.colorNode as any).mul(world.look.night ? 0.35 : 0.08);
    const cone = keep(new THREE.CylinderGeometry(0.045, 0.23, 0.74, 14, 1).translate(0, 0.4, 0)), foot = keep(new THREE.BoxGeometry(0.52, 0.05, 0.52).translate(0, 0.025, 0)), rubber = keep(new THREE.MeshStandardNodeMaterial({ color: 0xd2380a, roughness: 0.8 }));
    const face = keep(new THREE.MeshStandardNodeMaterial({ roughness: 0.5, map: keep(board()) })); face.emissiveMap = face.map; face.emissive = new THREE.Color(0xffffff); face.emissiveIntensity = world.look.night ? 0.55 : 0.12;
    const steel = keep(new THREE.MeshStandardNodeMaterial({ color: 0x8d9298, roughness: 0.45, metalness: 0.6 })), plate = keep(new THREE.PlaneGeometry(2.9, 1.45)), rear = keep(new THREE.BoxGeometry(2.95, 1.5, 0.05)), leg = keep(new THREE.BoxGeometry(0.08, 1.2, 0.08));
    for (let i = 0; i < TRAP_MAX; i++) {
      const pud = new THREE.Mesh(pool, oil); pud.renderOrder = 1;
      const cones = new THREE.Group(); for (const [x, z] of ROW) { const c = new THREE.Group(), a = new THREE.Mesh(cone, orange), b = new THREE.Mesh(foot, rubber); a.castShadow = true; c.add(a, b); c.position.set(x, 0, z); cones.add(c); }
      const sign = new THREE.Group(), f = new THREE.Mesh(plate, face), k = new THREE.Mesh(rear, steel); f.position.set(0, 1.55, -0.03); f.rotation.y = Math.PI; k.position.set(0, 1.55, 0); k.castShadow = true; sign.add(f, k);
      for (const x of [-1.1, 1.1]) { const l = new THREE.Mesh(leg, steel); l.position.set(x, 0.5, 0.05); sign.add(l); }
      for (const o of [pud, cones, sign]) { o.visible = false; if (world.reflects && o !== pud) reflected(o); world.scene.add(o); }
      this.spots.push({ oil: pud, cones, sign, broken: false, age: 0 });
    }
  }
  /** Follows the referee's list: puts out what is new, sends what was hit flying. */
  update(dt: number, tick: number) {
    const { track } = this.world;
    for (const s of this.spots) if (s.trap !== undefined && !this.traps.some((t) => t.id === s.trap)) { s.trap = undefined; s.oil.visible = s.cones.visible = s.sign.visible = false; }
    for (const t of this.traps) {
      let s = this.spots.find((x) => x.trap === t.id);
      if (!s) {
        s = this.spots.find((x) => x.trap === undefined); if (!s || !trapLive(t, tick)) continue; s.trap = t.id; s.broken = false; s.age = 0; this.flying = this.flying.filter((f) => f.m.parent !== s!.cones && f.m !== s!.sign);
        const o = [s.oil, s.cones, s.sign][t.kind], { pos, rot } = track.pose(t.s, t.lat, t.kind === 0 ? 0.03 : 0); o.position.set(pos.x, pos.y, pos.z); o.quaternion.set(rot.x, rot.y, rot.z, rot.w); o.visible = true;
        if (t.kind === 1) s.cones.children.forEach((c, i) => { c.position.set(ROW[i][0], 0, ROW[i][1]); c.rotation.set(0, i * 0.7, 0); });
      }
      s.age += dt; const o = [s.oil, s.cones, s.sign][t.kind], left = (t.at + TRAP_LIFE - tick) * DT, grow = Math.min(1, s.age / 0.28), pop = 1 + Math.sin(grow * Math.PI) * 0.18;
      if (!s.broken) o.scale.setScalar(Math.max(0.01, grow * pop * Math.min(1, Math.max(0, left) / 0.5)));
      if (t.hit && t.kind && !s.broken) {
        s.broken = true; o.scale.setScalar(1); const q = o.quaternion, ahead = new THREE.Vector3(0, 0, 1);
        if (t.kind === 1) for (const c of s.cones.children) this.flying.push({ m: c, v: new THREE.Vector3(c.position.x * 2.2 + Math.random() * 3 - 1.5, 4 + Math.random() * 4, 13 + Math.random() * 9), w: new THREE.Vector3(Math.random() * 14, Math.random() * 6, Math.random() * 12 - 6), t: 0 });
        else this.flying.push({ m: o, v: ahead.applyQuaternion(q).multiplyScalar(15).add(new THREE.Vector3(0, 6, 0)), w: new THREE.Vector3(9, 2, 3), t: 0 });
      }
      if (left <= 0 && !s.broken) o.visible = false;
    }
    for (const f of this.flying) { f.t += dt; f.v.y -= 14 * dt; f.m.position.addScaledVector(f.v, dt); f.m.rotation.x += f.w.x * dt; f.m.rotation.y += f.w.y * dt; f.m.rotation.z += f.w.z * dt; if (f.t > 1.6) { if (f.m.parent?.children.length === ROW.length) f.m.parent.visible = false; else f.m.visible = false; } }
    this.flying = this.flying.filter((f) => f.t <= 1.6);
  }
  dispose() { for (const s of this.spots) for (const o of [s.oil, s.cones, s.sign]) o.removeFromParent(); for (const x of this.trash) x.dispose(); }
}
