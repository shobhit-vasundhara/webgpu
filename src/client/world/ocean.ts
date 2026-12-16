import * as THREE from 'three/webgpu';
import { positionWorld, cameraPosition, vec2, vec3, vec4, float, mix, smoothstep, time, pow, max, dot, cameraViewMatrix, texture, reflect, normalize, sin } from 'three/tsl';
import { extras } from '../render/extras';
import { grain } from '../render/noise';
import type { Heightfield } from './heightfield';

/** Open water: layered moving normals, depth-tinted colour, shoreline foam and sun glitter. */
export function buildOcean(hf: Heightfield, sunDir: THREE.Vector3, sunColor: THREE.Color) {
  // Seabed height as a texture, for shallow tint and foam.
  const N = 256, data = new Uint8Array(N * N * 4);
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    const h = hf.at(hf.x0 + ((x + 0.5) / N) * hf.size, hf.z0 + ((z + 0.5) / N) * hf.size);
    const v = Math.max(0, Math.min(255, (h + 14) * 16)); data.set([v, v, v, 255], (z * N + x) * 4);
  }
  const bed = new THREE.DataTexture(data, N, N); bed.magFilter = bed.minFilter = THREE.LinearFilter; bed.needsUpdate = true;
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0 }); m.addEventListener('dispose', () => bed.dispose());
  const p = positionWorld, t = time, toCam = cameraPosition.sub(p), dist = toCam.length(), V = toCam.div(dist);
  const layer = (s: number, vx: number, vz: number) => {
    const q = p.xz.mul(s).add(vec2(vx, vz).mul(t));
    const e = 0.35, c = grain(q);
    return vec2(grain(q.add(vec2(e, 0))).sub(c), grain(q.add(vec2(0, e))).sub(c));
  };
  const near = smoothstep(500, 30, dist);
  const g = layer(0.045, 0.12, 0.07).mul(0.28).add(layer(0.16, -0.22, 0.2).mul(0.24)).add(layer(0.7, 0.5, -0.4).mul(0.16).mul(near));
  const flat = smoothstep(900, 40, dist).mul(0.78).add(0.1);
  const n = normalize(vec3(g.x.negate().mul(flat), 1, g.y.negate().mul(flat)));
  const depthUv = p.xz.sub(vec2(hf.x0, hf.z0)).div(hf.size);
  const inside = smoothstep(0.0, 0.02, depthUv.x).mul(smoothstep(1.0, 0.98, depthUv.x)).mul(smoothstep(0.0, 0.02, depthUv.y)).mul(smoothstep(1.0, 0.98, depthUv.y));
  const h = texture(bed, depthUv).r.mul(255 / 16).sub(14), shallow = smoothstep(-9, 0, h).mul(inside);
  const swell = sin(h.mul(2.1).add(t.mul(1.1)).add(grain(p.xz.mul(0.06)).mul(4))).mul(0.5).add(0.5);
  const foam = smoothstep(-2.6, 0.2, h).mul(inside).mul(smoothstep(0.35, 0.9, swell.add(grain(p.xz.mul(0.5).add(t.mul(0.2))).mul(0.5))));
  m.colorNode = mix(mix(vec3(0.004, 0.028, 0.045), vec3(0.015, 0.16, 0.17), shallow.mul(0.85)), vec3(0.8), foam);
  m.roughnessNode = mix(mix(float(0.3), float(0.12), near), float(0.9), foam);
  m.normalNode = cameraViewMatrix.mul(vec4(n, 0)).xyz.normalize();
  const spec = pow(max(dot(reflect(V.negate(), n), vec3(sunDir.x, sunDir.y, sunDir.z)), 0), 260);
  m.emissiveNode = vec3(sunColor.r, sunColor.g, sunColor.b).mul(spec).mul(1.2).mul(float(1).sub(foam));
  extras.on?.material('ocean', m, { foam, sunDir, sunColor });
  const mesh = new THREE.Mesh(new THREE.CircleGeometry(5200, 64).rotateX(-Math.PI / 2), m);
  mesh.receiveShadow = false; mesh.renderOrder = -1;
  return mesh;
}
