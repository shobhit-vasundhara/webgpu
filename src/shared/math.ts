export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const clamp01 = (v: number) => clamp(v, 0, 1);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** Moves `v` toward `target` by at most `step`. */
export const approach = (v: number, target: number, step: number) =>
  v < target ? Math.min(v + step, target) : Math.max(v - step, target);
/** Frame-rate independent exponential smoothing. */
export const damp = (v: number, target: number, rate: number, dt: number) => lerp(target, v, Math.exp(-rate * dt));

export interface Vec3 { x: number; y: number; z: number }
export interface Quat { x: number; y: number; z: number; w: number }
export const vec = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
export const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (a: Vec3, b: Vec3): Vec3 =>
  vec(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
export const add = (a: Vec3, b: Vec3, s = 1): Vec3 => vec(a.x + b.x * s, a.y + b.y * s, a.z + b.z * s);
export const scale = (a: Vec3, s: number): Vec3 => vec(a.x * s, a.y * s, a.z * s);
export const length = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
export const normalize = (a: Vec3): Vec3 => scale(a, 1 / (length(a) || 1));
export const rotate = (q: Quat, v: Vec3): Vec3 => {
  const tx = 2 * (q.y * v.z - q.z * v.y), ty = 2 * (q.z * v.x - q.x * v.z), tz = 2 * (q.x * v.y - q.y * v.x);
  return vec(
    v.x + q.w * tx + q.y * tz - q.z * ty,
    v.y + q.w * ty + q.z * tx - q.x * tz,
    v.z + q.w * tz + q.x * ty - q.y * tx,
  );
};
/** Orientation whose local +Z is `fwd` and whose local +Y is close to `up`. */
export function lookRotation(fwd: Vec3, up: Vec3): Quat {
  const f = normalize(fwd), x = normalize(cross(up, f)), y = cross(f, x);
  const t = x.x + y.y + f.z;
  if (t > 0) {
    const s = 0.5 / Math.sqrt(t + 1);
    return { w: 0.25 / s, x: (y.z - f.y) * s, y: (f.x - x.z) * s, z: (x.y - y.x) * s };
  }
  if (x.x > y.y && x.x > f.z) {
    const s = 2 * Math.sqrt(1 + x.x - y.y - f.z);
    return { w: (y.z - f.y) / s, x: 0.25 * s, y: (y.x + x.y) / s, z: (f.x + x.z) / s };
  }
  if (y.y > f.z) {
    const s = 2 * Math.sqrt(1 + y.y - x.x - f.z);
    return { w: (f.x - x.z) / s, x: (y.x + x.y) / s, y: 0.25 * s, z: (f.y + y.z) / s };
  }
  const s = 2 * Math.sqrt(1 + f.z - x.x - y.y);
  return { w: (x.y - y.x) / s, x: (f.x + x.z) / s, y: (f.y + y.z) / s, z: 0.25 * s };
}
/** Small deterministic PRNG, so scenery is identical on every client. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
