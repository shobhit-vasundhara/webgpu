import * as THREE from 'three/webgpu';
import { attribute, mix, smoothstep, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Track } from '../../shared/track';
import { fbm, ridged } from './noise';

/** What stands behind the barrier of a grand prix circuit between the grandstands. Each kind is one small model in
 *  painted vertex colours, repeated as instances of a single material, so the whole set costs one draw per kind. */
export type SiteKind = 'post' | 'tower' | 'crane' | 'screen' | 'tents';
export interface Site { kind: SiteKind; i: number; side: number; y: number }
/** Distance behind the barrier, length along the track and depth away from it, in metres. */
export const SITES: Record<SiteKind, { off: number; width: number; depth: number }> = {
  post: { off: 1.8, width: 6, depth: 3 }, tower: { off: 4, width: 4, depth: 4 }, crane: { off: 4.5, width: 9, depth: 4 },
  screen: { off: 7, width: 13, depth: 4 }, tents: { off: 14, width: 34, depth: 12 },
};

const paint = (g: THREE.BufferGeometry, color: number) => {
  const flat = g.index ? g.toNonIndexed() : g, c = new THREE.Color(color), n = flat.getAttribute('position').count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(a, i * 3);
  flat.setAttribute('color', new THREE.BufferAttribute(a, 3)); return flat;
};
const box = (w: number, h: number, d: number, x: number, y: number, z: number, color: number) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color);
/** A beam between two points. */
const beam = (a: [number, number, number], b: [number, number, number], r: number, color: number) => {
  const p = new THREE.Vector3(...a), q = new THREE.Vector3(...b), d = q.clone().sub(p);
  return paint(new THREE.BoxGeometry(r, d.length(), r).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize())).translate((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2), color);
};
const limb = (a: [number, number, number], b: [number, number, number], r: number, color: number) => {
  const p = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(p), n = d.length();
  return paint(new THREE.CapsuleGeometry(r, n, 2, 7).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())).translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), color);
};
/** Someone standing with their arms resting forward, facing the track. */
const person = (x: number, y: number, z: number, top: number, legs: number) => [
  ...[-0.1, 0.1].map((s) => limb([x, y + 0.1, z + s], [x, y + 0.78, z + s * 0.9], 0.075, legs)), paint(new THREE.CapsuleGeometry(0.155, 0.36, 3, 9).scale(0.8, 1, 1.25).translate(x, y + 1.14, z), top),
  ...[-1, 1].flatMap((s) => [limb([x, y + 1.36, z + s * 0.21], [x - 0.04, y + 1.08, z + s * 0.27], 0.055, top), limb([x - 0.04, y + 1.08, z + s * 0.27], [x - 0.27, y + 1.02, z + s * 0.16], 0.045, 0xb07f60)]),
  paint(new THREE.SphereGeometry(0.105, 9, 7).scale(1, 1.2, 0.95).translate(x, y + 1.62, z), 0xb98a6a), paint(new THREE.SphereGeometry(0.117, 9, 4, 0, Math.PI * 2, 0, 1.45).translate(x, y + 1.65, z), 0x20262c),
];
const WHITE = 0xe9ebea, STEEL = 0x7d858b, DARK = 0x1d2125, ORANGE = 0xe07a2a, YELLOW = 0xe5a50a, RED = 0xb5161c;

