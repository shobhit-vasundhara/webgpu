import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Joins static meshes that share a material into one mesh per area of the map. Each draw costs the CPU about the same
 *  whatever its size, and on Windows (WebGL through Direct3D) that cost is what limits the frame rate, so hundreds of
 *  small pieces are far slower than a few dozen large ones. Areas keep most of what is off screen from being drawn. */
export function mergeStatic(root: THREE.Object3D, area: number) {
  root.updateMatrixWorld(true);
  const back = new THREE.Matrix4().copy(root.matrixWorld).invert(), sets = new Map<string, THREE.Mesh[]>(), M = new THREE.Matrix4(), c = new THREE.Vector3();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || (m as THREE.InstancedMesh).isInstancedMesh || (m.geometry as THREE.InstancedBufferGeometry).isInstancedBufferGeometry || Array.isArray(m.material) || !m.visible || m.children.length || !m.frustumCulled || m.userData.live) return;
    const g = m.geometry; if (!g.boundingSphere) g.computeBoundingSphere(); c.copy(g.boundingSphere!.center).applyMatrix4(m.matrixWorld);
    const attrs = Object.keys(g.attributes).sort().map((k) => { const a = g.attributes[k]; return `${k}${a.itemSize}${a.normalized}${a.array.constructor.name}`; }).join();
    const key = [m.material.uuid, m.castShadow, m.receiveShadow, m.renderOrder, m.layers.mask, m.userData.reach ?? 0, !!g.index, attrs, Math.floor(c.x / area), Math.floor(c.z / area)].join('|');
    const l = sets.get(key); if (l) l.push(m); else sets.set(key, [m]);
  });
  const still = new THREE.Matrix4();
  for (const list of sets.values()) {
    if (list.length < 2) continue;
    const geos = list.map((m) => { M.multiplyMatrices(back, m.matrixWorld); return M.equals(still) ? m.geometry : m.geometry.clone().applyMatrix4(M); });
    const g = mergeGeometries(geos); if (!g) continue;
    const a = list[0], out = new THREE.Mesh(g, a.material);
    out.castShadow = a.castShadow; out.receiveShadow = a.receiveShadow; out.renderOrder = a.renderOrder; out.layers.mask = a.layers.mask; out.userData = { ...a.userData }; out.matrixAutoUpdate = false;
    for (const m of list) { m.removeFromParent(); m.geometry.dispose(); }
    root.add(out);
  }
}

/** Repeated pieces, such as the posts of a guard rail, are one draw for the whole lap, so all of them are worked out even
 *  when they stand behind the camera. This splits them by area, for graphics that are short of power rather than of draws.
 *  Only for pieces that never move. */
export function splitInstances(root: THREE.Object3D, area: number) {
  const list: THREE.InstancedMesh[] = [], M = new THREE.Matrix4();
  root.traverse((o) => { const m = o as THREE.InstancedMesh; if (m.isInstancedMesh && !m.instanceColor && !m.userData.live && ((m.geometry.index?.count ?? m.geometry.getAttribute('position').count) / 3) * m.count > 4000) list.push(m); });
  for (const m of list) {
    const cells = new Map<string, THREE.Matrix4[]>();
    for (let i = 0; i < m.count; i++) { m.getMatrixAt(i, M); const k = `${Math.floor(M.elements[12] / area)},${Math.floor(M.elements[14] / area)}`, l = cells.get(k); if (l) l.push(M.clone()); else cells.set(k, [M.clone()]); }
    if (cells.size < 2) continue;
    // The same capacity for all: it is written into the shader, and each different one would be compiled separately.
    const room = Math.max(...[...cells.values()].map((l) => l.length));
    for (const l of cells.values()) {
      const p = new THREE.InstancedMesh(m.geometry, m.material, room); l.forEach((x, i) => p.setMatrixAt(i, x)); p.count = l.length;
      p.castShadow = m.castShadow; p.receiveShadow = m.receiveShadow; p.renderOrder = m.renderOrder; p.layers.mask = m.layers.mask; p.userData = { ...m.userData };
      p.position.copy(m.position); p.quaternion.copy(m.quaternion); p.scale.copy(m.scale); p.computeBoundingSphere(); m.parent!.add(p);
    }
    m.removeFromParent(); m.dispose();
  }
}

/** Hides small things once they are too far away to make out. `userData.reach` is the distance in metres, up to which a
 *  mesh (its nearest edge) or a whole group of meshes is drawn. */
export class Reach {
  private items: { mesh: THREE.Object3D; x: number; z: number; r: number; far: number }[] = [];
  constructor(root: THREE.Object3D, readonly base: number) {
    root.updateMatrixWorld(true); const s = new THREE.Sphere();
    root.traverse((o) => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      let far = 0; for (let p: THREE.Object3D | null = m; p && !far; p = p.parent) far = p.userData.reach ?? 0;
      if (!far) return;
      const own = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).boundingSphere : m.geometry.boundingSphere ?? (m.geometry.computeBoundingSphere(), m.geometry.boundingSphere);
      if (own) { s.copy(own).applyMatrix4(m.matrixWorld); this.items.push({ mesh: m, x: s.center.x, z: s.center.z, r: s.radius, far }); }
    });
  }
  /** `scale` 0..1 pulls every limit in when the machine cannot keep up. */
  update(at: THREE.Vector3, scale: number) {
    const k = this.base * scale;
    for (const i of this.items) i.mesh.visible = Math.hypot(i.x - at.x, i.z - at.z) - i.r < i.far * k;
  }
}
