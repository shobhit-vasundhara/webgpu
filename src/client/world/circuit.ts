import * as THREE from 'three/webgpu';
import { attribute, texture, vec2, vec3, float, mix, smoothstep, fract, abs, step, positionWorld, positionGeometry, fwidth, max, floor, sin, uv, varying, instanceIndex, time, positionView } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from '../../shared/math';
import type { Track } from '../../shared/track';
import { MONZA_BANKING } from '../../shared/tracks/monza-line';
import { grain } from '../render/noise';
import { detail } from '../render/quality';
import type { PbrSet } from '../render/assets';
import { SPONSORS, type Sponsor } from '../sponsors';
import type { Heightfield } from './heightfield';
import { boxUv, instances } from './structures';
import { chunks, ranges, sweep, type ProfilePoint, type Strip } from './sweep';
import { withSky } from './road';
import { alps, buildTrackside, SITES, type Site } from './trackside';

/** Grand prix trackside: catch fences, tyre walls, braking boards, grandstands with spectators, the pit complex,
 *  sponsor banners, bridges and the old banking. Scenery only; the barrier the cars touch is the track's own wall line.
 *  Everything repeated is instanced, so the whole set costs a few dozen draws. */

const wrap = (track: Track, i: number) => ((i % track.count) + track.count) % track.count;
const inPit = (track: Track, i: number) => {
  const p = track.def.pit; if (!p) return false;
  const f = wrap(track, i) / track.count;
  return p.from <= p.to ? f >= p.from && f < p.to : f >= p.from || f < p.to;
};
let tyreCache: { track: Track; left: Uint8Array; right: Uint8Array } | undefined;
/** Outside of every corner tighter than 120 m, a little either side: where a car that runs out of road ends up. */
function tyreMask(track: Track) {
  if (tyreCache?.track === track) return tyreCache;
  const n = track.count, left = new Uint8Array(n), right = new Uint8Array(n), reach = Math.round(36 / track.step);
  for (let i = 0; i < n; i++) {
    const c = track.curvature[i];
    if (Math.abs(c) < 1 / 120) continue;
    const out = c > 0 ? right : left; // outside of a left-hander is the right
    for (let k = -reach; k <= reach * 2; k++) out[wrap(track, i + k)] = 1;
  }
  return (tyreCache = { track, left, right });
}
/** What stands on the wall line here, for structures.ts: tyres, the concrete pit wall, or the usual Armco. */
export function circuitBarrier(track: Track, i: number, side: number): 'tyres' | 'pit' | undefined {
  const p = track.def.pit;
  if (p && side === p.side && inPit(track, i)) return 'pit';
  const m = tyreMask(track);
  return (side > 0 ? m.left : m.right)[wrap(track, i)] ? 'tyres' : undefined;
}

