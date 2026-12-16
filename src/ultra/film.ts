import { mix, smoothstep, vec3 } from 'three/tsl';

/** AgX is faithful but pale. This gives it back the depth and colour of a graded photograph. */
export function grade(c: any): any {
  const luma = (x: any) => x.dot(vec3(0.2126, 0.7152, 0.0722));
  const s = c.clamp(0, 1), curve = mix(s, s.mul(s).mul(s.mul(-2).add(3)), 0.5), l = luma(curve);
  const rich = mix(vec3(l), curve, 1.28).max(0);
  return mix(rich.mul(vec3(0.975, 1, 1.03)), rich.mul(vec3(1.02, 1, 0.97)), smoothstep(0.15, 0.75, l));
}
