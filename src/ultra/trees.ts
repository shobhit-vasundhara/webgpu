import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, cameraViewMatrix, float, fract, interleavedGradientNoise, mix, normalize, normalLocal, positionLocal, positionWorld, screenCoordinate, sin, smoothstep, texture, time, uniform, uv, varying, vec3, vec4 } from 'three/tsl';
import type { PlantContext } from '../client/render/extras';
import { DETAIL } from './layers';

/** Scanned trees with real depth (tools/build-ultra-trees.mjs). The flat cards take over beyond `NEAR` metres. */
const MODELS = new Set(['fir_a', 'fir_b', 'broad_a', 'broad_b', 'broad_c']), FADE = 3;
/** Where the player looks from. Shadow passes have a camera of their own, so this is kept by hand. */
const eye = uniform(new THREE.Vector3()), near = uniform(62);
export const setNear = (m: number) => { near.value = m; };
/** 1 close by, 0 where the cards stand instead; the two swap through a fine screen-door so that nothing pops. */
const closeness = (at: any): any => smoothstep(near, near.sub(FADE), at.xz.sub((eye as any).xz).length());
const door = () => interleavedGradientNoise(screenCoordinate.xy);

export class Trees {
  private sets: { spots: PlantContext['spots']; data: THREE.InstancedBufferAttribute; seed: THREE.InstancedBufferAttribute; geos: THREE.InstancedBufferGeometry[] }[] = [];
  private last = new THREE.Vector3(1e9, 0, 0); private lookAt = new THREE.Vector3(); private look = new THREE.Vector3(); private cone = 0;

  static has(name: string) { return MODELS.has(name); }
  /** Cards step aside near the player, except in shadow maps and in the car's paint, where they are all that is needed. */
  static cards(group: THREE.Group, m: any, fir: boolean, swap: boolean) {
    // The cards are lit flat, so a conifer wood came out lime: bring it to the tone of the trees in front of it.
    if (fir) { m.colorNode = vec4(m.colorNode.rgb.mul(vec3(0.44, 0.5, 0.42)), 1); m.emissiveNode = m.emissiveNode.mul(0.45); }
    else { m.colorNode = vec4(m.colorNode.rgb.mul(vec3(0.56, 0.6, 0.52)), 1); m.emissiveNode = m.emissiveNode.mul(0.7); }
    const whole = m.clone(); whole.maskShadowNode = m.maskShadowNode; // the version seen in reflections
    group.userData.reflection = whole; if (!swap) return; // flat cards all the way to the camera
    const spot: any = attribute('spot', 'vec4'), k: any = varying(closeness(spot));
    m.opacityNode = m.opacityNode.mul(door().greaterThanEqual(k).select(1, 0));
  }
  async add(c: PlantContext) {
    const { scene } = await c.assets.model(`/assets/ultra/trees/${c.name}.glb`), most = 110;
    const data = new THREE.InstancedBufferAttribute(new Float32Array(most * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute, seed = new THREE.InstancedBufferAttribute(new Float32Array(most), 1).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute, geos: THREE.InstancedBufferGeometry[] = [];
    scene.updateMatrixWorld(true);
    const parts: THREE.Mesh[] = []; scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) parts.push(o as THREE.Mesh); });
    for (const p of parts) {
      const src = p.geometry.clone(), g = new THREE.InstancedBufferGeometry();
      // Positions are packed as short integers that only the model's own matrix unpacks: to plain numbers first.
      const raw = src.getAttribute('position'), full = new Float32Array(raw.count * 3); for (let i = 0; i < raw.count; i++) full.set([raw.getX(i), raw.getY(i), raw.getZ(i)], i * 3);
      src.setAttribute('position', new THREE.BufferAttribute(full, 3)); src.getAttribute('position').applyMatrix4(p.matrixWorld);
      for (const k of ['position', 'normal', 'uv', 'color']) g.setAttribute(k, src.getAttribute(k)); g.setIndex(src.getIndex());
      g.setAttribute('spot', data); g.setAttribute('seed', seed); g.instanceCount = 0; geos.push(g);
      const map = (p.material as THREE.MeshStandardMaterial).map!, leaf = (p.material as THREE.Material).name === 'leaf'; map.anisotropy = 8;
      const mesh = new THREE.Mesh(g, treeMaterial(map, leaf, c)); mesh.frustumCulled = false; mesh.castShadow = false; mesh.receiveShadow = !leaf; mesh.matrixAutoUpdate = false; mesh.userData.unprobed = true; mesh.layers.set(DETAIL); c.group.add(mesh);
    }
    this.sets.push({ spots: c.spots, data, seed, geos });
  }
  update(camera: THREE.Camera) {
    eye.value.copy(camera.position); camera.getWorldDirection(this.look);
    // Which trees are close changes slowly; look again every few metres or when the view swings round.
    if (this.last.distanceToSquared(camera.position) < 4 && this.lookAt.dot(this.look) > 0.9995) return;
    this.last.copy(camera.position); this.lookAt.copy(this.look);
    // Only trees in view: their shadows and reflections come from the flat cards.
    const R = near.value + 3, c = camera as THREE.PerspectiveCamera; this.cone = Math.cos(Math.atan(Math.tan((c.fov * Math.PI) / 360) * c.aspect) + 0.06) * Math.hypot(this.look.x, this.look.z);
    for (const s of this.sets) {
      const found: { d: number; s: PlantContext['spots'][number] }[] = [];
      for (const t of s.spots) { const x = t.x - camera.position.x, z = t.z - camera.position.z; if (Math.abs(x) > R || Math.abs(z) > R) continue; const d = Math.hypot(x, z); if (d < R && (d < 9 || x * this.look.x + z * this.look.z > d * this.cone - 7 * t.scale)) found.push({ d, s: t }); }
      const most = s.seed.count; if (found.length > most) { found.sort((a, b) => a.d - b.d); found.length = most; }
      found.forEach(({ s: t }, i) => { (s.data.array as Float32Array).set([t.x, t.y, t.z, t.scale], i * 4); (s.seed.array as Float32Array)[i] = t.seed; });
      s.data.needsUpdate = s.seed.needsUpdate = true; for (const g of s.geos) g.instanceCount = found.length;
    }
  }
}