// --- Layout: worked out once, shared by the builder, the trees and the sponsor boards so that nothing overlaps. ---
const STAND = { length: 30, rows: 16, rise: 0.46, depth: 0.82, base: 2.0, off: 8 }, STAND_BACK = STAND.rows * STAND.depth + 1;
interface Layout { stands: { i: number; side: number }[]; sites: Site[]; banking: Strip; bankTop: Float64Array; keepOut(x: number, z: number): boolean }
let layoutCache: { track: Track; layout: Layout } | undefined;
function layoutOf(track: Track, hf: Heightfield): Layout {
  if (layoutCache?.track === track) return layoutCache.layout;
  const n = track.count, p = track.def.pit, m = (d: number) => Math.round(d / track.step);
  const at = (i: number, lat: number, along = 0): [number, number] => { const j = wrap(track, i); return [track.px[j] + track.lx[j] * lat + track.tx[j] * along, track.pz[j] + track.lz[j] * lat + track.tz[j] * along]; };
  // The old banking ruin is Monza's own; other circuits get none.
  const banking = track.def.id === 'monza' ? strip(MONZA_BANKING) : noStrip(), bankTop = new Float64Array(banking.count);
  // High where it passes over the circuit, sinking to the ground toward both ends.
  let cross = 0, best = Infinity;
  if (banking.count) {
  for (let k = 0; k < banking.count; k++) { const d = Math.abs(hf.roadDistance(banking.px[k], banking.pz[k])); if (d < best) { best = d; cross = k; } }
  const j = track.locate(banking.px[cross], banking.pz[cross]), over = track.py[j];
  for (let k = 0; k < banking.count; k++) {
    const d = Math.abs(k - cross) * banking.step, t = Math.min(1, Math.max(0, (d - 34) / 150)), e = t * t * (3 - 2 * t);
    banking.py[k] = over + 6.4 - 5.6 * e; bankTop[k] = d;
  }
  }
  const want: [number, number][] = [];
  for (let d = -330; d <= 300; d += STAND.length) want.push([m(d), p ? -p.side : 1]);
  for (let i = 0; i < n; i++) {
    const c = track.curvature[i], a = Math.abs(c);
    // The apex of each slow corner, and the long Parabolica: three or four stands looking down on it from outside.
    if (a > 1 / 120 && a >= Math.abs(track.curvature[wrap(track, i - 1)]) && a > Math.abs(track.curvature[wrap(track, i + 1)]))
      for (const k of [0, -1, 1, -2]) want.push([i + m(k * 33), -Math.sign(c)]);
  }
  const stands: Layout['stands'] = [], feet: [number, number][] = [];
  for (const [i, side] of want) {
    const w = track.wall[wrap(track, i)], mid = at(i, side * (w + STAND.off + STAND_BACK / 2));
    if (feet.some(([x, z]) => (x - mid[0]) ** 2 + (z - mid[1]) ** 2 < (STAND.length - 1.5) ** 2)) continue;
    if (p && side === p.side && [-8, 0, 8].some((k) => inPit(track, i + k))) continue;
    // Every corner of the footprint must stand clear of every part of the track, and of the old banking.
    let ok = true;
    for (const along of [-15, 0, 15]) for (const lat of [0, STAND_BACK]) {
      const [x, z] = at(i, side * (w + STAND.off + lat), along);
      if (Math.abs(hf.roadDistance(x, z)) < track.def.halfWidth + track.def.shoulder + 4) ok = false;
      for (let k = 0; k < banking.count; k += 2) if ((banking.px[k] - x) ** 2 + (banking.pz[k] - z) ** 2 < 18 * 18) ok = false;
    }
    if (ok) { stands.push({ i, side }); feet.push(mid); }
  }
  // Trees and boards keep out of the stands (and the view from them), the pits and the banking. Hashed: called per tree.
  const CELL = 8, full = new Set<string>(), key = (x: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
  const fill = (x: number, z: number) => { for (const a of [-5, 0, 5]) for (const b of [-5, 0, 5]) full.add(key(x + a, z + b)); };
  for (const { i, side } of stands) for (let a = -18; a <= 18; a += 6) for (let l = -3; l < STAND.off + STAND_BACK + 4; l += 6) fill(...at(i, side * (track.wall[wrap(track, i)] + l), a));
  if (p) for (let i = 0; i < n; i += 2) if (inPit(track, i)) for (let l = 0; l < 62; l += 6) fill(...at(i, p.side * (track.wall[i] + l)));
  for (let k = 0; k < banking.count; k++) for (const l of [-6, 0, 6]) fill(banking.px[k] + banking.lx[k] * l, banking.pz[k] + banking.lz[k] * l);
  // Marshal posts all round the lap, with camera towers, cranes, screens and hospitality tents in the gaps left over.
  const sites: Site[] = [];
  const place = (kind: Site['kind'], i: number, side: number) => {
    const { off, width, depth } = SITES[kind], w = track.wall[wrap(track, i)] + off;
    for (const a of [-width / 2, 0, width / 2]) for (const l of [0, depth / 2, depth]) {
      const [x, z] = at(i, side * (w + l), a);
      if (full.has(key(x, z)) || Math.abs(hf.roadDistance(x, z)) < track.def.halfWidth + track.def.shoulder + 1) return false;
    }
    const [x, z] = at(i, side * w); sites.push({ kind, i: wrap(track, i), side, y: hf.at(x, z) });
    for (let a = -width / 2; a <= width / 2; a += 4) for (let l = 0; l <= depth; l += 4) fill(...at(i, side * (w + l), a));
    return true;
  };
  let seen = -Infinity;
  for (let i = 0; i < n; i++) {
    const c = track.curvature[i], a = Math.abs(c);
    if (a < 1 / 120 || (i - seen) * track.step < 140) continue;
    seen = i; const out = -Math.sign(c);
    for (const d of [20, -20, 45, -50, 70, -80]) if (place('tower', i + m(d), out)) break;
    for (const d of [-30, 35, -60, 60, 90]) if (place('crane', i + m(d), -out)) break;
    for (const d of [-70, -100, 60, 100, 130]) if (place('screen', i + m(d), -out) || place('screen', i + m(d), out)) break;
  }
  for (let k = 0, i = m(90); i < n - m(60); i += m(310), k++) for (const d of [0, 30, -30, 60]) { const s = k % 2 ? 1 : -1; if (place('tents', i + m(d), s) || place('tents', i + m(d), -s)) break; }
  for (let k = 0, i = m(60); i < n - m(40); i += m(170), k++) for (const d of [0, 15, -15, 30]) { const s = k % 2 ? 1 : -1; if (place('post', i + m(d), s) || place('post', i + m(d), -s)) break; }
  const layout: Layout = { stands, sites, banking, bankTop, keepOut: (x, z) => full.has(key(x, z)) };
  layoutCache = { track, layout }; return layout;
}
/** True where trees, bushes and sponsor boards would grow through something built. */
export const circuitKeepOut = (track: Track, hf: Heightfield) => layoutOf(track, hf).keepOut;

/** A road-like strip every 4 m along a smooth line through x, z pairs. */
function noStrip(): Strip { const a = () => new Float64Array(0); return { count: 0, step: 4, px: a(), py: a(), pz: a(), tx: a(), ty: a(), tz: a(), lx: a(), lz: a(), bank: a() } as Strip; }
function strip(flat: number[]): Strip {
  const pts: THREE.Vector3[] = []; for (let k = 0; k < flat.length; k += 2) pts.push(new THREE.Vector3(flat[k], 0, flat[k + 1]));
  const curve = new THREE.CatmullRomCurve3(pts), step = 4, count = Math.floor(curve.getLength() / step), a = () => new Float64Array(count);
  const s = { count, step, px: a(), py: a(), pz: a(), tx: a(), ty: a(), tz: a(), lx: a(), lz: a(), bank: a() };
  for (let k = 0; k < count; k++) { const u = k / (count - 1), q = curve.getPointAt(u), t = curve.getTangentAt(u); s.px[k] = q.x; s.pz[k] = q.z; s.tx[k] = t.x; s.tz[k] = t.z; s.lx[k] = t.z; s.lz[k] = -t.x; }
  return s;
}

const std = (o: THREE.MeshStandardNodeMaterialParameters) => new THREE.MeshStandardNodeMaterial(o);
const box = (w: number, h: number, d: number, x: number, y: number, z: number) => boxUv(new THREE.BoxGeometry(w, h, d).translate(x, y, z));
const flip = (q: ProfilePoint[]) => q.map(([x, y, v]) => [-x, y, v] as ProfilePoint);

export function buildCircuit(track: Track, sky: Float32Array, set: PbrSet, hf: Heightfield): THREE.Group {
  const g = new THREE.Group(), n = track.count, plan = layoutOf(track, hf), m = (d: number) => Math.round(d / track.step);
  const concrete = std({ roughness: 0.88 }), cuv: any = attribute('uv', 'vec2');
  // Two scales of the same photograph, pulled toward a clean pale grey: stained concrete, not a patterned wall.
  concrete.colorNode = mix(texture(set.diff, cuv.mul(0.28)).rgb, texture(set.diff, cuv.mul(0.07)).rgb, 0.5).mul(0.55).add(vec3(0.2, 0.2, 0.195));
  const white = std({ color: 0xe4e6e6, roughness: 0.45, metalness: 0.1 }), steel = std({ color: 0x747b80, metalness: 0.75, roughness: 0.45 }), dark = std({ color: 0x23272b, metalness: 0.5, roughness: 0.5 });
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, cast = true) => {
    const o = new THREE.Mesh(geo, mat); o.castShadow = cast; o.receiveShadow = true; o.matrixAutoUpdate = false; g.add(o); return o;
  };
  const put = (geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[], cast = true) => { if (list.length) g.add(instances(geo, mat, list, cast)); };
  const pose = (i: number, lat: number, up = 0, turn = 0) => {
    const j = wrap(track, i), M = new THREE.Matrix4().makeRotationY(Math.atan2(track.tx[j], track.tz[j]) + turn);
    return M.setPosition(track.px[j] + track.lx[j] * lat, track.py[j] + up, track.pz[j] + track.lz[j] * lat);
  };
  // Local +x points left of travel; turned half round on the right, so that +x always leads away from the track.
  const away = (i: number, side: number, off: number, up = 0) => pose(i, side * (track.wall[wrap(track, i)] + off), up, side > 0 ? 0 : Math.PI);

  // --- Catch fence, only where people or a hard impact are behind it; elsewhere the park stays in view. ---
  const fenced = { 1: new Uint8Array(n), [-1]: new Uint8Array(n) } as Record<number, Uint8Array>;
  for (const { i, side } of plan.stands) for (let k = -m(21); k <= m(21); k++) fenced[side][wrap(track, i + k)] = 1;
  for (const side of [1, -1]) for (let i = 0; i < n; i++) { const b = circuitBarrier(track, i, side); if (b === 'tyres') fenced[side][i] = 1; if (b === 'pit') fenced[side][i] = 0; }
  const fence = std({ color: 0x83898d, metalness: 0.6, roughness: 0.45, side: THREE.DoubleSide, transparent: true, depthWrite: false });
  {
    const q: any = attribute('uv', 'vec2'), cell = 0.1, gauge = 0.0045;
    // Coverage of a pixel by the wires: crisp lines up close, melting into an even, faint veil once a wire is thinner
    // than a pixel. The old version kept them a pixel wide at any distance, which read as a dark dotted screen.
    const wire = (t: any) => { const w = max(fwidth(t), 0.0004), d = abs(fract(t.div(cell)).sub(0.5)).mul(cell), line = float(gauge).add(w).mul(0.5).sub(d).div(w).clamp(0, 1).mul(float(gauge).div(w).min(1)); return mix(line, float(gauge / cell), smoothstep(0.18, 0.45, w.div(cell))); };
    const cable = (at: number) => { const w = max(fwidth(q.x), 0.0004), r = 0.012; return float(r).add(w.mul(0.5)).sub(abs(q.x.sub(at))).div(w).clamp(0, 1).mul(float(r * 2).div(w).min(1)); };
    fence.opacityNode = max(max(wire(q.x.add(q.y)), wire(q.x.sub(q.y))), max(max(cable(0.05), cable(1.15)), max(cable(2.25), cable(3.3)))).mul(0.9);
  }
  const posts: THREE.Matrix4[] = [], every = m(4);
  if (!detail.sparse) for (const side of [1, -1]) {
    const profile = (w: number): ProfilePoint[] => side > 0 ? [[w + 0.22, 4.3, 3.4], [w + 0.22, 0.9, 0]] : [[-w - 0.22, 0.9, 0], [-w - 0.22, 4.3, 3.4]];
    for (const r of ranges(track, (i) => !!fenced[side][i])) for (const [a, b] of chunks(r)) add(sweep(track, a, b, (i) => profile(track.wall[i])), fence, false).renderOrder = 4;
    for (let i = 0; i < n; i += every) if (fenced[side][i]) posts.push(pose(i, side * (track.wall[i] + 0.27), 2.2));
  }
  put(new THREE.CylinderGeometry(0.045, 0.045, 4.4, 8), steel, posts);

  // --- Tyre walls behind a conveyor belt: white with one red band, panel seams and scuffs. ---
  const belt = std({ roughness: 0.7 });
  {
    const q: any = attribute('uv', 'vec2'), aa = max(fwidth(q.x), 0.003), as = max(fwidth(q.y), 0.003), front = step(q.x, 1.1);
    const band = smoothstep(aa.add(0.17), float(0.17).sub(aa), abs(q.x.sub(0.72))), seam = smoothstep(as.add(0.02), float(0.012), abs(fract(q.y.div(2.5)).sub(0.5)).mul(2.5)).mul(smoothstep(0.3, 0.05, as));
    const scuff = grain(vec2(q.y.mul(0.9), q.x.mul(7))).mul(0.5).add(0.5).mul(smoothstep(0.7, 0.0, q.x)).mul(0.35);
    const face = mix(vec3(0.74, 0.74, 0.72), vec3(0.56, 0.025, 0.025), band).mul(float(1).sub(scuff)).mul(float(1).sub(seam.mul(0.55)));
    const tyres = vec3(0.035).mul(smoothstep(0.0, 0.16, abs(fract(q.y.div(0.62)).sub(0.5))).mul(0.8).add(0.5));
    belt.colorNode = mix(tyres, face, front);
    belt.aoNode = attribute('sky', 'float') as any;
  }
  for (const side of [1, -1]) {
    const profile = (w: number): ProfilePoint[] => { const p: ProfilePoint[] = [[w + 1.0, 1.1, 2.0], [w + 0.05, 1.1, 1.1], [w + 0.02, 0, 0]]; return side > 0 ? p : flip(p).reverse(); };
    for (const r of ranges(track, (i) => circuitBarrier(track, i, side) === 'tyres')) for (const [a, b] of chunks(r)) add(withSky(sweep(track, a, b, (i) => profile(track.wall[i])), track, sky), belt);
  }

  // --- Sponsor banners on the Armco along the straights, as cars arrive at the corners. ---
  const runs: [number, number, number][] = []; // first sample, panels, side
  const banner = SPONSORS.map((s) => bannerMaterial(s)), panels: THREE.Matrix4[][] = SPONSORS.map(() => []);
  const plain = (i: number, side: number) => circuitBarrier(track, i, side) === undefined && Math.abs(track.curvature[wrap(track, i)]) < 1 / 700;
  for (const side of [1, -1]) for (const [a, b] of ranges(track, (i) => plain(i, side))) {
    if ((b - a) * track.step < 90) continue;
    for (let e = b - m(14); e - m(96) > a; e -= m(430)) runs.push([e - m(96), 12, side]);
  }
  for (const [from, count, side] of runs) for (let k = 0; k < count; k++) panels[Math.floor(k / 3) % SPONSORS.length].push(away(from + m(k * 8), side, 0.45, 1.5));
  // Without grandstands their sponsor banners move to the barrier, as more of the same panels: no extra draws.
  if (detail.sparse) plan.stands.forEach(({ i, side }, s) => { for (const d of [-12, -4, 4, 12]) {
    const M = away(i + m(d), side, 0.45, 1.5), e = M.elements;
    if (panels.every((l) => l.every(({ elements: o }) => Math.hypot(o[12] - e[12], o[14] - e[14]) > 7.6))) panels[s % SPONSORS.length].push(M);
  } });
  // Hoardings stand just behind the rail and clear it, facing the track: -x in the local frame.
  panels.forEach((list, k) => put(new THREE.PlaneGeometry(7.9, 0.94).rotateY(-Math.PI / 2), banner[k], list, false));

  pits(track, sky, add, put, away, { white, steel, dark, concrete, banner });

  // --- Braking boards 300, 200 and 100 m before every heavy stop, on the outside of the approach. ---
  const boards: THREE.Matrix4[][] = [[], [], []], legs: THREE.Matrix4[] = [];
  // A corner worth boards: tighter than 140 m, reached after 320 m or more of nearly straight road. The boards count
  // down to where the bend begins (curvature past 1/400), not to its apex.
  let calm = 0, run = 0, entry = -1;
  for (let i = 0; i < n * 2; i++) {
    const c = Math.abs(track.curvature[wrap(track, i)]);
    if (c < 1 / 400) { calm++; entry = -1; continue; }
    if (entry < 0) { entry = i; run = calm; }
    calm = 0;
    if (c > 1 / 140 && run * track.step > 320 && entry >= n) {
      const side = -Math.sign(track.curvature[wrap(track, i)]) || 1;
      [3, 2, 1].forEach((k, b) => {
        const j = entry - Math.round((k * 100) / track.step), lat = side * (track.wall[wrap(track, j)] - 0.5);
        boards[b].push(pose(j, lat, 1.75)); legs.push(pose(j, lat, 0.6));
      });
      run = 0;
    }
  }
  boards.forEach((list, b) => put(new THREE.PlaneGeometry(1.5, 1.15).rotateY(Math.PI), boardMaterial(['300', '200', '100'][b]), list));
  put(new THREE.BoxGeometry(0.09, 1.2, 0.09), steel, legs);

  // --- Grandstands. ---
  if (!detail.sparse) {
  const stands = plan.stands.map(({ i, side }) => away(i, side, STAND.off)), parts = grandstand();
  put(parts.concrete, concrete, stands); put(parts.white, white, stands); put(parts.steel, steel, stands);
  put(parts.people, crowd(), stands, false);
  SPONSORS.forEach((_, k) => put(new THREE.PlaneGeometry(STAND.length - 0.6, 1.1).rotateY(-Math.PI / 2).translate(-0.03, 1.25, 0), bannerMaterial(SPONSORS[k], 4), stands.filter((_, s) => s % SPONSORS.length === k), false));

  // --- Flags along the stand roofs and the paddock. ---
  const poles: THREE.Matrix4[] = [], flags: THREE.Matrix4[][] = [[], []];
  const top = STAND.base + STAND.rows * STAND.rise + 4.6;
  plan.stands.forEach(({ i, side }, k) => { for (const z of [-10, 0, 10]) { const M = away(i, side, STAND.off + STAND_BACK - 0.6, top).multiply(new THREE.Matrix4().makeTranslation(0, 0, z)); poles.push(M); flags[(k + (z ? 0 : 1)) % 2].push(M); } });
  put(new THREE.CylinderGeometry(0.035, 0.05, 4.4, 6).translate(0, 2.2, 0), white, poles, false);
  [['#0b7a3b', '#f2f2ee', '#c8202a'], ['#c8141d', '#c8141d', '#c8141d']].forEach((c, k) => put(new THREE.PlaneGeometry(2.4, 1.5, 12, 1).translate(1.2, 3.6, 0), flagMaterial(c), flags[k], false));
  }

  // --- Sponsor footbridges over two of the straights, and the old banking. ---
  const spans: THREE.Matrix4[][] = SPONSORS.map(() => []), all: THREE.Matrix4[] = [], wide = track.def.halfWidth + track.def.shoulder + 1.6;
  [0.262, 0.742].forEach((f, k) => { const M = pose(f * n | 0, 0); spans[k % SPONSORS.length].push(M); all.push(M); });
  const truss: THREE.BufferGeometry[] = [box(wide * 2 + 5, 0.25, 2.4, 0, 6.5, 0), box(wide * 2 + 5, 0.18, 2.6, 0, 9.1, 0)];
  for (const s of [-1, 1]) for (const z of [-0.9, 0.9]) truss.push(box(0.35, 10.6, 0.35, s * (wide + 1.2), 3.9, z));
  put(mergeGeometries(truss)!, white, all);
  spans.forEach((list, k) => put(mergeGeometries([new THREE.PlaneGeometry(wide * 2 + 4, 2.4).rotateY(Math.PI).translate(0, 7.85, -1.25), new THREE.PlaneGeometry(wide * 2 + 4, 2.4).translate(0, 7.85, 1.25)])!, bannerMaterial(SPONSORS[k], 3.6), list));

  buildTrackside(plan.sites.filter((s) => !detail.sparse || s.kind === 'screen').map((s) => ({ ...s, at: away(s.i, s.side, SITES[s.kind].off, s.y - track.py[s.i]) })), put, SPONSORS.map((s) => bannerMaterial(s)));
  g.add(alps(track));

  const bk = plan.banking, piers: THREE.Matrix4[] = [];
  const slab: ProfilePoint[] = [[5.4, 6.6, 0], [5.0, 5.6, 1], [2.4, 2.9, 4.6], [-0.6, 1.0, 8.2], [-5, 0, 13], [-5, -0.55, 13.6], [-0.6, 0.4, 18], [2.4, 2.2, 21.6], [5.4, 5.0, 25.4], [5.4, 6.6, 27]];
  if (bk.count) for (const [a, b] of chunks([0, bk.count - 1])) { const s = sweep(bk, a, b, () => slab); s.setAttribute('sky', new THREE.BufferAttribute(new Float32Array(s.getAttribute('position').count).fill(1), 1)); add(s, concrete); }
  for (let k = 1; k < bk.count - 1; k += 2) for (const [lat, up] of [[5, 4.6], [1.2, 1.4], [-4.4, -0.4]] as const) {
    const x = bk.px[k] + bk.lx[k] * lat, z = bk.pz[k] + bk.lz[k] * lat, j = track.locate(x, z), y = bk.py[k] + up, foot = hf.at(x, z) - 1;
    const off = Math.abs((x - track.px[j]) * track.lx[j] + (z - track.pz[j]) * track.lz[j]);
    if (off < track.wall[j] + 1.2 && Math.abs(hf.roadDistance(x, z)) < 30) continue; // never in the road
    if (y - foot > 0.8) piers.push(new THREE.Matrix4().makeRotationY(Math.atan2(bk.tx[k], bk.tz[k])).scale(new THREE.Vector3(1, y - foot, 1)).setPosition(x, (y + foot) / 2, z));
  }
  put(boxUv(new THREE.BoxGeometry(0.55, 1, 0.7)), concrete, piers);
  return g;
}

