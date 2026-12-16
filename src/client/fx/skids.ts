import * as THREE from 'three/webgpu';
import { attribute, uv, smoothstep, positionWorld } from 'three/tsl';
import { grain } from '../render/noise';

/** Ring buffer of rubber marks. Each wheel lays quads joined edge to edge. */
export class Skids {
  readonly mesh: THREE.Mesh;
  private pos: THREE.BufferAttribute; private dark: THREE.BufferAttribute; private head = 0;
  private last = new Map<number, { l: number[]; r: number[]; k: number; x: number; z: number }>();
  constructor(readonly max = 1600) {
    const g = new THREE.BufferGeometry(), uvs = new Float32Array(max * 8), idx = new Uint32Array(max * 6);
    for (let i = 0; i < max; i++) { uvs.set([0, 0, 1, 0, 0, 1, 1, 1], i * 8); idx.set([0, 1, 2, 1, 3, 2].map((k) => k + i * 4), i * 6); }
    g.setAttribute('position', (this.pos = new THREE.BufferAttribute(new Float32Array(max * 12), 3).setUsage(THREE.DynamicDrawUsage) as THREE.BufferAttribute));
    g.setAttribute('dark', (this.dark = new THREE.BufferAttribute(new Float32Array(max * 4), 1).setUsage(THREE.DynamicDrawUsage) as THREE.BufferAttribute));
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2)); g.setIndex(new THREE.BufferAttribute(idx, 1));
    const m = new THREE.MeshBasicNodeMaterial({ color: 0x060606, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    const e = uv().x.sub(0.5).abs().mul(2);
    m.opacityNode = (attribute('dark', 'float') as any).mul(smoothstep(1, 0.7, e)).mul(grain(positionWorld.mul(9)).mul(0.25).add(0.75));
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 1;
  }
  dispose() { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
  lay(id: number, x: number, y: number, z: number, lx: number, ly: number, lz: number, k: number) {
    const prev = this.last.get(id);
    if (k < 0.12) { this.last.delete(id); return; }
    if (prev && (prev.x - x) ** 2 + (prev.z - z) ** 2 < 0.12) return;
    const w = 0.13, l = [x + lx * w, y + ly * w + 0.018, z + lz * w], r = [x - lx * w, y - ly * w + 0.018, z - lz * w], d = Math.min(0.62, k * 0.7);
    if (prev && (prev.x - x) ** 2 + (prev.z - z) ** 2 < 25) {
      const i = this.head; this.head = (i + 1) % this.max;
      (this.pos.array as Float32Array).set([...prev.l, ...prev.r, ...l, ...r], i * 12);
      (this.dark.array as Float32Array).set([prev.k, prev.k, d, d], i * 4);
      this.pos.addUpdateRange(i * 12, 12); this.dark.addUpdateRange(i * 4, 4);
      this.pos.needsUpdate = this.dark.needsUpdate = true;
    }
    this.last.set(id, { l, r, k: d, x, z });
  }
}
