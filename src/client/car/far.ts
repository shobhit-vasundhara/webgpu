import * as THREE from 'three/webgpu';
import { attribute, mix, uniform, vec3 } from 'three/tsl';

/** Cars seen from a distance, boiled down to one draw per moving part. A detailed car is 10 to 60 separate materials, and
 *  issuing those draws is the main cost of a full grid on Windows. Here every material becomes numbers on the vertices
 *  (colour, finish, lamps), so the body is one mesh and each wheel another. */

type Finish = { color: THREE.Color; rough: number; metal: number; paint?: boolean; tail?: number; head?: number };
function finish(s: THREE.MeshStandardMaterial): Finish {
  const n = s.name, c = (h: number) => new THREE.Color(h);
  if (n.startsWith('Paint 1')) return { color: c(0xffffff), rough: 0.3, metal: 0.45, paint: true };
  if (n.startsWith('Paint 2')) return { color: c(0x0d0e10), rough: 0.35, metal: 0.2 };
  if (n.startsWith('Glass')) return { color: c(0x05070a), rough: 0.08, metal: 0 };
  if (n.startsWith('Tire')) return { color: c(0x131314), rough: 0.86, metal: 0 };
  if (n === 'Rim1') return { color: c(0x17181a), rough: 0.35, metal: 0.6 };
  if (n === 'Rim2') return { color: c(0x9a9da2), rough: 0.26, metal: 0.7 };
  if (n === 'Brakelight Side') return { color: c(0x4a0303), rough: 0.15, metal: 0, tail: 0.25 };
  if (/^(Brakelight|Signallight|Tail)/.test(n)) return { color: c(0x8a0a08), rough: 0.2, metal: 0, tail: 1 };
  if (n === 'Headlight') return { color: c(0xdfe6ea), rough: 0.15, metal: 0, head: 1 };
  return { color: s.color.clone(), rough: Math.max(0.3, s.roughness), metal: s.metalness };
}

/** True when the model carries no textures, as the built far models do. */
export function plain(src: THREE.Object3D) {
  let ok = true; src.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && (Array.isArray(m.material) || (m.material as THREE.MeshStandardMaterial).map)) ok = false; });
  return ok;
}

const cache = new WeakMap<THREE.Object3D, Map<string, THREE.BufferGeometry>>();
/** Merges all meshes under `parts` into one geometry, in the frame of `base`. Cached: cars of one model share it. */
export function flatten(src: THREE.Object3D, key: string, parts: THREE.Object3D[], base?: THREE.Object3D): THREE.BufferGeometry {
  const known = cache.get(src) ?? new Map<string, THREE.BufferGeometry>(); cache.set(src, known);
  const hit = known.get(key); if (hit) return hit;
  src.updateWorldMatrix(true, true);
  const inv = new THREE.Matrix4().copy((base ?? src).matrixWorld).invert(), list: THREE.Mesh[] = [];
  for (const p of parts) p.traverse((o) => { if ((o as THREE.Mesh).isMesh) list.push(o as THREE.Mesh); });
  const verts = list.reduce((a, m) => a + m.geometry.getAttribute('position').count, 0);
  const pos = new Float32Array(verts * 3), nor = new Float32Array(verts * 3), tint = new Uint8Array(verts * 4), fin = new Uint8Array(verts * 4), idx: number[] = [];
  const M = new THREE.Matrix4(), N = new THREE.Matrix3(), v = new THREE.Vector3(); let at = 0;
  // Square root in, square back in the shader: eight bits are too coarse for dark linear colours otherwise.
  const b8 = (x: number) => Math.round(Math.sqrt(Math.min(1, Math.max(0, x))) * 255);
  for (const m of list) {
    const g = m.geometry, P = g.getAttribute('position'), Q = g.getAttribute('normal'), C = g.getAttribute('color'), f = finish(m.material as THREE.MeshStandardMaterial), I = g.getIndex();
    M.multiplyMatrices(inv, m.matrixWorld); N.getNormalMatrix(M);
    // The stained body colour only stands in for the plain dark bodywork.
    const stained = C && (m.material as THREE.Material).name === 'Dark' && m.parent?.name === 'Body';
    for (let i = 0; i < P.count; i++) {
      const k = at + i; v.fromBufferAttribute(P, i).applyMatrix4(M).toArray(pos, k * 3); v.fromBufferAttribute(Q, i).applyMatrix3(N).normalize().toArray(nor, k * 3);
      tint.set(stained ? [b8(C.getX(i)), b8(C.getY(i)), b8(C.getZ(i)), 0] : [b8(f.color.r), b8(f.color.g), b8(f.color.b), f.paint ? 255 : 0], k * 4);
      fin.set([(stained ? 0.34 : f.rough) * 255, (stained ? 0.1 : f.metal) * 255, (f.tail ?? 0) * 255, (f.head ?? 0) * 255], k * 4);
    }
    if (I) for (let i = 0; i < I.count; i++) idx.push(at + I.getX(i)); else for (let i = 0; i < P.count; i++) idx.push(at + i);
    at += P.count;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('tint', new THREE.BufferAttribute(tint, 4, true)); g.setAttribute('finish', new THREE.BufferAttribute(fin, 4, true)); g.setIndex(idx);
  known.set(key, g); return g;
}

type Num = ReturnType<typeof uniform<'float', number>>;
export function farMaterial(paint: any, brake: Num, head: Num, sky: Num, glow: (albedo: any) => any) {
  const m = new THREE.MeshStandardNodeMaterial({ side: THREE.FrontSide }), t: any = attribute('tint', 'vec4'), f: any = attribute('finish', 'vec4');
  const c = mix(t.rgb.mul(t.rgb), paint, t.a);
  m.colorNode = c; m.roughnessNode = f.x; m.metalnessNode = f.y; m.aoNode = sky as any;
  m.emissiveNode = glow(c).add(vec3(1, 0.02, 0.01).mul((brake as any).mul(4.5).add(0.9)).mul(f.z)).add(vec3(0.85, 0.93, 1).mul((head as any).mul(3)).mul(f.w));
  return m;
}
