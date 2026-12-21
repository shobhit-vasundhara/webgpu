import * as THREE from 'three/webgpu';
import { attribute, vec2, vec3, float, mix, smoothstep, fract, floor, step, hash, positionWorld, texture, max, fwidth, time, instanceIndex, instancedBufferAttribute, positionLocal } from 'three/tsl';
import { grain } from '../render/noise';
import { detail } from '../render/quality';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from '../../shared/math';
import type { Track } from '../../shared/track';
import type { Heightfield } from './heightfield';
import { BRICK, facadeMaterial, GLASS, RIBBON, STONE } from './facade';
import { instances } from './structures';
import { chunks, type ProfilePoint, ranges, sweep } from './sweep';

/** Brick, limestone, concrete and cladding colours, linear. */
const BRICKS = [0x8a4b39, 0x9c5f45, 0x6f3b30, 0xa98868, 0x7d6a5a], STONES = [0xb9ab93, 0xa79f90, 0xc6bca6, 0x8f8a80], CONCRETES = [0x9a9a96, 0x85888a, 0xaca69b, 0x6d7276], METALS = [0x3a4148, 0x2b3036, 0x55606a];
const AWNINGS = [0x7a1f1c, 0x1f4a38, 0x1d3558, 0xc9bfa8, 0x8a5a1c];
const linear = (c: number) => new THREE.Color(c).toArray() as [number, number, number];

/** Downtown blocks: street walls of mixed buildings beside the road, towers behind, shopfronts and signs. Planting spots
 *  for the open corners are left in `userData.trees`. */
