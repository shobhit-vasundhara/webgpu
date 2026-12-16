import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, cameraViewMatrix, float, floor, fract, hash, instanceIndex, ivec2, mix, mx_noise_float, normalize, positionWorld, sin, smoothstep, texture, textureLoad, time, uniform, varying, vec2, vec3, vec4 } from 'three/tsl';
import type { SceneContext } from '../client/render/extras';
import { DETAIL } from './layers';
import { rng } from '../shared/math';
import { CELL } from '../client/world/heightfield';

/** `side` is the width of the patch, which lies mostly ahead of the camera; `from` and `to` are distances from the eye. */
interface Ring { side: number; per: number; blades: number; size: number; from: number; to: number }
const RINGS: Record<string, Ring[]> = {
  'real-lite': [{ side: 46, per: 170, blades: 6, size: 1.1, from: 0, to: 38 }],
  real: [{ side: 44, per: 200, blades: 7, size: 1, from: 0, to: 37 }, { side: 120, per: 190, blades: 5, size: 2, from: 30, to: 100 }],
  'real-max': [{ side: 64, per: 340, blades: 8, size: 1, from: 0, to: 54 }, { side: 180, per: 320, blades: 5, size: 1.8, from: 44, to: 150 }],
};

/** Real blades of grass. A fixed set of tufts is laid out around the camera and wraps as it moves, so the whole map is
 *  covered for the price of one patch. Each tuft finds its own ground height, and takes the colour of the ground it
 *  stands on, which is why blades and distant texture read as one lawn. */
