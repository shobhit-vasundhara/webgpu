import * as THREE from 'three/webgpu';
import { attribute, vec2, vec3, float, mix, smoothstep, fract, floor, abs, step, hash, positionWorld, cameraPosition, normalWorldGeometry, texture, max, fwidth, mx_noise_float, time, instanceIndex, instancedBufferAttribute, positionLocal } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from '../../shared/math';
import type { Track } from '../../shared/track';
import type { Heightfield } from './heightfield';
import { instances } from './structures';

/** Downtown blocks: street walls of mixed buildings beside the road, towers behind, shopfronts and neon signs. */
export function buildCity(track: Track, hf: Heightfield): THREE.Group {
  const g = new THREE.Group(), r = rng(2024), shells: THREE.BufferGeometry[] = [], trim: THREE.BufferGeometry[] = [], signs: THREE.BufferGeometry[] = [], beacons: THREE.BufferGeometry[] = [], used: [number, number, number][] = [];
  const clear = (x: number, z: number, rad: number, gap: number) => {
    if (Math.abs(z - VIADUCT.z) < VIADUCT.half + 3 + rad) return false;
    for (let a = 0; a < 8; a++) if (Math.abs(hf.roadDistance(x + Math.cos(a * 0.785) * rad, z + Math.sin(a * 0.785) * rad)) < gap) return false;
    return used.every(([ux, uz, ur]) => Math.hypot(x - ux, z - uz) > (rad + ur) * 0.72);
  };
  const box = (list: THREE.BufferGeometry[], w: number, h: number, d: number, M: THREE.Matrix4, x: number, y: number, z: number, seed: number) => {
    const b = new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z), n = b.getAttribute('normal'), p = b.getAttribute('position'), uv = b.getAttribute('uv');
    for (let i = 0; i < p.count; i++) uv.setXY(i, Math.abs(n.getX(i)) > 0.5 ? p.getZ(i) + d / 2 - z : p.getX(i) + w / 2 - x, p.getY(i));
    b.setAttribute('seed', new THREE.BufferAttribute(new Float32Array(p.count).fill(seed), 1)); list.push(b.applyMatrix4(M));
  };
  const building = (x: number, z: number, yaw: number, w: number, d: number, h: number, street: boolean) => {
    const M = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, -0.25, z), seed = Math.floor(r() * 997), style = seed % 3, tiers = h > 45 ? (r() < 0.6 ? 3 : 2) : 1; used.push([x, z, Math.hypot(w, d) / 2]);
    let y = 0, tw = w, td = d;
    for (let t = 0; t < tiers; t++) {
      const th = tiers === 1 ? h : t === 0 ? h * 0.5 : (h * 0.5) / (tiers - 1); box(shells, tw, th, td, M, 0, y, 0, seed);
      if (style === 0) for (let k = -tw / 2; k <= tw / 2 + 0.1; k += tw / Math.round(tw / 6.4)) for (const s of [-1, 1]) box(trim, 0.45, th - 5, 0.55, M, k, y + 5, (s * td) / 2, seed);
      if (style === 1) for (let k = 5; k < th; k += 10.8) box(trim, tw + 0.7, 0.4, td + 0.7, M, 0, y + k, 0, seed);
      box(trim, tw + 0.5, 1.1, td + 0.5, M, 0, y + th - 0.3, 0, seed); y += th; tw *= 0.74; td *= 0.74;
    }
    for (let k = 0; k < 4; k++) box(trim, 1.5 + r() * 3, 1 + r() * 2.2, 1.5 + r() * 3, M, (r() - 0.5) * tw, y + 0.6, (r() - 0.5) * td, seed);
    if (h > 70) { box(trim, 0.35, 16, 0.35, M, 0, y, 0, seed); box(beacons, 0.6, 0.6, 0.6, M, 0, y + 16, 0, seed); }
    if (street) {
      box(trim, w + 0.4, 0.5, 1.8, M, 0, 4.7, d / 2 + 0.7, seed); // canopy
      const put = (sw: number, sh: number, M2: THREE.Matrix4) => { const q = new THREE.PlaneGeometry(sw, sh), tall = sh > sw, k = Math.floor(r() * 4) + (tall ? 4 : 0), uv = q.getAttribute('uv'); for (let i = 0; i < 4; i++) uv.setXY(i, tall ? 0.5 + (uv.getX(i) + (k % 4)) / 8 : uv.getX(i) / 2, tall ? uv.getY(i) : (uv.getY(i) + k) / 4); signs.push(q.applyMatrix4(M2.premultiply(M))); };
      if (r() < 0.75) for (const s of [1, -1]) put(2, 8, new THREE.Matrix4().makeRotationY((s * Math.PI) / 2).setPosition(w / 2 - 2 + s * 0.12, 11, d / 2 + 1.3));
      if (r() < 0.6 && h > 16) put(10, 5, new THREE.Matrix4().setPosition(-w * 0.12, 9.5 + r() * 3, d / 2 + 0.65));
    }
  };
  for (const side of [1, -1]) for (let s = 8; s < track.length; ) {
    const w = 18 + r() * 16, d = 18 + r() * 8, i = Math.floor(((s + w / 2) / track.step) % track.count), lat = side * (track.wall[i] + 5.5 + d / 2);
    const x = track.px[i] + track.lx[i] * lat, z = track.pz[i] + track.lz[i] * lat; s += w + 1.5;
    if (Math.abs(track.curvature[i]) > 0.004 || !clear(x, z, Math.min(w, d) / 2, track.wall[i] + 4.5)) continue;
    building(x, z, Math.atan2(-track.lx[i] * side, -track.lz[i] * side), w, d, 14 + Math.pow(r(), 1.7) * 62, true);
  }
  for (let x = -780; x < 800; x += 52) for (let z = -800; z < 760; z += 52) { const px = x + r() * 14, pz = z + r() * 14, w = 24 + r() * 14; if (r() < 0.8 && clear(px, pz, w * 0.7, 30)) building(px, pz, 0, w, w * (0.8 + r() * 0.4), 34 + Math.pow(r(), 2.2) * 190, false); }
  const add = (l: THREE.BufferGeometry[], m: THREE.Material) => { if (l.length) { const q = new THREE.Mesh(mergeGeometries(l.map((b) => b.index ? b.toNonIndexed() : b))!, m); q.matrixAutoUpdate = false; g.add(q); } };
  add(shells, facade()); add(trim, new THREE.MeshStandardNodeMaterial({ color: 0x24272e, roughness: 0.6, metalness: 0.35 }));
  const t = signAtlas(), sm = new THREE.MeshBasicNodeMaterial(); sm.addEventListener('dispose', () => t.dispose()); sm.colorNode = texture(t).rgb.mul(2.4); add(signs, sm); add(beacons, new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(12, 0.4, 0.2) }));
  // Kerbside parking between the barrier and the buildings.
  const parked: Record<'sedan' | 'van', THREE.Matrix4[]> = { sedan: [], van: [] };
  for (const side of [1, -1]) for (let s = 20; s < track.length; s += 6.4 + r() * 5) {
    const i = Math.floor(s / track.step) % track.count, lat = side * (track.wall[i] + 2.75), x = track.px[i] + track.lx[i] * lat, z = track.pz[i] + track.lz[i] * lat;
    if (r() < 0.3 || Math.abs(track.curvature[i]) > 0.003 || track.kindAt(i / track.count) === 'tunnel' || Math.abs(hf.roadDistance(x, z)) < track.wall[i] + 1.8) continue;
    parked[r() < 0.8 ? 'sedan' : 'van'].push(new THREE.Matrix4().makeRotationY(Math.atan2(track.tx[i], track.tz[i]) + (side > 0 ? Math.PI : 0)).setPosition(x, -0.25, z));
  }
  for (const k of ['sedan', 'van'] as const) g.add(instances(vehicle(k), fleetMaterial(0.04), parked[k], false));
  g.add(viaduct(track));
  return g;
}