export function buildCity(track: Track, hf: Heightfield, night: boolean): THREE.Group {
  const g = new THREE.Group(), r = rng(2024), fronts: THREE.BufferGeometry[] = [], towers: THREE.BufferGeometry[] = [], trim: THREE.BufferGeometry[] = [], signs: THREE.BufferGeometry[] = [], boards: THREE.BufferGeometry[] = [], beacons: THREE.BufferGeometry[] = [], used: [number, number, number][] = [];
  const clear = (x: number, z: number, rad: number, gap: number) => {
    if (Math.abs(z - VIADUCT.z) < VIADUCT.half + 3 + rad) return false;
    for (let a = 0; a < 8; a++) if (Math.abs(hf.roadDistance(x + Math.cos(a * 0.785) * rad, z + Math.sin(a * 0.785) * rad)) < gap) return false;
    return used.every(([ux, uz, ur]) => Math.hypot(x - ux, z - uz) > (rad + ur) * 0.72);
  };
  const pick = <T,>(l: T[]) => l[Math.floor(r() * l.length)];
  const coat = (b: THREE.BufferGeometry, c: [number, number, number]) => { const n = b.getAttribute('position').count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) a.set(c, i * 3); b.setAttribute('skin', new THREE.BufferAttribute(a, 3)); return b; };
  const solid = (b: THREE.BufferGeometry, c: [number, number, number], M: THREE.Matrix4) => { const q = b.index ? b.toNonIndexed() : b; q.deleteAttribute('uv'); trim.push(coat(q, c).applyMatrix4(M)); };
  const block = (w: number, h: number, d: number, M: THREE.Matrix4, x: number, y: number, z: number, c: [number, number, number]) => solid(new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z), c, M);
  // A wall with windows. Bays are stretched to fit each face exactly.
  const shell = (w: number, h: number, d: number, M: THREE.Matrix4, y: number, seed: number, kind: number, bay: number, c: [number, number, number], shells: THREE.BufferGeometry[]) => {
    const b = new THREE.BoxGeometry(w, h, d).translate(0, y + h / 2, 0), n = b.getAttribute('normal'), p = b.getAttribute('position'), uv = b.getAttribute('uv'), look = new Float32Array(p.count * 2), fit = (l: number) => l / Math.max(2, 2 * Math.round(l / bay / 2));
    // Measured along the wall to the right as seen from outside, so that the rooms behind lean the right way.
    for (let i = 0; i < p.count; i++) { const nx = n.getX(i), nz = n.getZ(i), side = Math.abs(nx) > 0.5; uv.setXY(i, side ? -nx * p.getZ(i) + d / 2 : (nz || 1) * p.getX(i) + w / 2, p.getY(i)); look.set([kind, fit(side ? d : w)], i * 2); }
    b.setAttribute('look', new THREE.BufferAttribute(look, 2)); b.setAttribute('seed', new THREE.BufferAttribute(new Float32Array(p.count).fill(seed), 1)); shells.push(coat(b, c).applyMatrix4(M)); return fit(w);
  };
  const building = (x: number, z: number, yaw: number, w: number, d: number, h: number, street: boolean) => {
    const M = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, -0.25, z), seed = Math.floor(r() * 997); used.push([x, z, Math.hypot(w, d) / 2]);
    const roll = r(), kind = h < 34 ? (roll < 0.5 ? BRICK : roll < 0.8 ? STONE : RIBBON) : h < 70 ? (roll < 0.2 ? BRICK : roll < 0.45 ? STONE : roll < 0.7 ? RIBBON : GLASS) : roll < 0.2 ? STONE : roll < 0.45 ? RIBBON : GLASS;
    const skin = linear(pick([BRICKS, STONES, CONCRETES, METALS][kind])), pale = skin.map((v) => v * 0.6 + 0.16) as [number, number, number], dark: [number, number, number] = [0.05, 0.052, 0.058], bay = [2.5, 2.7, 3.1, 1.75][kind] + r() * 0.5;
    const tiers = h > 45 ? (r() < 0.6 ? 3 : 2) : 1; let y = 0, tw = w, td = d, fit = bay;
    for (let t = 0; t < tiers; t++) {
      // Whole floors above the shops, so no row of windows is cut by the parapet.
      const want = tiers === 1 ? h : t === 0 ? h * 0.5 : (h * 0.5) / (tiers - 1), th = (t ? 0 : 5) + Math.max(1, Math.round((want - (t ? 0 : 5)) / 3.5)) * 3.5; fit = shell(tw, th, td, M, y, seed, kind, bay, skin, street ? fronts : towers);
      const base = t ? y : 5, tall = th - (t ? 0 : 5);
      if (!detail.sparse) { // relief on the walls
      if (kind === STONE) for (let k = -tw / 2; k <= tw / 2 + 0.1; k += fit * 2) for (const s of [-1, 1]) block(0.5, tall, 0.3, M, k, base, (s * td) / 2, pale);
      if (kind === GLASS) for (let k = -tw / 2; k <= tw / 2 + 0.1; k += fit * 2) for (const s of [-1, 1]) block(0.09, tall, 0.34, M, k, base, (s * td) / 2, dark);
      if (kind === RIBBON) for (let k = 0; k < tall - 1; k += 7) block(tw + 0.5, 0.3, td + 0.5, M, 0, base + k + 0.6, 0, pale);
      }
      y += th;
      // Parapet, or a stepped cornice on the old blocks.
      if (kind <= STONE) { block(tw + 0.5, 0.35, td + 0.5, M, 0, y - 0.9, 0, pale); block(tw + 1.1, 0.4, td + 1.1, M, 0, y - 0.45, 0, pale); if (!detail.sparse) for (let k = -tw / 2 + 0.6; k < tw / 2; k += 1.3) block(0.28, 0.5, 0.45, M, k, y - 1, td / 2 + 0.3, pale); }
      for (const s of [-1, 1]) { block(tw + 0.3, 1, 0.3, M, 0, y - 0.05, (s * td) / 2, kind === GLASS ? dark : skin); block(0.3, 1, td, M, (s * tw) / 2, y - 0.05, 0, kind === GLASS ? dark : skin); }
      if (t < tiers - 1) { tw *= 0.76; td *= 0.76; }
    }
    // Rooftop plant: stair head, air handlers on legs, ducts, and a timber water tank on the old blocks.
    const grey: [number, number, number] = [0.3, 0.31, 0.32]; block(3.2, 2.8, 4, M, -tw * 0.22, y, -td * 0.2, kind === GLASS ? grey : skin);
    for (let k = 0; k < 4; k++) { const ux = (r() - 0.5) * tw * 0.75, uz = (r() - 0.5) * td * 0.75; block(1.6 + r() * 1.6, 1.1 + r(), 1.4 + r(), M, ux, y + 0.35, uz, grey); }
    if (kind <= STONE && h < 60) { const ux = tw * 0.22, uz = td * 0.12; for (const a of [-1, 1]) for (const b of [-1, 1]) block(0.16, 2.6, 0.16, M, ux + a, y, uz + b, dark); solid(new THREE.CylinderGeometry(1.6, 1.7, 3, 14).translate(ux, y + 4.1, uz), linear(0x6b4d35), M); solid(new THREE.ConeGeometry(1.85, 1.2, 14).translate(ux, y + 6.2, uz), dark, M); }
    if (h > 70) { block(0.35, 16, 0.35, M, 0, y, 0, dark); const b = new THREE.BoxGeometry(0.6, 0.6, 0.6).translate(0, y + 16.2, 0); beacons.push(b.applyMatrix4(M)); }
    if (!street) return;
    const front = d / 2, shopW = fit * 2; // shopfronts are two bays wide, as in the material
    if (tiers > 1) fit = w / Math.max(2, 2 * Math.round(w / bay / 2));
    const bays = Math.round(w / (tiers > 1 ? fit * 2 : shopW)), step = w / bays;
    for (let k = 0; k < bays; k++) {
      const cx = -w / 2 + (k + 0.5) * step, q = new THREE.PlaneGeometry(step - 0.9, 0.82), uv = q.getAttribute('uv'), n = Math.floor(r() * 16), awn = r();
      for (let i = 0; i < 4; i++) uv.setXY(i, ((n % 2) + uv.getX(i)) / 2, (Math.floor(n / 2) + uv.getY(i)) / 8);
      boards.push(q.translate(cx, 4.02, front + 0.1).applyMatrix4(M)); block(step - 0.8, 0.95, 0.09, M, cx, 3.55, front + 0.03, dark);
      if (awn < 0.4) { // canvas awning, sloping out over the pavement with a short valance
        const tone = linear(pick(AWNINGS)), a = new THREE.BoxGeometry(step - 1, 0.05, 1.5).rotateX(0.42).translate(cx, 3.2, front + 0.72); solid(a, tone, M); block(step - 1, 0.28, 0.04, M, cx, 2.63, front + 1.4, tone);
      }
    }
    block(w + 0.5, 0.32, 0.55, M, 0, 4.72, front + 0.1, pale); // string course over the shops
    if (kind === BRICK && tiers === 1 && r() < 0.6) { // fire escape: landings, rails and slanting stairs
      const ex = (r() < 0.5 ? -1 : 1) * fit * Math.max(1, Math.floor(w / fit / 2) - 2), iron: [number, number, number] = [0.03, 0.032, 0.035];
      // Drawn or not, it takes its random numbers, so that every machine gets the same street.
      if (!detail.sparse) for (let fy = 5.2, k = 0; fy < y - 3; fy += 3.5, k++) {
        block(4.4, 0.07, 1.1, M, ex, fy, front + 0.6, iron); block(4.4, 0.05, 0.05, M, ex, fy + 1, front + 1.12, iron); for (let p = -2.2; p <= 2.21; p += 0.55) block(0.035, 1, 0.035, M, ex + p, fy, front + 1.12, iron);
        if (fy + 3.5 < y - 3) solid(new THREE.BoxGeometry(0.5, 0.06, 4.3).rotateX(0.95).rotateY((k % 2 ? 1 : -1) * Math.PI / 2).translate(ex, fy + 1.75, front + 0.55), iron, M);
      }
    }
    const put = (sw: number, sh: number, M2: THREE.Matrix4) => { const q = new THREE.PlaneGeometry(sw, sh), tall = sh > sw, k = Math.floor(r() * 4) + (tall ? 4 : 0), uv = q.getAttribute('uv'); for (let i = 0; i < 4; i++) uv.setXY(i, tall ? 0.5 + (uv.getX(i) + (k % 4)) / 8 : uv.getX(i) / 2, tall ? uv.getY(i) : (uv.getY(i) + k) / 4); signs.push(q.applyMatrix4(M2.premultiply(M))); };
    if (r() < (night ? 0.7 : 0.3)) { block(0.2, 8.2, 2.2, M, w / 2 - 2, 6.9, front + 1.3, dark); for (const s of [1, -1]) put(2, 8, new THREE.Matrix4().makeRotationY((s * Math.PI) / 2).setPosition(w / 2 - 2 + s * 0.12, 11, front + 1.3)); }
    if (r() < (night ? 0.45 : 0.18) && h > 16) { const sy = 9.5 + r() * 3; block(10.3, 5.3, 0.3, M, -w * 0.12, sy - 2.65, front + 0.4, dark); put(10, 5, new THREE.Matrix4().setPosition(-w * 0.12, sy, front + 0.58)); }
  };
  for (const side of [1, -1]) for (let s = 8; s < track.length; ) {
    const w = 18 + r() * 16, d = 18 + r() * 8, i = Math.floor(((s + w / 2) / track.step) % track.count), lat = side * (track.wall[i] + 5.5 + d / 2);
    const x = track.px[i] + track.lx[i] * lat, z = track.pz[i] + track.lz[i] * lat; s += w + 0.4;
    if (Math.abs(track.curvature[i]) > 0.004 || !clear(x, z, Math.min(w, d) / 2, track.wall[i] + 4.5)) continue;
    building(x, z, Math.atan2(-track.lx[i] * side, -track.lz[i] * side), w, d, 14 + Math.pow(r(), 1.7) * 62, true);
  }
  if (!detail.sparse) for (let x = -780; x < 800; x += 52) for (let z = -800; z < 760; z += 52) { const px = x + r() * 14, pz = z + r() * 14, w = 24 + r() * 14; if (r() < 0.8 && clear(px, pz, w * 0.7, 30)) building(px, pz, 0, w, w * (0.8 + r() * 0.4), 34 + Math.pow(r(), 2.2) * 190, false); }
  const add = (l: THREE.BufferGeometry[], m: THREE.Material, mirrored = true, size = 560, reach = 0) => {
    // One mesh per part of the town, so what lies behind the camera is not drawn.
    const parts = new Map<string, THREE.BufferGeometry[]>(); for (const b of l) { const q = b.index ? b.toNonIndexed() : b; q.computeBoundingSphere(); const c = q.boundingSphere!.center, k = `${Math.floor(c.x / size)},${Math.floor(c.z / size)}`, a = parts.get(k); if (a) a.push(q); else parts.set(k, [q]); }
    for (const a of parts.values()) { const q = new THREE.Mesh(mergeGeometries(a)!, m); q.matrixAutoUpdate = false; q.userData.unmirrored = !mirrored; if (reach) q.userData.reach = reach; g.add(q); }
  };
  // Open corners: planters with trees (grown by index.ts), bus shelters and signals on the pavement.
  const trees: { x: number; y: number; z: number; scale: number; seed: number }[] = [], glassTone: [number, number, number] = [0.16, 0.2, 0.22], green: [number, number, number] = [0.02, 0.04, 0.03];
  for (const side of [1, -1]) for (let s = 6, k = 0; s < track.length; s += 11, k++) {
    const i = Math.floor(s / track.step) % track.count, bend = Math.abs(track.curvature[i]) > 0.004; if (track.kindAt(i / track.count) === 'tunnel' || (side > 0 ? track.gapL : track.gapR)[i]) continue;
    const spot = (off: number) => { const lat = side * (track.wall[i] + off); return [track.px[i] + track.lx[i] * lat, track.pz[i] + track.lz[i] * lat] as const; };
    for (const off of bend ? [5, 13] : []) {
      const [x, z] = spot(off + r() * 1.5); if (!clear(x, z, 2.2, track.wall[i] + 2.6) || used.some(([ux, uz, ur]) => Math.hypot(x - ux, z - uz) < ur + 2)) continue;
      const M = new THREE.Matrix4().makeRotationY(r() * 0.2).setPosition(x, -0.2, z); block(2.2, 0.6, 2.2, M, 0, 0, 0, linear(0x8d8a84)); block(1.9, 0.04, 1.9, M, 0, 0.6, 0, linear(0x3a2c1f));
      trees.push({ x, y: 0.3, z, scale: 0.34 + r() * 0.14, seed: r() });
    }
    if (!bend && k % 17 === 5) { // bus shelter, open to the road
      const [x, z] = spot(1.7), M = new THREE.Matrix4().makeRotationY(Math.atan2(-track.lx[i] * side, -track.lz[i] * side)).setPosition(x, -0.2, z);
      block(4.6, 0.12, 1.7, M, 0, 2.5, 0, green); for (const a of [-2.2, 0, 2.2]) block(0.07, 2.5, 0.07, M, a, 0, -0.7, green); block(4.4, 1.9, 0.04, M, 0, 0.35, -0.72, glassTone); block(0.05, 1.9, 1.3, M, 2.2, 0.35, -0.05, [0.5, 0.48, 0.42]); block(3, 0.08, 0.4, M, -0.4, 0.5, -0.45, linear(0x7a5a38));
    }
  }
  g.userData.trees = trees;
  const painted = new THREE.MeshStandardNodeMaterial({ roughness: 0.78 }); { const c: any = attribute('skin', 'vec3'), dirt = grain(positionWorld.mul(vec3(0.7, 0.3, 0.7))).mul(0.18).add(0.95); painted.colorNode = c.mul(dirt); if (night) painted.emissiveNode = c.mul(vec3(1, 0.78, 0.56)).mul(positionWorld.y.max(0).div(-13).exp().mul(0.5).add(0.05)); }
  // The simple tiers draw both kinds of block alike, so there they share their draws.
  if (detail.lite) add([...fronts, ...towers], facadeMaterial(night, true)); else { add(fronts, facadeMaterial(night)); add(towers, facadeMaterial(night, true), true, 1120); }
  add(trim, painted, false, 560, 480);
  const t = signAtlas(), sm = new THREE.MeshBasicNodeMaterial(); sm.addEventListener('dispose', () => t.dispose()); sm.colorNode = texture(t).rgb.mul(night ? 2.4 : 1.1); add(signs, sm, true, 1120); add(beacons, new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(12, 0.4, 0.2) }), false, 4000);
  const names = shopAtlas(), bm = new THREE.MeshStandardNodeMaterial({ roughness: 0.5 }); bm.addEventListener('dispose', () => names.dispose()); bm.colorNode = texture(names).rgb; bm.emissiveNode = texture(names).rgb.mul(night ? 0.85 : 0.06); add(boards, bm, false, 560, 260);
  const paving = pavement(track, night); for (const p of paving.children) { p.userData.unmirrored = true; p.userData.reach = 300; } g.add(paving);
  // Kerbside parking between the barrier and the buildings.
  const parked: Record<'sedan' | 'van', THREE.Matrix4[]> = { sedan: [], van: [] };
  if (!detail.sparse) for (const side of [1, -1]) for (let s = 20; s < track.length; s += 6.4 + r() * 5) {
    const i = Math.floor(s / track.step) % track.count, lat = side * (track.wall[i] + 2.75), x = track.px[i] + track.lx[i] * lat, z = track.pz[i] + track.lz[i] * lat;
    if (r() < 0.3 || Math.abs(track.curvature[i]) > 0.003 || track.kindAt(i / track.count) === 'tunnel' || Math.abs(hf.roadDistance(x, z)) < track.wall[i] + 1.8) continue;
    parked[r() < 0.8 ? 'sedan' : 'van'].push(new THREE.Matrix4().makeRotationY(Math.atan2(track.tx[i], track.tz[i]) + (side > 0 ? Math.PI : 0)).setPosition(x, -0.25, z));
  }
  if (!detail.sparse) for (const k of ['sedan', 'van'] as const) g.add(instances(vehicle(k), fleetMaterial(0.04), parked[k], false));
  g.add(viaduct(track));
  return g;
}