function treeMaterial(map: THREE.Texture, leaf: boolean, c: PlantContext) {
  // Leaves are many thin layers over one another, so each must be cheap: plain diffuse light, no shadow lookup. Their
  // stored depth in the crown does the shading, and a shadow from the tree's own flat card would split it down the middle.
  const m: any = leaf ? new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide }) : new THREE.MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0 });
  const fir = c.name.startsWith('fir'); m.alphaToCoverage = true;
  const spot: any = attribute('spot', 'vec4'), seed: any = attribute('seed', 'float'), info: any = attribute('color', 'vec3'), turn = seed.mul(-2 * Math.PI), co = turn.cos(), si = turn.sin();
  const spin = (v: any) => vec3(v.x.mul(co).add(v.z.mul(si)), v.y, v.z.mul(co).sub(v.x.mul(si)));
  const p: any = positionLocal, high = p.y.div(c.height).clamp(0, 1), gust = sin(time.mul(1.3).add(seed.mul(40))).mul(high.mul(high)).mul(0.016).mul(c.height);
  const flutter = leaf ? sin(time.mul(4.2).add(p.x.mul(3.1)).add(p.y.mul(2.3)).add(seed.mul(20))).mul(info.y).mul(0.012) : float(0);
  m.positionNode = spin(p).add((vec3 as any)(gust.add(flutter), flutter, gust.mul(0.6))).mul(spot.w).add(spot.xyz);
  const pass: any = varying, n = pass(spin(normalLocal)), k = pass(closeness(spot)), vSeed = pass(seed), shade = pass(info.x), t: any = texture(map, uv());
  m.normalNode = (cameraViewMatrix as any).mul((vec4 as any)((normalize as any)(n), 0)).xyz.normalize();
  const hue = fract(vSeed.mul(7.3)), tint: any = vec3(...new THREE.Color(c.tint).toArray()).mul(mix(vec3(0.92, 1.0, 0.95), vec3(1.16, 1.06, 0.82), hue)).mul(vSeed.mul(0.45).add(0.88));
  const lush: any = c.lush ? (leaf ? vec3(...c.lush) : vec3(1.15)) : vec3(1), col: any = t.rgb.mul(tint).mul(lush);
  m.colorNode = vec4(leaf ? col.mul(shade.mul(0.95).add(0.3).mul(fir ? vec3(1.15, 1.22, 1.12) : c.lush ? vec3(0.78, 0.74, 0.82) : vec3(0.95, 1.06, 1.05))) : col, 1);
  // Crown depth darkens skylight fully and sunlight a little.
  m.aoNode = shade.mul(0.9).add(0.1);
  if (leaf) {
    const a = t.a.sub(0.42).div(t.a.fwidth().max(0.001)).add(0.5).clamp(0, 1), here = door().lessThan(k).select(1, 0);
    m.opacityNode = a.mul(here);
    // Sunlight through the needles and leaves, seen when looking toward the sun.
    const v: any = positionWorld.sub(cameraPosition).normalize(), s = c.sun.clone().normalize(), through = v.dot(vec3(s.x, s.y, s.z)).mul(0.5).add(0.5).pow(3);
    m.emissiveNode = col.mul(vec3(1.05, 1.1, 0.45)).mul(through.mul(fir ? 0.6 : 0.4).add(0.08)).mul(shade.mul(shade))
      .add(col.mul(mix(vec3(0.1, 0.095, 0.07), vec3(0.34, 0.4, 0.5), (normalize as any)(n).y.mul(0.5).add(0.5))).mul(shade.mul(0.8).add(0.2))); // skylight
  } else { m.opacityNode = door().lessThan(k).select(1, 0); }
  return m;
}