export class Grass {
  private centres: [THREE.Vector2, number][] = []; private meshes: THREE.Mesh[] = []; private map: THREE.DataTexture; private look = new THREE.Vector3();
  constructor(c: SceneContext) {
    this.map = plan(c);
    for (const r of RINGS[c.quality.name] ?? RINGS.real) { const m = this.ring(c, r); this.meshes.push(m); c.scene.add(m); }
    if (c.track.def.theme === 'circuit') this.verge(c, c.quality.name === 'real-max' ? 26 : c.quality.name === 'real' ? 16 : 8);
  }
  update(camera: THREE.Camera) { camera.getWorldDirection(this.look); const l = Math.hypot(this.look.x, this.look.z) || 1; for (const [c, s] of this.centres) c.set(camera.position.x + (this.look.x / l) * s * 0.38, camera.position.z + (this.look.z / l) * s * 0.38);
    for (const t of this.strips) { const x = t.x - camera.position.x, z = t.z - camera.position.z, d = Math.hypot(x, z); t.m.visible = d < 100 && x * this.look.x + z * this.look.z > -34; } }
  dispose() { for (const m of this.meshes) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); m.removeFromParent(); } this.map.dispose(); }

  /** The mown strip between kerb and barrier. It is only a few metres wide and lies on the road's own surface, so its tufts
   *  are set out once along the lap, in stretches that are drawn when near. */
  private verge(c: SceneContext, density: number) {
    const { track } = c, n = track.count, hw = track.def.halfWidth, span = Math.max(1, Math.round(50 / track.step)), far = 75, rnd = rng(91);
    let mat: THREE.Material | undefined;
    for (let a = 0; a < n; a += span) {
      const list: number[] = [], end = Math.min(n, a + span);
      for (let i = a; i < end; i++) for (const side of [1, -1]) {
        if ((side > 0 ? track.vergeL : track.vergeR)[i] !== 1 || track.kindAt(i / n)) continue;
        const from = hw + 2.45, to = track.wall[i] + 0.35; if (to <= from) continue;
        for (let k = Math.round((to - from) * track.step * density); k > 0; k--) {
          const lat = side * (from + rnd() * (to - from)), s = (rnd() - 0.5) * track.step;
          list.push(track.px[i] + track.lx[i] * lat + track.tx[i] * s, track.py[i] + track.bank[i] * lat - 0.015, track.pz[i] + track.lz[i] * lat + track.tz[i] * s, rnd());
        }
      }
      if (!list.length) continue;
      const m = this.ring(c, { side: 0, per: 0, blades: 6, size: 1, from: 0, to: far }, new THREE.InstancedBufferAttribute(new Float32Array(list), 4), mat); mat = m.material as THREE.Material;
      const i = Math.min(n - 1, a + (span >> 1)); this.strips.push({ m, x: track.px[i], z: track.pz[i] }); m.visible = false; this.meshes.push(m); c.scene.add(m);
    }
  }
  private strips: { m: THREE.Mesh; x: number; z: number }[] = [];

  /** `spots`: fixed places (x, y, z, seed) in place of the patch that follows the camera. */
  private ring(c: SceneContext, r: Ring, spots?: THREE.InstancedBufferAttribute, shared?: THREE.Material) {
    const centre = uniform(new THREE.Vector2()); if (!spots) this.centres.push([centre.value, r.side]);
    const g = new THREE.InstancedBufferGeometry(), src = tuft(r.blades);
    for (const k of ['position', 'lean', 'normal']) g.setAttribute(k, src.getAttribute(k)); g.setIndex(src.getIndex());
    g.instanceCount = spots ? spots.count : r.per * r.per; if (spots) g.setAttribute('spot', spots);
    if (shared) return finish(new THREE.Mesh(g, shared));
    const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: 0.82, metalness: 0 });
    const i: any = float(instanceIndex), cell = r.side / r.per, rnd = (k: number): any => hash(instanceIndex.add(k * 7919));
    const home = vec2(i.mod(r.per), floor(i.div(r.per))).add(vec2(rnd(1), rnd(2))).mul(cell);
    const spot: any = spots && attribute('spot', 'vec4'), at: any = (spots ? spot.xz : home.add(floor(centre.sub(home).div(r.side).add(0.5)).mul(r.side))).toVar(), gap = at.sub(cameraPosition.xz).length();
    // Ground height exactly as the terrain mesh draws it: two triangles to a cell.
    const q = at.sub(vec2(c.hf.x0, c.hf.z0)).div(CELL).clamp(0, c.hf.n - 1.01), k = floor(q), f: any = fract(q), read = (x: number, y: number): any => textureLoad(this.map, ivec2(k.add(vec2(x, y))));
    const A = read(0, 0).toVar(), B = read(1, 0).toVar(), C = read(0, 1).toVar(), D = read(1, 1).toVar();
    const low = A.add(B.sub(A).mul(f.x)).add(C.sub(A).mul(f.y)), high = D.add(C.sub(D).mul(float(1).sub(f.x))).add(B.sub(D).mul(float(1).sub(f.y)));
    const s: any = f.x.add(f.y).lessThan(1).select(low, high).toVar(), y = spots ? spot.y : s.x, out = spots ? float(9) : s.y;
    const up: any = spots ? vec3(0, 1, 0) : normalize(vec3(A.x.add(C.x).sub(B.x).sub(D.x), 2 * CELL, A.x.add(B.x).sub(C.x).sub(D.x)));
    const patch = mx_noise_float(at.mul(0.13)).mul(0.5).add(0.5), park = c.track.def.theme === 'circuit';
    // Short by the road, where it is mown, and longer and more uneven away from it.
    const tall = park ? float(0.075).add(patch.mul(0.03)) : mix(float(0.16), float(0.36), smoothstep(0.5, 12, out)).mul(patch.mul(0.9).add(0.45));
    const dry = c.snow ? smoothstep(c.lowLine + 8, c.lowLine - 12, y) : c.track.def.theme === 'coast' ? smoothstep(c.lowLine, c.lowLine + c.lowBlend, y) : float(1);
    const grows = smoothstep(-0.5, 0.5, out).mul(spots ? 1 : smoothstep(0.5, 0.02, s.z)).mul(smoothstep(0.8, 0.9, up.y)).mul(dry);
    const reach = smoothstep(r.to, r.to * 0.72, gap).mul(r.from ? smoothstep(r.from, r.from * 1.25, gap) : 1);
    const size: any = tall.mul(rnd(3).mul(0.7).add(0.65)).mul(reach).mul(grows.greaterThan(rnd(4).mul(0.9).add(0.08)).select(1, 0)).toVar();
    const spread = float(park ? 0.1 : 0.13).mul(r.size).mul(size.greaterThan(0.004).select(1, 0));
    const lean: any = attribute('lean', 'vec2'), p: any = attribute('position', 'vec3'), turn = rnd(5).mul(6.283), co = turn.cos(), si = turn.sin();
    const rot = (v: any) => vec2(v.x.mul(co).sub(v.y.mul(si)), v.x.mul(si).add(v.y.mul(co)));
    const root = rot(p.xz).mul(spread), bend = rot(lean).mul(size).mul(p.y.mul(p.y));
    const gust = mx_noise_float(vec2(at.x.mul(0.09).add(time.mul(0.9)), at.y.mul(0.09))).mul(0.45).add(sin(time.mul(3.1).add(rnd(6).mul(6.3))).mul(0.1)), wind = vec2(0.8, 0.6).mul(gust).mul(size).mul(p.y.mul(p.y));
    const flat = root.add(bend).add(wind);
    // On a slope the foot of every blade follows the ground, not just the middle of the tuft.
    const foot = root.x.mul(up.x).add(root.y.mul(up.z)).div(up.y).negate();
    m.positionNode = vec3(at.x.add(flat.x), y.add(foot).add(p.y.mul(size)).sub(0.012), at.y.add(flat.y));

    const vAt: any = varying(at), vUp: any = varying(up), tip: any = varying(p.y), tone: any = varying(rnd(7));
    const broad = mx_noise_float(vAt.mul(0.011)).mul(0.5).add(0.5);
    const soil: any = texture(c.ground.diff, vAt.mul(0.115)).level(float(4.5)).rgb.mul(vec3(...new THREE.Color(c.groundTint).toArray())).mul(mix(float(0.72), float(1.25), broad));
    const hue = mix(vec3(0.86, 1.06, 0.72), vec3(1.22, 1.08, 0.78), tone);
    m.colorNode = soil.mul(hue).mul(mix(float(0.62), float(1.75), tip));
    const blade: any = attribute('normal', 'vec3'), side = rot(blade.xz), n = normalize(mix(vUp, varying(vec3(side.x, 0.35, side.y)), 0.35));
    m.normalNode = cameraViewMatrix.mul(vec4(n, 0)).xyz.normalize();
    m.aoNode = mix(float(0.45), float(1), tip);
    // Sun shining through the blades when looking toward it.
    const v = positionWorld.sub(cameraPosition).normalize(), through = v.dot(vec3(c.sunDir.x, c.sunDir.y, c.sunDir.z)).max(0).pow(4);
    m.emissiveNode = soil.mul(vec3(1, 1.1, 0.4)).mul(through).mul(tip).mul(0.9);
    return finish(new THREE.Mesh(g, m));
  }
}