/** Paved footway from the barrier to the buildings, and the open squares at the corners. */
function pavement(track: Track, night: boolean) {
  const g = new THREE.Group(), m = new THREE.MeshStandardNodeMaterial({ roughness: 0.88 }), r: any = attribute('road', 'vec2'), px = max(fwidth(r.x), fwidth(r.y));
  const slab = vec2(r.x.div(1.2).add(floor(r.y.div(0.9)).mul(0.5)), r.y.div(0.9)), f = fract(slab), line = max(step(0.965, f.x), step(0.955, f.y)).mul(smoothstep(0.5, 0.08, px)), tone = hash(floor(slab.x).add(floor(slab.y).mul(57)).add(500)).mul(0.16).mul(smoothstep(0.9, 0.2, px)).add(0.86);
  const stain = grain(positionWorld.xz.mul(0.35)).mul(0.14).add(0.95), c = vec3(0.3, 0.29, 0.275).mul(tone).mul(stain).mul(float(1).sub(line.mul(0.45)));
  m.colorNode = c; if (night) m.emissiveNode = c.mul(vec3(1, 0.84, 0.66)).mul(r.y.abs().sub(track.wall[0]).div(-9).exp().mul(0.75).add(0.14));
  const open = (i: number, side: number) => track.kindAt(i / track.count) !== 'tunnel' && !(side > 0 ? track.gapL : track.gapR)[i];
  for (const side of [1, -1]) for (const range of ranges(track, (i) => open(i, side))) for (const [a, b] of chunks(range)) {
    const mesh = new THREE.Mesh(sweep(track, a, b, (i) => { const w = track.wall[i], p: ProfilePoint[] = [[side * (w + 0.4), -0.14, 0], [side * (w + 17), -0.16, 17]]; return side > 0 ? p.reverse() : p; }), m); mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; g.add(mesh);
  }
  return g;
}

