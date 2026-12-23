import * as THREE from 'three/webgpu';
import { texture, positionWorld, normalWorld, vec2, vec3, float, mix, smoothstep, positionView, cameraViewMatrix, vec4 } from 'three/tsl';
import { grain } from '../render/noise';
import { detail } from '../render/quality';
import type { PbrSet } from '../render/assets';
import { extras } from '../render/extras';
import { CELL, type Heightfield } from './heightfield';

export interface TerrainLook { ground: PbrSet; rock: PbrSet; low: PbrSet; groundTint: number; rockTint: number; lowLine: number; lowBlend: number; snow?: boolean; /** No sea here: skip the wet band along the waterline. */ dry?: boolean }

export function buildTerrain(hf: Heightfield, look: TerrainLook): THREE.Group {
  const group = new THREE.Group(), mat = terrainMaterial(look), N = hf.n - 1, CH = 48;
  const H = (x: number, z: number) => hf.h[Math.min(N, Math.max(0, z)) * hf.n + Math.min(N, Math.max(0, x))];
  for (let cz = 0; cz < N; cz += CH) for (let cx = 0; cx < N; cx += CH) {
    const w = Math.min(CH, N - cx), d = Math.min(CH, N - cz);
    let top = -1e9, near = 1e9;
    for (let z = 0; z <= d; z++) for (let x = 0; x <= w; x++) {
      top = Math.max(top, H(cx + x, cz + z)); near = Math.min(near, Math.abs(hf.dist[(cz + z) * hf.n + cx + x]));
    }
    if (top < -7) continue; // open sea
    const step = detail.lite ? (near > 170 ? 4 : near > 60 ? 2 : 1) : near > 420 ? 4 : near > 170 ? 2 : 1;
    const nx = Math.ceil(w / step), nz = Math.ceil(d / step);
    const pos: number[] = [], nor: number[] = [], idx: number[] = [];
    const put = (gx: number, gz: number, drop = 0) => {
      pos.push(hf.x0 + gx * CELL, H(gx, gz) - drop, hf.z0 + gz * CELL);
      const ax = H(gx - 1, gz) - H(gx + 1, gz), az = H(gx, gz - 1) - H(gx, gz + 1), l = Math.hypot(ax, 2 * CELL, az);
      nor.push(ax / l, (2 * CELL) / l, az / l);
    };
    // Any part of the triangle inside a tunnel's bore?
    const crosses = (a: number, b: number, c: number) => {
      for (let u = 0; u <= 5; u++) for (let v = 0; v <= 5 - u; v++) {
        const w = 5 - u - v, m = (k: number) => (pos[a * 3 + k] * u + pos[b * 3 + k] * v + pos[c * 3 + k] * w) / 5;
        if (hf.inBore(m(0), m(1), m(2))) return true;
      }
      return false;
    };
    const gx = (i: number) => cx + Math.min(w, i * step), gz = (i: number) => cz + Math.min(d, i * step);
    for (let z = 0; z <= nz; z++) for (let x = 0; x <= nx; x++) put(gx(x), gz(z));
    for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
      const a = z * (nx + 1) + x, b = a + 1, c = a + nx + 1, e = c + 1;
      const bore = step === 1 && hf.tunnels && Math.abs(hf.dist[(cz + z) * hf.n + cx + x]) < 30;
      if (!bore || !crosses(a, c, b)) idx.push(a, c, b);
      if (!bore || !crosses(b, c, e)) idx.push(b, c, e);
    }
    // Skirts hide cracks between chunks of different resolution.
    const edge = (list: [number, number][], flip: boolean) => {
      const base = pos.length / 3;
      for (const [x, z] of list) { put(gx(x), gz(z)); put(gx(x), gz(z), 6 * step); }
      for (let i = 0; i < list.length - 1; i++) {
        const a = base + i * 2;
        if (flip) idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); else idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    };
    const R = (n: number) => Array.from({ length: n + 1 }, (_, i) => i);
    edge(R(nx).map((i) => [i, 0]), true); edge(R(nx).map((i) => [i, nz]), false);
    edge(R(nz).map((i) => [0, i]), false); edge(R(nz).map((i) => [nx, i]), true);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true; m.matrixAutoUpdate = false;
    group.add(m);
  }
  return group;
}