type Add = (geo: THREE.BufferGeometry, mat: THREE.Material, cast?: boolean) => THREE.Mesh;
type Put = (geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[], cast?: boolean) => void;
type Away = (i: number, side: number, off: number, up?: number) => THREE.Matrix4;

/** Pit lane, pit wall stands, and a two-storey building with open, lit garages below a glazed hospitality floor. */
function pits(track: Track, sky: Float32Array, add: Add, put: Put, away: Away, mat: Record<'white' | 'steel' | 'dark' | 'concrete', THREE.Material> & { banner: THREE.Material[] }) {
  const p = track.def.pit; if (!p) return;
  const s = p.side, n = track.count, w0 = track.def.halfWidth + track.def.shoulder, lane = std({ roughness: 0.85 });
  {
    const r: any = attribute('road', 'vec2'), lat = abs(r.y), aa = max(fwidth(lat), 0.004), as = max(fwidth(r.x), 0.01), tone = grain(positionWorld.xz.mul(0.35)).mul(0.02).add(0.2);
    const line = (at: number, w = 0.07) => smoothstep(aa.add(w), float(w).sub(aa), abs(lat.sub(at)));
    // Fast lane by the wall, then the working lane with a painted box in front of each garage.
    const bay = abs(fract(r.x.div(14)).sub(0.5)).mul(14), boxes = smoothstep(as.add(0.07), float(0.07).sub(as), abs(bay.sub(5.4))).mul(step(w0 + 8.2, lat)).mul(step(lat, w0 + 13.8));
    lane.colorNode = mix(mix(vec3(tone), vec3(0.8, 0.8, 0.77), max(max(line(w0 + 7.4), line(w0 + 2.2)), boxes).mul(0.9)), vec3(0.75, 0.55, 0.05), line(w0 + 13.8).mul(0.9));
  }
  const prof = (w: number): ProfilePoint[] => { const q: ProfilePoint[] = [[w + 0.4, 0.03, 0], [w + 22, 0.03, 1]]; return s > 0 ? q.reverse() : flip(q); };
  for (const r of ranges(track, (i) => inPit(track, i))) for (const [a, b] of chunks(r)) add(withSky(sweep(track, a, b, (i) => prof(track.wall[i])), track, sky), lane, false);

  // The building stands on the straight part only: 14 m bays, each an instance.
  const BAY = 14, bays: THREE.Matrix4[] = [], walls: THREE.Matrix4[] = [];
  const first = Math.round((p.from + 0.012) * n), count = Math.floor((((p.to - p.from + 1) % 1) - 0.02) * track.length / BAY);
  const i0 = wrap(track, first);
  for (let k = 0; k < count; k++) {
    const d = (k + 0.5) * BAY / track.step, i = i0 + Math.floor(d), M = away(i, s, 15.2).multiply(new THREE.Matrix4().makeTranslation(0, 0, (d % 1) * track.step * s));
    bays.push(M); if (k % 2 === 0) walls.push(away(i, s, 1.1));
  }
  // Local frame: front on x = 0, +x into the building.
  const D = 15, shell: THREE.BufferGeometry[] = [], frame: THREE.BufferGeometry[] = [];
  const sides: THREE.BufferGeometry[] = [];
  for (const z of [-BAY / 2, BAY / 2]) { shell.push(box(0.5, 4.3, 0.5, 0.25, 2.15, z * 0.965)); sides.push(box(D - 6.5, 4.3, 0.2, (D - 6) / 2 + 0.4, 2.15, z * 0.984)); } // front pillars, party walls
  shell.push(box(0.5, 1.0, BAY, 0.3, 4.3, 0), box(D + 2.4, 0.35, BAY, D / 2 - 1.2, 4.85, 0)); // lintel, then the first floor, which overhangs the lane as a balcony
  shell.push(box(D + 3.6, 0.35, BAY, D / 2 - 1.8, 9.0, 0), box(0.25, 0.7, BAY, -3.6, 9.15, 0), box(0.4, 9, BAY, D, 4.5, 0)); // roof, fascia, back
  for (const z of [-BAY / 2 + 0.2, 0, BAY / 2 - 0.2]) frame.push(box(0.16, 4, 0.16, 0.6, 7, z), box(0.12, 4, 0.12, -2.2, 7, z)); // mullions and balcony posts
  frame.push(box(0.06, 0.06, BAY, -2.3, 6.05, 0), box(0.04, 0.04, BAY, -2.3, 5.7, 0), box(0.04, 0.04, BAY, -2.3, 5.35, 0));
  put(mergeGeometries(shell)!, mat.white, bays); if (!detail.sparse) put(mergeGeometries(frame)!, mat.dark, bays, false);
  const glass = std({ color: 0x0d1a22, roughness: 0.06, metalness: 0.75 }); put(new THREE.PlaneGeometry(BAY, 3.8).rotateY(-Math.PI / 2).translate(0.7, 6.95, 0), glass, bays, false);

  // Inside: a team-coloured back wall with equipment, a pale floor and strip lights, bright enough to read from the track.
  const id: any = varying(float(instanceIndex as any)), hue = fract(floor(id.div(2)).mul(0.381966).add(0.1)), q: any = uv();
  const teams = [[0.45, 0.02, 0.02], [0.02, 0.16, 0.16], [0.02, 0.05, 0.16], [0.6, 0.22, 0.02], [0.03, 0.16, 0.42], [0.3, 0.31, 0.32]];
  let team: any = vec3(...(teams[0] as [number, number, number])); teams.slice(1).forEach((c, k) => { team = mix(team, vec3(...(c as [number, number, number])), step((k + 1) / teams.length, hue)); });
  const inside = std({ roughness: 0.7 }), aq = max(fwidth(q.x), 0.0005), shelf = step(q.y, 0.42).mul(step(0.12, abs(q.x.sub(0.5)))), drawers = smoothstep(0.02, 0.05, abs(fract(q.y.mul(9)).sub(0.5))).mul(smoothstep(0.01, 0.04, abs(fract(q.x.mul(12)).sub(0.5))));
  const stripe = smoothstep(aq.add(0.02), float(0.02).sub(aq), abs(q.x.sub(0.5)).sub(0.2).abs());
  inside.colorNode = mix(mix(team, vec3(0.8), stripe.mul(step(0.42, q.y))), vec3(0.12).mul(drawers.mul(0.6).add(0.5)), shelf);
  inside.emissiveNode = (inside.colorNode as any).mul(0.55).add(vec3(0.95, 0.97, 1).mul(smoothstep(0.93, 0.95, q.y)).mul(1.4));
  put(new THREE.PlaneGeometry(BAY - 0.5, 3.8).rotateY(-Math.PI / 2).translate(8.8, 1.95, 0), inside, bays, false);
  if (!detail.sparse) { // the open garages read well enough at speed without their fittings
  // Party walls in the team's colour as a band on dark grey, dimmer toward the floor and lit from above like the rest.
  const partition = std({ roughness: 0.75 }), height: any = uv().y;
  partition.colorNode = mix(vec3(0.11, 0.115, 0.125), team.mul(1.3), smoothstep(0.62, 0.58, abs(height.sub(2.5))));
  partition.emissiveNode = (partition.colorNode as any).mul(smoothstep(0, 4, height).mul(0.4).add(0.15));
  put(mergeGeometries(sides)!, partition, bays, false);
  const ground = std({ color: 0x777c80, roughness: 0.3 }); ground.emissiveNode = vec3(0.035, 0.037, 0.04); put(new THREE.PlaneGeometry(9, BAY - 0.5).rotateX(-Math.PI / 2).translate(4.5, 0.06, 0), ground, bays, false);
  const head = std({ roughness: 0.5 }); head.colorNode = mix(team.mul(1.2), vec3(0.85), smoothstep(aq.add(0.004), float(0.002), abs(q.y.sub(0.12)))); put(new THREE.PlaneGeometry(BAY - 0.1, 0.96).rotateY(-Math.PI / 2).translate(0.03, 4.32, 0), head, bays, false);
  }
  // Pit wall: each team's covered stand with a row of screens, seen from behind the wall.
  const perch = [box(1.5, 0.12, 5.4, 0.9, 2.95, 0), box(0.12, 2.9, 0.12, 1.5, 1.45, -2.5), box(0.12, 2.9, 0.12, 1.5, 1.45, 2.5), box(0.5, 0.1, 5, 0.5, 1.15, 0), box(0.9, 0.5, 5, 1.1, 0.35, 0)];
  put(mergeGeometries(perch)!, mat.dark, walls);
  put(new THREE.PlaneGeometry(5.4, 0.34).rotateY(-Math.PI / 2).translate(0.13, 2.95, 0), mat.banner[0], walls, false);
}