/** Background vehicles: an extruded side profile with glasshouse, wheels and lamps, coloured per vertex. */
function vehicle(type: 'sedan' | 'van' | 'bus') {
  const parts: THREE.BufferGeometry[] = [], dark = [0.012, 0.014, 0.018], put = (g: THREE.BufferGeometry, c: number[], glow = 0, body = 0) => {
    const q = g.index ? g.toNonIndexed() : g, n = q.getAttribute('position').count, a = new Float32Array(n * 4), b = new Float32Array(n).fill(body);
    for (let i = 0; i < n; i++) a.set([...c, glow], i * 4);
    q.setAttribute('tone', new THREE.BufferAttribute(a, 4)); q.setAttribute('body', new THREE.BufferAttribute(b, 1)); q.deleteAttribute('uv'); parts.push(q);
  };
  const slab = (pts: [number, number][], w: number, bevel: number) => new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y))), { depth: w - bevel * 2, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 4 }).translate(0, 0, -w / 2 + bevel).rotateY(-Math.PI / 2);
  const [L, W] = type === 'bus' ? [5.4, 2.5] : type === 'van' ? [2.5, 1.95] : [2.25, 1.82], roof = type === 'bus' ? 3 : type === 'van' ? 2.1 : 1.42;
  if (type === 'sedan') { put(slab([[-L, 0.35], [L, 0.35], [L, 0.62], [1.05, 0.92], [-1.55, 0.98], [-L, 0.9]], W, 0.09), [1, 1, 1], 0, 1); put(slab([[-1.65, 0.95], [1.15, 0.9], [0.35, 1.36], [-0.95, 1.38]], W - 0.3, 0.07), dark); put(slab([[-0.9, 1.4], [0.3, 1.38], [0.1, 1.43], [-0.75, 1.45]], W - 0.36, 0.04), [1, 1, 1], 0, 1); }
  else { put(slab([[-L, 0.4], [L, 0.4], [L, type === 'bus' ? 2.6 : 1.05], [L - (type === 'bus' ? 0.15 : 0.95), roof], [-L, roof]], W, 0.1), [1, 1, 1], 0, 1); put(new THREE.BoxGeometry(W + 0.03, type === 'bus' ? 1 : 0.5, type === 'bus' ? L * 1.85 : 1.1).translate(0, type === 'bus' ? 1.95 : 1.5, type === 'bus' ? 0 : 0.75), type === 'bus' ? [0.9, 0.8, 0.6] : dark, type === 'bus' ? 0.55 : 0); }
  for (const z of [-L * 0.62, L * 0.62]) for (const s of [-1, 1]) put(new THREE.CylinderGeometry(0.34, 0.34, 0.24, 14).rotateZ(Math.PI / 2).translate(s * (W / 2 - 0.1), 0.34, z), dark);
  for (const s of [-1, 1]) { put(new THREE.BoxGeometry(0.36, 0.13, 0.06).translate(s * (W / 2 - 0.3), 0.66, L + 0.08), [1, 0.93, 0.8], 9); put(new THREE.BoxGeometry(0.36, 0.13, 0.06).translate(s * (W / 2 - 0.3), 0.8, -L - 0.08), [1, 0.03, 0.015], 4); }
  return mergeGeometries(parts)!;
}
const FLEET = [0x8d9196, 0x1d2024, 0x5a1414, 0x1b2f4a, 0xb9b4a8, 0x3c4238, 0xc27a1a].map((c) => new THREE.Color(c));
function fleetMaterial(lights: number, lane?: { length: number }) {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.32, metalness: 0.4 }), tone: any = attribute('tone', 'vec4'), body: any = attribute('body', 'float'), tint: any = instancedBufferAttribute(TINTS, 'vec3');
  const c = mix(tone.rgb, tint, body); m.colorNode = c; m.emissiveNode = tone.rgb.mul(tone.a).mul(lights).add(c.mul(vec3(1, 0.75, 0.5)).mul(0.12));
  // Instances already point along +Z; traffic slides forward and wraps at the ends of the viaduct.
  if (lane) { const go = hash(instanceIndex).mul(4).add(19).mul(time).add(hash(instanceIndex.add(50)).mul(lane.length)); m.positionNode = positionLocal.add(vec3(0, 0, go.mod(lane.length).sub(lane.length / 2))); }
  return m;
}
const TINTS = new THREE.InstancedBufferAttribute(new Float32Array(Array.from({ length: 512 }, (_, i) => FLEET[(i * 5 + (i >> 2)) % FLEET.length].toArray()).flat()), 3);