const finish = (m: THREE.Mesh) => { m.frustumCulled = false; m.layers.set(DETAIL); m.receiveShadow = true; m.castShadow = false; return m; };

/** Curved tapering blades around a point. `lean` is how far the tip hangs over, per metre of height. */
function tuft(blades: number) {
  const pos: number[] = [], lean: number[] = [], nor: number[] = [], idx: number[] = [], rnd = (k: number) => { const x = Math.sin(k * 127.1 + 3.7) * 43758.5; return x - Math.floor(x); };
  for (let b = 0; b < blades; b++) {
    const a = (b / blades) * 6.283 + rnd(b) * 1.2, d = 0.15 + rnd(b + 50) * 0.85, x = Math.cos(a) * d, z = Math.sin(a) * d, face = rnd(b + 90) * 6.283, w = 0.05 + rnd(b + 130) * 0.03, h = 0.65 + rnd(b + 170) * 0.35;
    const fx = Math.cos(face), fz = Math.sin(face), tilt = 0.25 + rnd(b + 210) * 0.55, base = pos.length / 3;
    for (const [t, half] of [[0, 1], [0.5, 0.8], [1, 0]] as const) for (const s of half ? [-1, 1] : [0]) { pos.push(x + fx * s * half * w, t * h, z + fz * s * half * w); lean.push(-fz * tilt, fx * tilt); nor.push(-fz, 0, fx); }
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('lean', new THREE.Float32BufferAttribute(lean, 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setIndex(idx);
  return g;
}

/** Per terrain point: height, metres outside the barrier, and 1 where something is built. */
function plan({ hf, track, taken }: SceneContext) {
  const n = hf.n, a = new Float32Array(n * n * 4); let hint = -1;
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) {
    const k = z * n + x, wx = hf.x0 + x * CELL, wz = hf.z0 + z * CELL, d = Math.abs(hf.dist[k]);
    let out = 60, used = 0;
    if (d < 60) { let i = track.locate(wx, wz, hint); if (Math.hypot(wx - track.px[i], wz - track.pz[i]) > d + 2) i = track.locate(wx, wz); hint = i; // the hint can hold on to the wrong leg of a hairpin
      out = d - track.wall[i] - 1.9; if (track.kindAt(i / track.count) === 'tunnel' && d < 22) used = 1; } else hint = -1;
    if (d < 260 && taken(wx, wz)) used = 1;
    a.set([hf.h[k], out, used, 0], k * 4);
  }
  const t = new THREE.DataTexture(a, n, n, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; return t;
}
