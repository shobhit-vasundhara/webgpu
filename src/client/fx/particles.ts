import * as THREE from 'three/webgpu';
import { attribute, cameraViewMatrix, cameraProjectionMatrix, positionGeometry, vec2, vec4, uv, smoothstep, varying, vec3, cos, sin } from 'three/tsl';
import { grain } from '../render/noise';

export interface Emit { x: number; y: number; z: number; vx: number; vy: number; vz: number; size: number; grow: number; life: number; r: number; g: number; b: number; a: number; drag: number; gravity: number }

/** Pooled billboards updated on the CPU and drawn in one call. No allocation after construction. */
class Pool {
  readonly mesh: THREE.Mesh;
  private p: Float32Array; private c: Float32Array; private v: Float32Array; private k: Float32Array; private head = 0;
  private ap: THREE.InstancedBufferAttribute; private ac: THREE.InstancedBufferAttribute;
  constructor(readonly max: number, soft: boolean) {
    this.p = new Float32Array(max * 4); this.c = new Float32Array(max * 4); this.v = new Float32Array(max * 4); this.k = new Float32Array(max * 6);
    const g = new THREE.InstancedBufferGeometry(), q = new THREE.PlaneGeometry(1, 1);
    g.setAttribute('position', q.getAttribute('position')); g.setAttribute('uv', q.getAttribute('uv')); g.setAttribute('normal', q.getAttribute('normal')); g.setIndex(q.getIndex());
    g.setAttribute('pp', (this.ap = new THREE.InstancedBufferAttribute(this.p, 4))); g.setAttribute('pc', (this.ac = new THREE.InstancedBufferAttribute(this.c, 4)));
    this.ap.setUsage(THREE.DynamicDrawUsage); this.ac.setUsage(THREE.DynamicDrawUsage);
    g.instanceCount = max;
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: soft ? THREE.NormalBlending : THREE.AdditiveBlending, fog: soft });
    const pp: any = attribute('pp', 'vec4'), pc: any = attribute('pc', 'vec4');
    const a = pp.x.mul(3.7).add(pp.z.mul(1.9)).mul(soft ? 0.08 : 0), rot = vec2(positionGeometry.x.mul(cos(a)).sub(positionGeometry.y.mul(sin(a))), positionGeometry.x.mul(sin(a)).add(positionGeometry.y.mul(cos(a))));
    m.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(pp.xyz, 1)).add((vec4 as any)(rot.mul(pp.w), 0, 0)));
    const col: any = varying(pc), d = uv().sub(0.5).length().mul(2);
    const n = soft ? grain((vec3 as any)(uv().x.mul(3.2), uv().y.mul(3.2), col.a.mul(2).add(col.r.mul(9)))).mul(0.5).add(0.62) : 1;
    m.colorNode = col.rgb;
    m.opacityNode = smoothstep(1, soft ? 0.0 : 0.3, d).mul(col.a).mul(n);
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 6;
  }
  emit(e: Emit) {
    const i = this.head; this.head = (i + 1) % this.max;
    this.p.set([e.x, e.y, e.z, e.size], i * 4); this.v.set([e.vx, e.vy, e.vz, e.life], i * 4);
    this.c.set([e.r, e.g, e.b, e.a], i * 4); this.k.set([e.life, e.grow, e.a, e.drag, e.gravity, 0], i * 6);
  }
  update(dt: number) {
    const { p, v, c, k } = this;
    for (let i = 0, o = 0, q = 0; i < this.max; i++, o += 4, q += 6) {
      if (v[o + 3] <= 0) { if (p[o + 3]) p[o + 3] = 0; continue; }
      v[o + 3] -= dt;
      const f = Math.max(0, v[o + 3] / k[q]), d = Math.exp(-k[q + 3] * dt);
      v[o] *= d; v[o + 1] = v[o + 1] * d - k[q + 4] * dt; v[o + 2] *= d;
      p[o] += v[o] * dt; p[o + 1] += v[o + 1] * dt; p[o + 2] += v[o + 2] * dt; p[o + 3] += k[q + 1] * dt;
      c[o + 3] = k[q + 2] * f * Math.min(1, (1 - f) * 8 + 0.25);
    }
    this.ap.needsUpdate = this.ac.needsUpdate = true;
  }
}