/** Elevated expressway crossing the circuit, with two-way traffic. */
export const VIADUCT = { z: 20, y: 11, half: 8 };
function viaduct(track: Track) {
  const g = new THREE.Group(), { z, y, half } = VIADUCT, L = 1500, parts: THREE.BufferGeometry[] = [];
  const deck = new THREE.Shape([[-half, 0], [-half, 1], [-half + 0.3, 1], [-half + 0.4, 0.15], [half - 0.4, 0.15], [half - 0.3, 1], [half, 1], [half, 0], [4, -1.7], [-4, -1.7]].map(([a, b]) => new THREE.Vector2(a, b)));
  parts.push(new THREE.ExtrudeGeometry(deck, { depth: L, bevelEnabled: false }).translate(0, 0, -L / 2).rotateY(Math.PI / 2));
  for (let x = -L / 2 + 10; x < L / 2; x += 32) {
    let clearance = Infinity; for (let i = 0; i < track.count; i++) clearance = Math.min(clearance, Math.hypot(track.px[i] - x, track.pz[i] - z) - track.wall[i]);
    if (clearance > 3) parts.push(new THREE.BoxGeometry(2.2, y - 1.5, 3).translate(x, -y / 2 - 0.95, 0).toNonIndexed(), new THREE.BoxGeometry(2.6, 1.2, 10).translate(x, -2.2, 0).toNonIndexed());
  }
  const road = new THREE.Mesh(mergeGeometries(parts.map((p) => { p.clearGroups(); return p; }))!, new THREE.MeshStandardNodeMaterial({ color: 0x5c5d63, roughness: 0.85, emissive: 0x2a1a10, emissiveIntensity: 0.35 })); road.castShadow = true;
  const strip = new THREE.Mesh(mergeGeometries([-1, 1].map((s) => new THREE.BoxGeometry(L, 0.1, 0.08).translate(0, -0.1, s * (half + 0.05))))!, new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(0.1, 1.6, 2.6) }));
  g.add(road, strip); g.position.set(0, y, z);
  if (!detail.sparse) for (const dir of [1, -1]) (['sedan', 'van', 'bus'] as const).forEach((t, k) => {
    const count = [16, 6, 3][k], rows = Array.from({ length: count }, () => new THREE.Matrix4()), im = instances(vehicle(t), fleetMaterial(1, { length: L }), rows, false);
    im.rotation.y = (dir * Math.PI) / 2; im.position.set(0, 0.15, dir * (k === 0 ? 2.4 : 5.4)); im.frustumCulled = false; g.add(im);
  });
  return g;
}