/**
 * Three facade systems (ribbon, punched, curtain wall) with rooms behind the glass. Lighting is decided per room, not per
 * window, and everything fades to its average once a window is smaller than a pixel.
 */
function facade() {
  const m = new THREE.MeshStandardNodeMaterial(), uv: any = attribute('uv', 'vec2'), seed: any = floor((attribute('seed', 'float') as any).add(0.5)), n: any = normalWorldGeometry;
  const kind = hash(seed.add(11)), ribbon = step(0.66, kind), punched = step(kind, 0.33), wall = step(abs(n.y), 0.5), up = step(5, uv.y);
  const cell = vec2(hash(seed).mul(0.9).add(1.5), 3.5), q: any = uv.div(cell), id: any = floor(q), f: any = fract(q), px = max(fwidth(q.x), fwidth(q.y)), lod = smoothstep(0.3, 1.0, px), aa = px.add(0.012);
  const inX = ribbon.mul(-0.02).add(punched.mul(0.17)).add(0.04), low = ribbon.mul(0.12).add(punched.mul(0.14)).add(0.14), high = float(0.93).sub(punched.mul(0.1));
  const edge = (v: any, lo: any, hi: any) => smoothstep(lo.sub(aa), lo.add(aa), v).mul(smoothstep(hi.add(aa), hi.sub(aa), v));
  const win = mix(edge(f.x, inX, float(1).sub(inX)).mul(edge(f.y, low, high)), float(0.6), lod);
  const face = n.x.mul(7).add(n.z.mul(13)).add(4000), room = floor(id.x.div(floor(hash(seed.add(id.y)).mul(3)).add(2))), key = floor(room.add(id.y.mul(57)).add(seed.mul(131)).add(face)), rnd = hash(key), share = hash(seed.add(21)).mul(0.26).add(0.1);
  const office = step(0.86, hash(id.y.add(seed.mul(17)).add(900))), lit = max(step(rnd, share), office.mul(step(rnd, 0.85)));
  // Interior: bright ceiling, furniture silhouettes that shift with the viewing angle, and blinds drawn to random heights.
  const v = positionWorld.sub(cameraPosition).normalize(), dz = v.dot(n).abs().max(0.2), side = v.dot(vec3(n.z, 0, n.x.negate())).div(dz), rise = v.y.div(dz);
  const ix = q.x.add(side.mul(0.7)), iy = f.y.add(rise.mul(0.35)), clutter = smoothstep(-0.05, 0.3, mx_noise_float(vec2(ix.mul(2.3), id.y.mul(9.1).add(seed))).mul(0.45).add(iy.sub(0.36)));
  const blind = step(hash(key.add(id.x).add(55)).mul(1.5), f.y), inside = mix(float(0.25), float(1), clutter).mul(smoothstep(0.0, 1.1, iy).mul(0.9).add(0.25));
  const tint = mix(vec3(1, 0.6, 0.28), vec3(0.6, 0.78, 1), max(office, step(0.78, hash(key.add(77))))), level = hash(key.add(31)).mul(0.6).add(0.2);
  const near = tint.mul(level).mul(mix(inside, float(0.32), blind)).mul(lit).mul(win), far = mix(vec3(1, 0.62, 0.32), vec3(0.62, 0.78, 1), hash(seed.add(8)).mul(0.6)).mul(share.add(0.1)).mul(0.22);
  const glow = mix(near, far, lod).mul(up);
  // Street level: shop windows with stock on shelves, shutters, and a neon fascia on some buildings.
  const su = uv.x.div(4.6), shop = floor(su).add(seed.mul(29)).add(800), sf = fract(su), hue = hash(shop.mul(0.37).floor()), neon = mix(mix(vec3(1, 0.06, 0.42), vec3(0.04, 0.65, 1), step(0.34, hue)), vec3(1, 0.42, 0.06), step(0.7, hue));
  const pane = smoothstep(0.04, 0.06, sf).mul(smoothstep(0.96, 0.94, sf)).mul(smoothstep(0.75, 0.8, uv.y)).mul(smoothstep(3.6, 3.55, uv.y)).mul(step(0.018, abs(fract(sf.mul(2)).sub(0.5)).add(0.0)));
  const stock = mx_noise_float(vec2(uv.x.add(side.mul(1.2)).mul(3.1), floor(uv.y.mul(1.7)).mul(5.3).add(seed))).mul(0.5).add(0.5), shelf = smoothstep(0.1, 0.16, fract(uv.y.mul(1.7)));
  const shops = mix(vec3(1, 0.72, 0.44), neon, hash(shop.add(4)).mul(0.5)).mul(pane).mul(step(0.38, hash(shop.add(9)))).mul(stock.mul(shelf).mul(0.75).add(0.1)).mul(uv.y.mul(0.16).add(0.25))
    .add(neon.mul(smoothstep(0.09, 0.04, abs(uv.y.sub(4.15)))).mul(step(0.62, hash(seed.add(43)))).mul(3.5)).mul(float(1).sub(up));
  const skin = mix(vec3(0.07, 0.075, 0.085), vec3(0.2, 0.15, 0.12), hash(seed.add(5))).mul(mx_noise_float(vec2(uv.x.mul(0.4), uv.y.mul(0.12))).mul(0.25).add(0.9)), glass = win.mul(up).mul(wall);
  // Light spilling up from the street, so that masonry reads as a surface.
  const spill = skin.mul(vec3(1, 0.72, 0.5)).mul(uv.y.div(-11).exp().mul(0.75).add(0.05)).mul(float(1).sub(glass.mul(0.85)));
  m.emissiveNode = glow.add(shops).mul(wall).add(spill);
  m.colorNode = mix(skin, vec3(0.012, 0.016, 0.022), glass); m.roughnessNode = mix(float(0.8), float(0.15), glass); m.metalnessNode = glass.mul(0.4);
  return m;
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
  for (const dir of [1, -1]) (['sedan', 'van', 'bus'] as const).forEach((t, k) => {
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
