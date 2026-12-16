import { Color } from 'three/webgpu';
import { cameraPosition, cameraViewMatrix, mix, vec4, cubeTexture, float, normalMap, normalWorld, positionView, positionWorld, pow, reflect, smoothstep, texture, vec2, vec3 } from 'three/tsl';
import type { MaterialKind } from '../client/render/extras';
import { surroundings } from './probe';

/** A mirror layer showing the car's real surroundings, strongest at a glancing angle as on lacquer and glass. */
function mirror(m: any, strength: number) {
  const v = positionWorld.sub(cameraPosition).normalize(), n = normalWorld.normalize(), r = reflect(v, n);
  const fresnel = pow(float(1).sub(v.negate().dot(n).clamp(0, 1)), float(5)).mul(0.96).add(0.04);
  const seen: any = (cubeTexture(surroundings, r) as any).rgb.min(vec3(6));
  m.envMapIntensity = 0.45; // the sky-only reflection steps back: the live one carries the sky too
  const add = seen.mul(fresnel).mul(strength);
  m.emissiveNode = m.emissiveNode ? m.emissiveNode.add(add) : add;
}

export function material(kind: MaterialKind, m: any, info: any = {}) {
  if (kind === 'paint') mirror(m, 1.6);
  else if (kind === 'livery') mirror(m, 1.2);
  else if (kind === 'carbon') mirror(m, 1.2);
  else if (kind === 'glass') mirror(m, 1.5);
  else if (kind === 'asphalt') asphalt(m, info);
  else if (kind === 'terrain') ground(m, info);
}

/** Close up, a road is stones set in tar, not a flat grey. */
function asphalt(m: any, o: any) {
  const near = smoothstep(26, 4, positionView.z.negate());
  const fine = o.uv.mul(4.3), stone: any = texture(o.set.diff, fine).g, grit = stone.sub(0.28).mul(1.5).mul(near);
  m.colorNode = m.colorNode.mul(grit.add(1));
  m.roughnessNode = m.roughnessNode.sub(grit.mul(0.12)).clamp(0.05, 1);
  const strength = float(1).sub(o.far).mul(float(1).sub(o.wet.mul(0.85)));
  // Two scales of relief: the lie of the surface and its single stones.
  const a: any = texture(o.set.nor, o.uv).xyz, b: any = texture(o.set.nor, fine).xyz, both = vec3(a.xy.add(b.xy.sub(0.5).mul(near).mul(0.9)), a.z);
  m.normalNode = normalMap(both, vec2(strength.mul(1.25)) as any);
}

/** The ground photograph is stretched wide to hide its repeats, which up close made leaves the size of plates. Near the
 *  viewer it is laid again at its true scale. */
function ground(m: any, { look, steep, low, normal }: any) {
  const p = positionWorld, near = smoothstep(60, 14, positionView.z.negate()).mul(float(1).sub(steep)).mul(float(1).sub(low)).mul(0.9);
  const mean: any = (texture(look.ground.diff, p.xz.mul(0.115)) as any).level(float(6)).rgb, close: any = texture(look.ground.diff, p.xz.mul(0.43)).rgb;
  m.colorNode = mix(m.colorNode, close.mul(m.colorNode.dot(vec3(1 / 3)).div(mean.dot(vec3(1 / 3)).max(0.01)).mul(0.25).add(0.75)).mul(vec3(...new Color(look.groundTint).toArray())), near);
  const bump: any = texture(look.ground.nor, p.xz.mul(0.43)).xyz.mul(2).sub(1);
  m.normalNode = mix(m.normalNode, cameraViewMatrix.mul(vec4((normal as any).add(vec3(bump.x, 0, bump.y.negate()).mul(0.8)), 0)).xyz.normalize(), near).normalize();
}
