import * as THREE from 'three/webgpu';
import { attribute, cameraProjectionMatrix, cos, float, fract, mix, positionGeometry, sin, smoothstep, uniform, uv, vec3, vec4 } from 'three/tsl';

/** Streaks of air rushing past the camera while the nitro burns. One draw of a few dozen slivers placed by the vertex
 *  shader, outside the car's silhouette, and nothing at all when the car is not boosting. */
export class Wind {
  readonly mesh: THREE.Mesh;
  private amount = uniform(0); private run = uniform(0);
  constructor(count = 44) {
    const q = new THREE.PlaneGeometry(1, 1), g = new THREE.InstancedBufferGeometry(), seed = new Float32Array(count * 4).map(() => Math.random());
    g.setAttribute('position', q.getAttribute('position')); g.setAttribute('uv', q.getAttribute('uv')); g.setAttribute('normal', q.getAttribute('normal')); g.setIndex(q.getIndex());
    g.setAttribute('seed', new THREE.InstancedBufferAttribute(seed, 4)); g.instanceCount = count;
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
    const s: any = attribute('seed', 'vec4'), a: any = s.x.mul(Math.PI * 2), r: any = s.y.mul(4.5).add(2.6), f: any = fract(s.z.add(this.run.mul(s.w.mul(0.6).add(0.7))));
    const side: any = positionGeometry.x.mul(s.w.mul(0.012).add(0.012)), z: any = (mix as any)(float(-42), float(-0.5), f).add(positionGeometry.y.mul(s.w.mul(3).add(2.5)));
    m.vertexNode = cameraProjectionMatrix.mul((vec4 as any)(cos(a).mul(r).sub(sin(a).mul(side)), sin(a).mul(r).add(cos(a).mul(side)), z, 1));
    m.colorNode = vec3(0.75, 0.88, 1);
    m.opacityNode = smoothstep(0, 0.5, uv().y).mul(smoothstep(1, 0.6, uv().y)).mul((smoothstep(0.05, 0.5, f) as any).toVarying()).mul(this.amount).mul(0.4);
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 7; this.mesh.visible = false;
  }
  /** `speed` in m/s. */
  update(dt: number, amount: number, speed: number) { this.amount.value = amount; this.run.value += (dt * speed) / 42; this.mesh.visible = amount > 0.03; }
  dispose() { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}