/** Invented brands only. Left half: four billboards. Right half: four vertical blades. */
function signAtlas() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 1024; const x = c.getContext('2d')!, font = (s: number) => `800 ${s}px "Saira Variable", sans-serif`;
  const wide: [string, string, string][] = [['KAIRO', '#12003a', '#ff3ea5'], ['VOLT+', '#001c2c', '#23d5ff'], ['Orbit Cola', '#3a0500', '#ffb02e'], ['NOVA 9', '#041d12', '#4dffa6']];
  wide.forEach(([t, bg, fg], i) => { x.fillStyle = bg; x.fillRect(0, i * 256, 512, 256); x.strokeStyle = fg; x.lineWidth = 9; x.strokeRect(16, i * 256 + 16, 480, 224); x.fillStyle = fg; x.font = font(t.length > 7 ? 84 : 128); x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(t, 256, i * 256 + 134); });
  (['HOTEL', 'RAMEN', 'ARCADE', 'CLUB'] as const).forEach((t, i) => { const fg = ['#ff3ea5', '#ffb02e', '#23d5ff', '#b06bff'][i], x0 = 512 + i * 128; x.fillStyle = '#07070d'; x.fillRect(x0, 0, 128, 1024); x.strokeStyle = fg; x.lineWidth = 8; x.strokeRect(x0 + 10, 10, 108, 1004); x.fillStyle = fg; x.font = font(116); x.textAlign = 'center'; x.textBaseline = 'middle'; [...t].forEach((ch, k) => x.fillText(ch, x0 + 64, (1024 / t.length) * (k + 0.5))); });
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; return tex;
}