// Local frame of every model: the front faces the track at x = 0, +x leads away from it, +z runs along it.
const models: Record<SiteKind, () => THREE.BufferGeometry[]> = {
  // A raised marshals' shelter with two people in orange, extinguishers and a light panel on a mast.
  post: () => [
    box(2.2, 0.16, 4.2, 1.4, 0.72, 0, STEEL), ...[-1.9, 1.9].flatMap((z) => [box(0.1, 2.9, 0.1, 0.4, 1.4, z, STEEL), box(0.1, 2.9, 0.1, 2.4, 1.4, z, STEEL)]),
    box(0.08, 2.1, 4.2, 2.45, 1.8, 0, WHITE), box(0.06, 0.6, 4.1, 0.36, 1.1, 0, ORANGE), box(2.7, 0.1, 4.7, 1.35, 2.92, 0, WHITE), box(0.06, 0.28, 4.7, 0.0, 2.84, 0, ORANGE),
    ...person(1.1, 0.8, -0.9, ORANGE, ORANGE), ...person(1.2, 0.8, 0.8, ORANGE, 0x23303f), box(0.2, 0.5, 0.2, 0.7, 1.05, 1.6, RED), box(0.2, 0.5, 0.2, 0.7, 1.05, -1.7, RED),
    box(0.1, 3.4, 0.1, 0.5, 1.7, 2.8, STEEL), box(0.14, 0.95, 1.25, 0.46, 3.5, 2.8, DARK), box(0.02, 0.78, 1.08, 0.37, 3.5, 2.8, 0x19d45c),
  ],
  // A scaffold tower with a camera operator under a small canopy.
  tower: () => {
    const g: THREE.BufferGeometry[] = [], H = 6.4, legs: [number, number][] = [[0.3, -1.2], [0.3, 1.2], [2.7, 1.2], [2.7, -1.2]];
    legs.forEach(([x, z], k) => {
      const [u, w] = legs[(k + 1) % 4]; g.push(box(0.09, H + 1, 0.09, x, (H + 1) / 2, z, STEEL));
      for (let y = 0; y < H - 1; y += 2.1) { g.push(beam([x, y, z], [u, y + 2.1, w], 0.05, STEEL), beam([x, y + 2.1, z], [u, y + 2.1, w], 0.06, STEEL)); }
      g.push(beam([x, H + 1, z], [u, H + 1, w], 0.06, STEEL));
    });
    g.push(box(2.8, 0.12, 2.8, 1.5, H, 0, 0x8a7152), box(0.05, 0.8, 2.7, 0.24, H + 0.5, 0, 0x15447c), ...person(1.5, H, 0.15, 0x1c2733, 0x1c2733));
    g.push(box(0.75, 0.36, 0.3, 0.75, H + 1.42, 0.1, DARK), box(0.4, 0.22, 0.22, 0.22, H + 1.42, 0.1, 0x3a3f45), box(0.08, 1.2, 0.08, 0.8, H + 0.65, 0.1, DARK), box(2.6, 0.06, 2.6, 1.5, H + 2.75, 0, WHITE));
    for (const [x, z] of legs) g.push(box(0.05, 1.8, 0.05, x, H + 1.85, z, STEEL));
    return g;
  },
  // A yellow recovery crane, boom raised along the track.
  crane: () => {
    const g = [box(2.2, 0.7, 5.6, 1.6, 1.05, 0, YELLOW), box(1.0, 1.35, 1.5, 0.95, 2.05, -1.1, DARK), box(1.06, 0.12, 1.56, 0.95, 2.78, -1.1, YELLOW), box(1.0, 0.8, 2.0, 2.1, 1.75, -1.6, YELLOW), box(2.3, 0.25, 0.3, 1.6, 0.75, 2.95, DARK)];
    for (const x of [0.6, 2.6]) for (const z of [-1.9, 1.9]) g.push(paint(new THREE.CylinderGeometry(0.62, 0.62, 0.45, 14).rotateZ(Math.PI / 2).translate(x, 0.62, z), 0x17191b), paint(new THREE.CylinderGeometry(0.3, 0.3, 0.48, 10).rotateZ(Math.PI / 2).translate(x, 0.62, z), YELLOW));
    g.push(beam([1.9, 1.9, -2.2], [1.9, 5.2, 3.4], 0.42, YELLOW), beam([1.9, 5.1, 3.2], [1.9, 6.7, 5.9], 0.28, 0xc9ccce), beam([1.9, 6.7, 5.8], [1.9, 4.6, 5.8], 0.04, DARK), box(0.25, 0.35, 0.25, 1.9, 4.5, 5.8, RED));
    return g;
  },
  // The frame of a big screen; its picture is a separate plane.
  screen: () => [
    box(0.5, 5.9, 10.4, 1.2, 5.6, 0, DARK), ...[-4.4, 4.4].flatMap((z) => [box(0.3, 8.4, 0.3, 1.7, 4.2, z, STEEL), beam([1.8, 5.5, z], [3.9, 0, z], 0.18, STEEL), box(2.8, 0.5, 1.2, 2.8, 0.25, z, 0xa7a8a5)]),
    ...[-3, 0, 3].map((z) => box(0.3, 0.3, 0.3, 0.8, 8.75, z, STEEL)),
  ],
  // Four white peaked hospitality tents on a deck with a low fence and tables outside.
  tents: () => {
    const g = [box(9, 0.2, 33, 5.2, 0.1, 0, 0xb9ab92)];
    [-12, -4, 4, 12].forEach((z, k) => {
      const roof = new THREE.ConeGeometry(5.5, 2.6, 4, 1).rotateY(Math.PI / 4).translate(6, 4.5, z); g.push(paint(roof, 0xf4f4f1), box(7.7, 0.45, 7.7, 6, 3.1, z, k % 2 ? 0xf1f1ee : RED), box(0.1, 2.8, 7.4, 9.7, 1.6, z, 0xdfe2e2));
      for (const [x, d] of [[2.3, -3.7], [2.3, 3.7], [9.7, -3.7], [9.7, 3.7]]) g.push(box(0.12, 3, 0.12, x, 1.5, z + d, WHITE));
      for (const d of [-1.8, 1.8]) g.push(box(0.8, 0.06, 0.8, 4.2, 1.0, z + d, WHITE), box(0.08, 0.9, 0.08, 4.2, 0.5, z + d, DARK), ...person(4.9, 0.2, z + d, [0x274b7a, 0xb5161c, 0xe7e2d4, 0x2c6b45][(k + (d > 0 ? 1 : 0)) % 4], 0x2a2f38));
    });
    for (let z = -16; z <= 16; z += 4) g.push(box(0.07, 1.1, 0.07, 1, 0.75, z, WHITE)); g.push(box(0.06, 0.06, 32, 1, 1.25, 0, WHITE), box(0.04, 0.04, 32, 1, 0.8, 0, WHITE));
    return g;
  },
};

