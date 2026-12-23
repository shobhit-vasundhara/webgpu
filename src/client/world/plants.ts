import * as THREE from 'three/webgpu';
import { attribute, texture, vec2, vec3, vec4, float, mix, floor, fract, cameraPosition, uv, positionGeometry, varying, atan, cameraViewMatrix, time, sin, mod, normalize, smoothstep, fwidth } from 'three/tsl';
import { detail } from '../render/quality';
import type { Assets, PlantMeta } from '../render/assets';
import { extras } from '../render/extras';

/** Metres across one patch, trees and bushes. Smaller skips more, larger means fewer draw calls. Bushes are drawn only
 *  nearby (metres to the nearest edge of the patch), where they can be made out. */
const CELL = 460, BUSH_CELL = 240, BUSH_REACH = 190;
export interface PlantSpot { x: number; y: number; z: number; scale: number; seed: number }

/** `lush` multiplies the leaf colour and lights the canopy softly, for a scan that is too dark and grey as it stands.
 *  Photoscanned plants drawn as two triangles each. The quad turns to the camera (or the light, in shadow passes)
 *  and blends between the two nearest of the baked viewing directions. */
export async function plantMesh(assets: Assets, name: string, spots: PlantSpot[], tint = 0xffffff, sun = new THREE.Vector3(0, 1, 0), lush?: [number, number, number]) {
  const meta = (await assets.json<Record<string, PlantMeta>>('/assets/plants/meta.json'))[name];
  const file = name === 'broad_a' && !detail.lite ? 'broad_a_hd' : name; // it is drawn 25 m wide, and looked blocky at the common size
  const [col, nor] = await Promise.all([assets.image(`/assets/plants/${file}_c.webp`, true), assets.image(`/assets/plants/${file}_n.webp`, false)]);
  const quad = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  // One mesh per patch of map, so plants behind the camera or outside a shadow map cost nothing.
  const bush = name.startsWith('bush'), size = bush ? BUSH_CELL : CELL, cells = new Map<string, PlantSpot[]>();
  for (const s of spots) { const k = `${Math.floor(s.x / size)},${Math.floor(s.z / size)}`, l = cells.get(k); if (l) l.push(s); else cells.set(k, [s]); }
  const patch = (spots: PlantSpot[]) => {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', quad.getAttribute('position')); g.setAttribute('uv', quad.getAttribute('uv')); g.setAttribute('normal', quad.getAttribute('normal'));
    g.setIndex(quad.getIndex());
    const a = new Float32Array(spots.length * 4), b = new Float32Array(spots.length);
    spots.forEach((s, i) => { a.set([s.x, s.y, s.z, s.scale], i * 4); b[i] = s.seed; });
    g.setAttribute('spot', new THREE.InstancedBufferAttribute(a, 4)); g.setAttribute('seed', new THREE.InstancedBufferAttribute(b, 1));
    g.instanceCount = spots.length;
    const box = new THREE.Box3(), v = new THREE.Vector3();
    for (const s of spots) { const w = meta.radius * s.scale; box.expandByPoint(v.set(s.x - w, s.y, s.z - w)); box.expandByPoint(v.set(s.x + w, s.y + meta.height * s.scale, s.z + w)); }
    g.boundingBox = box; g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    return g;
  };

  const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, metalness: 0, roughness: lush ? 1 : 0.85, alphaTest: detail.lite ? 0.42 : 0.04 });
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
  const raw: any = detail.lite ? texture(col, ua) : mix(texture(col, ua), texture(col, ub), blend);
  // Leaves only: bark is redder than it is green.
  const leaf = smoothstep(-0.01, 0.015, raw.g.sub(raw.r)), c: any = lush ? vec4(raw.rgb.mul(mix(vec3(1.15), vec3(...lush), leaf)), raw.a) : raw;
  const hue = fract(vSeed.mul(7.3)); // some plants lean yellow, some blue-green
  m.colorNode = vec4(c.rgb.mul(vec3(...new THREE.Color(tint).toArray())).mul(mix(vec3(0.92, 1.0, 0.95), vec3(1.16, 1.06, 0.82), hue)).mul(vSeed.mul(0.45).add(0.88)), 1);
  // The leaf edge is sharpened to one pixel and handed to multisampling as coverage. Raw texture alpha left a ragged,
  // blocky outline and speckled holes inside the canopy.
  m.opacityNode = detail.lite ? c.a : c.a.sub(0.42).div(fwidth(c.a).max(0.001)).add(0.5).clamp(0, 1);
  // Shadow passes look only at colour alpha (fixed at 1 above), so without this each tree cast its whole card: a hard slab.
  m.maskShadowNode = texture(col, ua).a.greaterThan(0.42) as any;
  const nr: any = detail.lite ? vec3(0, 0, 1) : mix(texture(nor, ua).xyz, texture(nor, ub).xyz, blend).mul(2).sub(1);
  const nt: any = lush ? nr.mul(vec3(0.6, 0.45, 0.6)).add(vec3(0, 0.35, 0)) : nr;
  const R = vec3(vDir.y, 0, vDir.x.negate()), F = vec3(vDir.x, 0, vDir.y);
  // Bias upward: canopies scatter light, so raw leaf normals look too harsh.
  const nw = normalize(R.mul(nt.x).add(vec3(0, 1, 0).mul(nt.y.add(0.45))).add(F.mul(nt.z)));
  m.normalNode = cameraViewMatrix.mul(vec4(nw, 0)).xyz.normalize();
  // The light tiers have no leaf normals to catch the sun with, and left as dark as this trees became black cut-outs.
  m.aoNode = detail.lite ? uv().y.mul(0.4).add(0.7) : uv().y.mul(0.6).add(0.4);
  // Light through the leaves: plants between the camera and the sun glow, strongest at the top, instead of going flat and dark.
  const flat = new THREE.Vector2(sun.x, sun.z).normalize(), behind = smoothstep(-0.2, 1, vDir.x.mul(-flat.x).add(vDir.y.mul(-flat.y)));
  m.emissiveNode = c.rgb.mul(vec3(1.0, 1.05, 0.55)).mul(behind.mul(0.3).add(detail.lite ? 0.2 : 0.07)).mul(uv().y.mul(0.7).add(0.3));
  const group = new THREE.Group(); if (bush) group.userData.reach = BUSH_REACH;
  for (const list of cells.values()) { const mesh = new THREE.Mesh(patch(list), m); mesh.castShadow = true; mesh.receiveShadow = false; mesh.matrixAutoUpdate = false; group.add(mesh); }
  await extras.on?.plants({ name, spots, assets, group, material: m, height: meta.height, tint, lush, sun });
  return group;
}