/** Slope- and height-blended ground. Rock is projected on three axes, so cliffs do not stretch. */
function terrainMaterial(l: TerrainLook) {
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const p = positionWorld, n = normalWorld.normalize(), dist = positionView.z.negate();
  const far = smoothstep(60, 320, dist);
  const broad = grain(p.xz.mul(0.011)).mul(0.5).add(0.5), fine = grain(p.xz.mul(0.07)).mul(0.5).add(0.5);
  const tiled = (t: THREE.Texture, s: number): any => mix(texture(t, p.xz.mul(s)).rgb, texture(t, p.xz.mul(s * 0.19)).rgb, far.mul(0.65).add(0.15));
  const w3 = n.abs().pow(vec3(5)), w = w3.div(w3.x.add(w3.y).add(w3.z));
  const tri = (t: THREE.Texture, s: number): any => detail.lite ? texture(t, vec2(p.x.add(p.z), p.y.add(p.x.mul(0.3))).mul(s)).rgb : texture(t, p.zy.mul(s)).rgb.mul(w.x).add(texture(t, p.xz.mul(s)).rgb.mul(w.y)).add(texture(t, p.xy.mul(s)).rgb.mul(w.z));

  const ground = tiled(l.ground.diff, 0.115).mul(vec3(...new THREE.Color(l.groundTint).toArray())).mul(mix(float(0.72), float(1.25), broad));
  const rockC = (detail.lite ? tri(l.rock.diff, 0.04) : mix(tri(l.rock.diff, 0.075), tri(l.rock.diff, 0.016), far.mul(0.7).add(0.2))).mul(vec3(...new THREE.Color(l.rockTint).toArray()));
  const low = tiled(l.low.diff, 0.14);
  const steep = smoothstep(0.86, 0.7, n.y.add(fine.sub(0.5).mul(0.16)).add(broad.sub(0.5).mul(0.08)));
  const lowMask = l.snow
    ? smoothstep(l.lowLine, l.lowLine + l.lowBlend, p.y.add(fine.mul(30))).mul(smoothstep(0.62, 0.8, n.y))
    : smoothstep(l.lowLine + l.lowBlend, l.lowLine, p.y.add(fine.mul(3)));
  const base = l.snow ? mix(mix(ground, rockC, steep), low, lowMask) : mix(mix(ground, low, lowMask), rockC, steep);
  // Wet band along the waterline.
  const wet = l.snow || l.dry ? float(0) : smoothstep(1.6, 0.2, p.y);
  m.colorNode = base.mul(float(1).sub(wet.mul(0.55)));
  m.roughnessNode = mix(float(0.95), float(0.35), wet);

  if (detail.lite) return m; // geometry normals only
  const flat = texture(l.ground.nor, p.xz.mul(0.115)).xyz.mul(2).sub(1);
  const rx = texture(l.rock.nor, p.zy.mul(0.075)).xyz.mul(2).sub(1), ry = texture(l.rock.nor, p.xz.mul(0.075)).xyz.mul(2).sub(1), rz = texture(l.rock.nor, p.xy.mul(0.075)).xyz.mul(2).sub(1);
  const bump = vec3(flat.x, 0, flat.y.negate()).mul(float(1).sub(steep)).mul(0.8)
    .add(vec3(0, rx.y, rx.x).mul(w.x).add(vec3(ry.x, 0, ry.y).mul(w.y)).add(vec3(rz.x, rz.y, 0).mul(w.z)).mul(steep).mul(1.1));
  const nw = n.add(bump.mul(float(1).sub(far.mul(0.75)))).normalize();
  m.normalNode = cameraViewMatrix.mul(vec4(nw, 0)).xyz.normalize();
  extras.on?.material('terrain', m, { look: l, steep, low: lowMask, far, normal: nw }); return m;
}