/** Painted name boards over the shops: invented businesses, two across and eight down. */
function shopAtlas() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 1024; const x = c.getContext('2d')!;
  const list: [string, string, string][] = [['CORNER MARKET', '#16402f', '#f3ead2'], ['Brew Lab', '#2a1c14', '#e9c99a'], ['LUNA PIZZA', '#7c1a17', '#fff4dd'], ['BOOK & BEAN', '#1c2f47', '#f0e6cf'], ['FLORA', '#e9e2d3', '#2d5a3c'], ['NORTHSIDE DELI', '#f0e8d6', '#7c1a17'], ['VELO WORKS', '#20242a', '#f2b632'], ['OPTIK', '#f4f4f0', '#15181c'], ['SILK ROAD', '#4c1a36', '#f0c9a0'], ['BARBER CO.', '#111315', '#e8e2d4'], ['PHO 88', '#b3261e', '#ffe9b0'], ['RECORDS', '#23211f', '#ff8a3c'], ['LAUNDRY', '#cfe3ea', '#1d4c66'], ['GYM 24', '#14171b', '#8fe04a'], ['PHARMACY', '#f3f6f4', '#17804a'], ['Atelier', '#d8cdb9', '#2b2723']];
  list.forEach(([t, bg, fg], i) => {
    const X = (i % 2) * 512, Y = (7 - Math.floor(i / 2)) * 128; x.fillStyle = bg; x.fillRect(X, Y, 512, 128); x.strokeStyle = fg; x.globalAlpha = 0.35; x.lineWidth = 3; x.strokeRect(X + 9, Y + 9, 494, 110); x.globalAlpha = 1;
    x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = `${i % 3 === 1 ? 600 : 700} 72px ${i % 3 === 1 ? 'Georgia, serif' : '"Saira Variable", "Arial Narrow", sans-serif'}`; x.fillText(t, X + 256, Y + 68, 440);
  });
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; return tex;
}