/** Loads a partner's logo into a canvas drawing: type first, the real logo once it arrives. */
function drawn(width: number, height: number, sp: Sponsor, draw: (x: CanvasRenderingContext2D, logo?: HTMLImageElement) => void) {
  const c = document.createElement('canvas'); c.width = width; c.height = height;
  const x = c.getContext('2d')!, tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; tex.wrapS = THREE.RepeatWrapping;
  const go = (logo?: HTMLImageElement) => { draw(x, logo); tex.needsUpdate = true; };
  go(); const img = new Image(); img.onload = () => go(img); img.onerror = () => undefined; img.src = sp.logo;
  return tex;
}
/** A long trackside banner, the partner's logo repeated along it. */
function bannerMaterial(sp: Sponsor, repeat = 1) {
  const tex = drawn(1024, 128, sp, (x, logo) => {
    const grad = x.createLinearGradient(0, 0, 0, 128); grad.addColorStop(0, sp.bg[0]); grad.addColorStop(1, sp.bg[1]); x.fillStyle = grad; x.fillRect(0, 0, 1024, 128);
    x.fillStyle = sp.accent; x.fillRect(0, 0, 1024, 7); x.fillRect(0, 121, 1024, 7);
    x.textBaseline = 'middle'; x.textAlign = 'center'; x.fillStyle = sp.ink ?? '#fff';
    // Without a slogan the logo takes both halves of the panel.
    for (const at of sp.line ? [256] : [256, 768]) if (logo?.naturalWidth) { const h = Math.min(78, 400 * logo.naturalHeight / logo.naturalWidth), w = h * logo.naturalWidth / logo.naturalHeight; x.drawImage(logo, at - w / 2, 64 - h / 2, w, h); }
    else { x.font = '800 84px "Saira Variable", "Arial Narrow", sans-serif'; x.fillText(sp.name.toUpperCase(), at, 68, 440); }
    if (sp.line) { x.font = '600 46px "Saira Variable", "Arial Narrow", sans-serif'; x.fillText(sp.line, 768, 67, 470); }
  });
  const b = std({ roughness: 0.55, side: THREE.DoubleSide }), t = texture(tex, uv().mul(vec2(repeat, 1)));
  b.colorNode = t.rgb; b.emissiveNode = t.rgb.mul(0.12); b.addEventListener('dispose', () => tex.dispose());
  return b;
}
function boardMaterial(text: string) {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 196;
  const c = cv.getContext('2d')!;
  c.fillStyle = '#f4f4f0'; c.fillRect(0, 0, 256, 196); c.fillStyle = '#c4161c'; c.fillRect(0, 0, 256, 18); c.fillRect(0, 178, 256, 18);
  c.fillStyle = '#111'; c.font = '800 128px "Saira Variable", "Arial Narrow", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(text, 128, 102);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  const m = std({ map: t, roughness: 0.5, side: THREE.DoubleSide }); m.addEventListener('dispose', () => t.dispose());
  return m;
}
/** Three upright bands of colour on cloth that ripples more toward its free end. */
function flagMaterial(colors: string[]) {
  const m = std({ roughness: 0.8, side: THREE.DoubleSide }), [a, b, c] = colors.map((x) => vec3(...(new THREE.Color(x).toArray() as [number, number, number]))), x = uv().x;
  const phase: any = time.mul(5).sub(positionGeometry.x.mul(3.2)).add(float(instanceIndex as any).mul(1.7)), wave = sin(phase).mul(positionGeometry.x).mul(0.11);
  m.positionNode = positionGeometry.add((vec3 as any)(0, wave.mul(0.35), wave));
  m.colorNode = mix(mix(a, b, step(1 / 3, x)), c, step(2 / 3, x)).mul((varying(sin(phase.add(1.2))) as any).mul(0.14).add(0.92));
  return m;
}

