import * as THREE from 'three/webgpu';
import { attribute, texture, vec2, vec3, vec4, float, mix, floor, fract, cameraPosition, uv, positionGeometry, varying, atan, cameraViewMatrix, time, sin, mod, normalize, smoothstep } from 'three/tsl';
import { detail } from '../render/quality';
import type { Assets, PlantMeta } from '../render/assets';

export interface PlantSpot { x: number; y: number; z: number; scale: number; seed: number }

/** Photoscanned plants drawn as two triangles each. The quad turns to the camera (or the light, in shadow passes)
 *  and blends between the two nearest of the baked viewing directions. */
export async function plantMesh(assets: Assets, name: string, spots: PlantSpot[], tint = 0xffffff) {
  const meta = (await assets.json<Record<string, PlantMeta>>('/assets/plants/meta.json'))[name];
  const [col, nor] = await Promise.all([assets.image(`/assets/plants/${name}_c.webp`, true), assets.image(`/assets/plants/${name}_n.webp`, false)]);
  const g = new THREE.InstancedBufferGeometry(), quad = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  g.setAttribute('position', quad.getAttribute('position')); g.setAttribute('uv', quad.getAttribute('uv')); g.setAttribute('normal', quad.getAttribute('normal'));
  g.setIndex(quad.getIndex());
  const a = new Float32Array(spots.length * 4), b = new Float32Array(spots.length);
  spots.forEach((s, i) => { a.set([s.x, s.y, s.z, s.scale], i * 4); b[i] = s.seed; });
  g.setAttribute('spot', new THREE.InstancedBufferAttribute(a, 4)); g.setAttribute('seed', new THREE.InstancedBufferAttribute(b, 1));
  g.instanceCount = spots.length;

  const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, metalness: 0, roughness: 0.85, alphaTest: 0.42 });
  m.alphaToCoverage = true;
  const spot: any = attribute('spot', 'vec4'), seed: any = attribute('seed', 'float');
  const toCam = cameraPosition.xz.sub(spot.xz), dir = toCam.div(toCam.length().max(0.01));
  const right = vec3(dir.y, 0, dir.x.negate());
  const sway = sin(time.mul(1.3).add(seed.mul(40))).mul(positionGeometry.y.pow(2)).mul(0.018).mul(meta.height);
  m.positionNode = spot.xyz.add(right.mul(positionGeometry.x.mul(meta.radius * 2).add(sway)).mul(spot.w)).add((vec3 as any)(0, positionGeometry.y.mul(meta.height).mul(spot.w), 0));

  const vDir: any = varying(dir), vSeed: any = varying(seed);
  // Which baked view faces the camera, with a per-plant rotation.
  const turn = fract(atan(vDir.x, vDir.y).div(2 * Math.PI).add(vSeed)).mul(meta.views);
  const v0: any = floor(turn), t = fract(turn);
  const cell = (v: any): any => { const k = mod(v, meta.views); return vec2(uv().x.add(mod(k, meta.cols)).div(meta.cols), float(1).sub(floor(k.div(meta.cols)).add(float(1).sub(uv().y.clamp(0.002, 0.998))).div(meta.rows))); };
  const ua = cell(v0), ub = cell(v0.add(1));
  const blend = smoothstep(0.3, 0.7, t);
  const c: any = detail.lite ? texture(col, ua) : mix(texture(col, ua), texture(col, ub), blend);
  m.colorNode = vec4(c.rgb.mul(vec3(...new THREE.Color(tint).toArray())).mul(vSeed.mul(0.45).add(0.8)), 1);
  m.opacityNode = c.a;
  const nt: any = detail.lite ? vec3(0, 0, 1) : mix(texture(nor, ua).xyz, texture(nor, ub).xyz, blend).mul(2).sub(1);
  const R = vec3(vDir.y, 0, vDir.x.negate()), F = vec3(vDir.x, 0, vDir.y);
  // Bias upward: canopies scatter light, so raw leaf normals look too harsh.
  const nw = normalize(R.mul(nt.x).add(vec3(0, 1, 0).mul(nt.y.add(0.45))).add(F.mul(nt.z)));
  m.normalNode = cameraViewMatrix.mul(vec4(nw, 0)).xyz.normalize();
  m.aoNode = uv().y.mul(0.6).add(0.4);
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false; mesh.castShadow = true; mesh.receiveShadow = false;
  return mesh;
}
