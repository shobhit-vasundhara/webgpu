import * as THREE from 'three/webgpu';
import { cameraPosition, color, exp, float, fog, mix, positionWorld, pow, uniform, vec3 } from 'three/tsl';
import type { SceneContext } from '../client/render/extras';

/** The sun of the scene being drawn, for effects that work on the finished picture. */
export const sun = { dir: uniform(new THREE.Vector3(0, 1, 0)), color: uniform(new THREE.Color()), power: uniform(0) };

/** Air instead of plain fog: it lies thicker in low ground, and glows warm when looked through toward the sun. */
export function atmosphere(c: SceneContext) {
  sun.dir.value.copy(c.sunDir); sun.color.value.setHex(c.sunColor); sun.power.value = c.night ? 0 : 1;
  const ray = positionWorld.sub(cameraPosition), dist = ray.length(), dir = ray.div(dist.max(0.01));
  // Density falls off with height; integrated along the ray in closed form.
  const fall = 1 / 140, k: any = dir.y.mul(fall).mul(dist), thick = float(1).sub(exp(k.negate())).div(mix(k, float(1e-4), k.abs().lessThan(1e-4).select(1, 0)));
  const level = exp(cameraPosition.y.sub(float(baseHeight(c))).mul(-fall)).clamp(0.2, 1.6);
  const depth = dist.mul(c.fogDensity * (c.night ? 1 : 1.15)).mul(thick.clamp(0, 3)).mul(level);
  const amount = float(1).sub(exp(depth.mul(depth).negate())).mul(0.96);
  const toward = dir.dot(vec3(c.sunDir.x, c.sunDir.y, c.sunDir.z)).max(0), glow = pow(toward, float(6)).mul(0.45).add(pow(toward, float(48)).mul(0.5));
  const haze: any = color(c.fog), lit = c.night ? haze : mix(haze, color(c.sunColor).mul(1.35), glow);
  c.scene.fogNode = fog(lit, amount);
}
/** Height the haze lies at: the lowest stretch of road. */
const baseHeight = (c: SceneContext) => { let y = Infinity; for (let i = 0; i < c.track.count; i++) y = Math.min(y, c.track.py[i]); return y; };