type Put = (geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[], cast?: boolean) => void;
export function buildTrackside(sites: (Site & { at: THREE.Matrix4 })[], put: Put, pictures: THREE.Material[]) {
  const coat = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.05 });
  for (const kind of Object.keys(models) as SiteKind[]) put(mergeGeometries(models[kind]())!, coat, sites.filter((s) => s.kind === kind).map((s) => s.at), false); // too far back for their shadows to be worth a draw in every shadow map
  const screens = sites.filter((s) => s.kind === 'screen').map((s) => s.at);
  // Banner textures are 8:1, so three of them stack to fill a 10 m picture.
  const rows = [3.8, 5.6, 7.4].map((y) => new THREE.PlaneGeometry(9.9, 1.24).rotateY(-Math.PI / 2).translate(0.93, y, 0));
  pictures.forEach((mat, k) => put(mergeGeometries(rows.map((r) => r.clone()))!, mat, screens.filter((_, s) => s % pictures.length === k), false));
}

/** The snow-topped Alps that stand north of Monza on a clear day: one unlit strip on the horizon, already hazed. */
export function alps(track: Track) {
  let cx = 0, cz = 0; for (let i = 0; i < track.count; i++) { cx += track.px[i] / track.count; cz += track.pz[i] / track.count; }
  const N = 900, R = 3600, pos: number[] = [], tone: number[] = [], index: number[] = [], rows = 9;
  for (let i = 0; i <= N; i++) {
    const u = i / N, a = Math.PI * (1.0 + (u - 0.5) * 1.15), ends = Math.min(1, Math.sin(u * Math.PI) * 2.2); // centred on -z, north
    const peak = (70 + 150 * Math.pow(ridged(u * 34 + 2.3, 4.1, 5), 1.3) + 110 * fbm(u * 11, 8.2, 4)) * ends;
    for (let k = 0; k < rows; k++) {
      const h = k / (rows - 1), jag = (fbm(u * 60 + k * 7.3, k * 3.1, 2) - 0.5) * 0.12;
      pos.push(cx + Math.sin(a) * R, -40 + (peak + 40) * h, cz + Math.cos(a) * R); tone.push(peak * h, jag + ridged(u * 150 + h * 2.2, h * 2.4 + 1.7, 4) * 1.1);
      if (i < N && k < rows - 1) { const q = i * rows + k; index.push(q, q + rows, q + 1, q + 1, q + rows, q + rows + 1, q, q + 1, q + rows, q + 1, q + rows + 1, q + rows); }
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('tone', new THREE.Float32BufferAttribute(tone, 2)); g.setIndex(index);
  const t: any = attribute('tone', 'vec2'), m = new THREE.MeshBasicNodeMaterial({ fog: false });
  const rock = mix(vec3(0.09, 0.16, 0.29), vec3(0.25, 0.35, 0.5), smoothstep(0.1, 0.8, t.y)), snow = smoothstep(205, 235, t.x.add(t.y.mul(70)));
  m.colorNode = mix(vec3(0.42, 0.55, 0.72), mix(rock, vec3(0.83, 0.87, 0.93), snow.mul(0.8)), smoothstep(0, 190, t.x).mul(0.42).add(0.2));
  const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; return mesh;
}