/** One 30 m stand. Local frame: +x away from the track, +z along it, y up; the front edge stands on x = 0.
 *  A stepped concrete rake on a front wall, steel frames, and a thin white roof cantilevered over the rows. */
function grandstand() {
  const { length: L, rows, rise, depth, base } = STAND, conc: THREE.BufferGeometry[] = [], wht: THREE.BufferGeometry[] = [], stl: THREE.BufferGeometry[] = [], people: THREE.BufferGeometry[] = [];
  const top = base + rows * rise, back = rows * depth + 0.8, seatW = 0.56, across = 32;
  conc.push(box(0.35, base + 1.5, L, 0.18, base / 2 - 0.75, 0));
  for (let r = 0; r < rows; r++) {
    const y = base + (r + 1) * rise, x = 0.8 + r * depth;
    conc.push(box(depth, rise + 0.2, L, x + depth / 2, y - rise / 2 - 0.1, 0));
    // A card of seated people per row, leaning back with the rake. Each row starts at its own place in the picture.
    const card = new THREE.PlaneGeometry(L - 0.8, 1.32).rotateY(-Math.PI / 2).translate(x + 0.42, y + 0.6, 0), q = card.getAttribute('uv'), nn = card.getAttribute('normal');
    const band = r % 4, shift = (r * 13) % across;
    for (let k = 0; k < q.count; k++) { q.setXY(k, (q.getX(k) * (L - 0.8) / seatW + shift) / across, (band + 0.015 + q.getY(k) * 0.97) / 4); nn.setXYZ(k, -0.62, 0.78, 0); }
    people.push(card);
  }
  // Raked side panels: low enough that a row of stands reads as one building with aisles between.
  for (const z of [-L / 2 + 0.06, L / 2 - 0.06]) {
    const shape = new THREE.Shape([new THREE.Vector2(0, -1.5), new THREE.Vector2(back, -1.5), new THREE.Vector2(back, top + 0.9), new THREE.Vector2(0.7, base + 1.1), new THREE.Vector2(0, base + 0.9)]);
    conc.push(boxUv(new THREE.ExtrudeGeometry(shape, { depth: 0.12, bevelEnabled: false }).translate(0, 0, z - 0.06)));
  }
  wht.push(box(0.2, top + 4.0, L, back + 0.1, (top + 4.0) / 2 - 0.5, 0)); // rear cladding
  const roof = boxUv(new THREE.BoxGeometry(back + 3.2, 0.14, L + 0.1)).applyMatrix4(new THREE.Matrix4().makeRotationZ(-0.1)).translate(back / 2 - 1.2, top + 4.5, 0); wht.push(roof);
  wht.push(box(0.16, 0.6, L, -2.75, top + 5.2, 0)); // front fascia
  for (let z = -L / 2 + 3; z < L / 2; z += 6) {
    stl.push(box(0.22, 5.2, 0.22, back - 0.5, top + 1.9, z));
    stl.push(box(back + 2.6, 0.32, 0.14, 0, 0, 0).applyMatrix4(new THREE.Matrix4().makeRotationZ(-0.1)).translate(back / 2 - 1.1, top + 4.26, z));
    stl.push(box(0.12, 4.6, 0.12, 0, 0, 0).applyMatrix4(new THREE.Matrix4().makeRotationZ(0.9)).translate(back - 2.2, top + 2.7, z)); // brace
  }
  stl.push(box(0.05, 0.05, L, 0.3, base + 0.95, 0), box(0.05, 0.05, L, 0.3, base + 0.5, 0)); // front handrail
  const un = (l: THREE.BufferGeometry[]) => mergeGeometries(l.map((x) => (x.index ? x.toNonIndexed() : x)))!;
  return { concrete: un(conc), white: un(wht), steel: un(stl), people: mergeGeometries(people)! };
}

