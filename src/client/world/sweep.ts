import * as THREE from 'three/webgpu';
import type { Track } from '../../shared/track';

/** Anything laid out like the road: the main loop or a shortcut. */
export type Strip = Pick<Track, 'count' | 'step' | 'px' | 'py' | 'pz' | 'tx' | 'ty' | 'tz' | 'lx' | 'lz' | 'bank'>;

/** Lateral offset (+ left), height above the road plane, texture coordinate across. */
export type ProfilePoint = [lat: number, up: number, v: number];
export interface SweepOptions { smooth?: boolean; every?: number; vertical?: boolean }

/** Extrudes a cross-section along the road between two samples. Attributes: uv = (across, metres along), road = (metres along, lateral). */
export function sweep(track: Strip, from: number, to: number, profile: (i: number) => ProfilePoint[], o: SweepOptions = {}) {
  const n = track.count, every = o.every ?? 1, pos: number[] = [], uv: number[] = [], road: number[] = [], idx: number[] = [], nor: number[] = [];
  const rings: number[] = [];
  for (let k = from; k < to; k += every) rings.push(k);
  rings.push(to);
  const segs = profile(((from % n) + n) % n).length - 1;
  const P = (k: number, q: ProfilePoint): [number, number, number] => {
    const i = ((k % n) + n) % n;
    return [track.px[i] + track.lx[i] * q[0], track.py[i] + track.bank[i] * q[0] + q[1], track.pz[i] + track.lz[i] * q[0]];
  };
  for (const k of rings) {
    const i = ((k % n) + n) % n, pr = profile(i), s = k * track.step;
    const normals = pr.slice(0, -1).map((a, e) => {
      const b = pr[e + 1], dl = b[0] - a[0], du = b[1] - a[1] + track.bank[i] * dl, l = Math.hypot(dl, du) || 1;
      // Profile runs left to right for an upward face.
      return [(du / l), (-dl / l)] as const;
    });
    for (let e = 0; e < segs; e++) for (const side of [0, 1]) {
      const q = pr[e + side];
      pos.push(...P(k, q)); uv.push(q[2], s); road.push(s, q[0]);
      let [nl, nu] = normals[e];
      if (o.smooth) {
        const f = normals[side ? Math.min(segs - 1, e + 1) : Math.max(0, e - 1)];
        nl += f[0]; nu += f[1];
      }
      const x = track.lx[i] * nl - track.tx[i] * track.ty[i] * nu, z = track.lz[i] * nl - track.tz[i] * track.ty[i] * nu, l = Math.hypot(x, nu, z) || 1;
      nor.push(x / l, nu / l, z / l);
    }
  }
  const w = segs * 2;
  for (let r = 0; r < rings.length - 1; r++) for (let e = 0; e < segs; e++) {
    const a = r * w + e * 2, b = a + 1, c = a + w, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('road', new THREE.Float32BufferAttribute(road, 2));
  g.setIndex(idx);
  return g;
}

/** Contiguous sample ranges for which a predicate holds, unwrapped so that `to` may exceed the sample count. */
export function ranges(track: Track, test: (i: number) => boolean): [number, number][] {
  const n = track.count, out: [number, number][] = [];
  let start = 0;
  while (start < n && test(start)) start++;
  if (start === n) return [[0, n]];
  for (let k = 0; k < n; k++) {
    const i = start + k;
    if (!test(i % n)) continue;
    let e = i; while (test(e % n)) e++;
    out.push([i, e]); k += e - i;
  }
  return out;
}
export function chunks([a, b]: [number, number], size = 48): [number, number][] {
  const out: [number, number][] = [];
  for (let k = a; k < b; k += size) out.push([k, Math.min(b, k + size)]);
  return out;
}
