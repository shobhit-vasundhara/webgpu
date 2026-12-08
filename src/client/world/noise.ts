import { lerp } from '../../shared/math';
const hash = (x: number, y: number) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};
export function noise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y), u = x - xi, v = y - yi;
  const a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
  return lerp(lerp(hash(xi, yi), hash(xi + 1, yi), a), lerp(hash(xi, yi + 1), hash(xi + 1, yi + 1), a), b);
}
/** 0..1 */
export function fbm(x: number, y: number, oct = 4) {
  let s = 0, a = 0.5, n = 0;
  for (let i = 0; i < oct; i++) { s += a * noise(x, y); n += a; a *= 0.5; x = x * 2.03 + 17.1; y = y * 2.03 + 9.7; }
  return s / n;
}
export function ridged(x: number, y: number, oct = 5) {
  let s = 0, a = 0.5, n = 0, w = 1;
  for (let i = 0; i < oct; i++) {
    let r = 1 - Math.abs(noise(x, y) * 2 - 1); r *= r * w; w = Math.min(1, r * 1.6);
    s += a * r; n += a; a *= 0.5; x = x * 2.07 + 31.7; y = y * 2.07 + 11.3;
  }
  return s / n;
}