export class Particles {
  readonly group = new THREE.Group();
  private smoke: Pool; private sparks: Pool;
  dispose() { this.group.removeFromParent(); for (const { mesh } of [this.smoke, this.sparks]) { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); } }
  constructor(max: number, private ambient: number) {
    this.smoke = new Pool(max, true); this.sparks = new Pool(Math.ceil(max / 2), false);
    this.group.add(this.smoke.mesh, this.sparks.mesh);
  }
  /** `power` 0..1: how hard a drift is driven. Spinning tyres leave denser smoke that hangs and billows behind the car. */
  tyre(x: number, y: number, z: number, vx: number, vz: number, k: number, dirt: boolean, power = 0) {
    const j = () => Math.random() - 0.5, l = this.ambient * (0.85 + Math.random() * 0.25);
    const c = dirt ? [0.5 * l, 0.39 * l, 0.28 * l] : [0.86 * l, 0.85 * l, 0.86 * l];
    // Smoke off a spinning tyre is dragged along in the car's wake before it stops and spreads.
    const p = dirt ? 0 : power, carry = 0.22 + 0.4 * p, spread = 1.6 + 1.2 * p;
    this.smoke.emit({ x: x + j() * 0.2, y: y + 0.12, z: z + j() * 0.2, vx: vx * carry + j() * spread, vy: 0.5 + Math.random() * (0.9 + 0.7 * p), vz: vz * carry + j() * spread, size: 0.45 + 0.25 * p, grow: dirt ? 2.4 : 3.1 + 0.9 * p, life: (0.7 + Math.random() * 0.7) * (1 + 0.45 * p), r: c[0], g: c[1], b: c[2], a: (dirt ? 0.3 : 0.2 + 0.2 * p) * k, drag: 1.7, gravity: dirt ? 0.8 : -0.25 });
  }
  spark(x: number, y: number, z: number, vx: number, vy: number, vz: number) {
    const j = () => (Math.random() - 0.5) * 5;
    this.sparks.emit({ x, y, z, vx: vx * 0.75 + j(), vy: vy + Math.random() * 4, vz: vz * 0.75 + j(), size: 0.07, grow: -0.05, life: 0.25 + Math.random() * 0.4, r: 9, g: 4.2, b: 1.1, a: 1, drag: 0.6, gravity: 12 });
  }
  ember(x: number, y: number, z: number, vx: number, vy: number, vz: number) {
    const j = () => (Math.random() - 0.5) * 4;
    this.sparks.emit({ x, y, z, vx: vx + j(), vy: vy + j() * 0.5 + 0.6, vz: vz + j(), size: 0.045, grow: -0.04, life: 0.25 + Math.random() * 0.45, r: 8, g: 3.4, b: 0.8, a: 1, drag: 0.9, gravity: 5 });
  }
  /** The bomb going off: a fireball, burning debris and a column of dark smoke, all from the same two pools. */
  blast(x: number, y: number, z: number, vx: number, vz: number) {
    const j = () => Math.random() - 0.5;
    for (let i = 0; i < 26; i++) this.sparks.emit({ x: x + j(), y: y + 0.3 + j() * 0.6, z: z + j(), vx: vx * 0.3 + j() * 13, vy: 2 + Math.random() * 9, vz: vz * 0.3 + j() * 13, size: 0.9 + Math.random() * 1.3, grow: 2.6, life: 0.25 + Math.random() * 0.4, r: 4.5, g: 1.1 + Math.random() * 0.8, b: 0.16, a: 0.34, drag: 3.2, gravity: -2 });
    for (let i = 0; i < 46; i++) this.sparks.emit({ x, y: y + 0.4, z, vx: vx * 0.4 + j() * 34, vy: 4 + Math.random() * 16, vz: vz * 0.4 + j() * 34, size: 0.12, grow: -0.06, life: 0.6 + Math.random() * 0.9, r: 9, g: 3.6, b: 0.7, a: 1, drag: 0.5, gravity: 14 });
    for (let i = 0; i < 24; i++) { const c = this.ambient * (0.1 + Math.random() * 0.12); this.smoke.emit({ x: x + j() * 2, y: y + 0.4, z: z + j() * 2, vx: vx * 0.25 + j() * 6, vy: 2 + Math.random() * 6, vz: vz * 0.25 + j() * 6, size: 1.2, grow: 3.4, life: 1.2 + Math.random() * 1.4, r: c, g: c, b: c, a: 0.6, drag: 1.6, gravity: -1 }); }
  }
  update(dt: number) { this.smoke.update(dt); this.sparks.update(dt); }
}