/** Spectators: 128 seated and standing figures drawn once into a picture, four rows of 32, then cut out on a card for
 *  each row of each stand. Race-day colours, red above all; a few empty seats, caps, sunglasses, raised arms, flags. */
function crowd() {
  const W = 64, H = 152, cv = document.createElement('canvas'); cv.width = W * 32; cv.height = H * 4;
  const x = cv.getContext('2d')!, r = rng(1922), pick = <T,>(l: T[]) => l[Math.floor(r() * l.length)];
  const tops = ['#b3141b', '#c21a20', '#a30f16', '#b8161d', '#d8d8d4', '#e4e2dc', '#22262c', '#1d2b4a', '#2d4f86', '#5b6168', '#86705a', '#c98a1c', '#2f5a45', '#7d8fa3'], skins = ['#e0ac86', '#d39a73', '#c68a62', '#a86e49', '#7a4b30', '#eabf9d'], hairs = ['#1c1512', '#2e211a', '#4a3322', '#7a5a38', '#a98a5a', '#8b8b8b'], legs = ['#26303f', '#1b1d22', '#3a4658', '#6f6653', '#31353b'];
  const shade = (h: string, k: number) => { const c = new THREE.Color(h); return `#${c.multiplyScalar(k).getHexString()}`; };
  const round = (a: number, b: number, w: number, h: number, q: number) => { x.beginPath(); x.roundRect(a, b, w, h, q); x.fill(); };
  for (let row = 0; row < 4; row++) for (let k = 0; k < 32; k++) {
    const cx = k * W + W / 2, floorY = (row + 1) * H - 3, stand = r() < 0.16, empty = r() < 0.1;
    // Seat: a moulded blue shell.
    x.fillStyle = '#173a78'; round(cx - 25, floorY - 72, 50, 50, 9); x.fillStyle = '#1f4a94'; round(cx - 25, floorY - 34, 50, 12, 5);
    if (empty) continue;
    const top = pick(tops), skin = pick(skins), hair = pick(hairs), leg = pick(legs), lean = (r() - 0.5) * 8, tall = (stand ? 24 : 0) + r() * 8, sh = floorY - 88 - tall, hx = cx + lean, w = 19 + r() * 4;
    // Legs: knees toward the viewer when seated.
    x.fillStyle = leg; if (stand) round(cx - 14, floorY - 62, 28, 62, 6); else { round(cx - 17, floorY - 38, 15, 38, 6); round(cx + 2, floorY - 38, 15, 38, 6); x.fillStyle = shade(leg, 1.5); round(cx - 17, floorY - 40, 15, 9, 5); round(cx + 2, floorY - 40, 15, 9, 5); }
    // Torso, lit from above.
    const grad = x.createLinearGradient(0, sh, 0, floorY - 34); grad.addColorStop(0, shade(top, 1.15)); grad.addColorStop(1, shade(top, 0.55)); x.fillStyle = grad;
    x.beginPath(); x.moveTo(hx - 6, sh - 3); x.quadraticCurveTo(hx - w - 3, sh + 1, hx - w - 2, sh + 18); x.lineTo(cx - w + 3, floorY - 36); x.lineTo(cx + w - 3, floorY - 36); x.lineTo(hx + w + 2, sh + 18); x.quadraticCurveTo(hx + w + 3, sh + 1, hx + 6, sh - 3); x.fill();
    // Arms: in the lap, or raised.
    const up = r() < (stand ? 0.6 : 0.1); x.lineCap = 'round';
    for (const s of [-1, 1]) {
      const raised = up && (s > 0 || r() < 0.6);
      x.strokeStyle = shade(top, 0.8); x.lineWidth = 9; x.beginPath(); x.moveTo(hx + s * w, sh + 9);
      if (raised) { x.lineTo(hx + s * (w + 4), sh - 10); x.stroke(); x.strokeStyle = skin; x.lineWidth = 6; x.beginPath(); x.moveTo(hx + s * (w + 4), sh - 12); x.lineTo(hx + s * (w - 1), sh - 34); x.stroke(); }
      else { x.lineTo(cx + s * (w + 2), sh + 32); x.stroke(); x.strokeStyle = skin; x.lineWidth = 6; x.beginPath(); x.moveTo(cx + s * (w + 1), sh + 34); x.lineTo(cx + s * 6, floorY - 40); x.stroke(); }
    }
    // Neck, head, hair or cap, sunglasses.
    x.fillStyle = shade(skin, 0.7); x.fillRect(hx - 4, sh - 8, 8, 9);
    const hy = sh - 18, face = x.createLinearGradient(0, hy - 12, 0, hy + 12); face.addColorStop(0, skin); face.addColorStop(1, shade(skin, 0.72)); x.fillStyle = face; x.beginPath(); x.ellipse(hx, hy, 9.5, 12, 0, 0, 7); x.fill();
    const cap = r() < 0.42; x.fillStyle = cap ? pick(['#b3141b', '#b3141b', '#e8e8e4', '#1a1d22', '#1d2b4a']) : hair;
    x.beginPath(); x.ellipse(hx, hy - 4, 10.5, 10, 0, Math.PI, 0); x.fill(); if (cap) round(hx - 11, hy - 6, 22, 4, 2); else if (r() < 0.35) { round(hx - 11, hy - 5, 4, 18, 2); round(hx + 7, hy - 5, 4, 18, 2); }
    if (r() < 0.45) { x.fillStyle = '#15171a'; round(hx - 8, hy - 1, 16, 4, 2); }
  }
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = THREE.RepeatWrapping; tex.anisotropy = 8;
  const m = std({ roughness: 0.9, side: THREE.DoubleSide, alphaTest: detail.lite ? 0.4 : 0.04 }); m.alphaToCoverage = true;
  const start: any = varying(floor(fract(float(instanceIndex as any).mul(0.618)).mul(32)).div(32)), t: any = texture(tex, uv().add(vec2(start, 0)));
  // Empty texels are black, so smaller mip levels darken toward the outline: divide that back out.
  const ink = t.rgb.div(t.a.max(0.25));
  m.colorNode = ink; m.opacityNode = detail.lite ? t.a : t.a.sub(0.4).div(fwidth(t.a).max(0.001)).add(0.5).clamp(0, 1);
  m.emissiveNode = ink.mul(0.1).mul(smoothstep(400, 100, positionView.z.negate())); // light bounced off the concrete around them
  m.addEventListener('dispose', () => tex.dispose());
  return m;
}
