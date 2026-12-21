import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, float, floor, fract, fwidth, hash, max, mix, normalWorldGeometry, positionWorld, sin, smoothstep, step, vec2, vec3 } from 'three/tsl';
import { rng } from '../../shared/math';
import type { Track } from '../../shared/track';
import { grain } from '../render/noise';
import { detail } from '../render/quality';
import { adSpots } from './ads';
import type { Heightfield } from './heightfield';
import { chunks, type ProfilePoint, ranges, sweep } from './sweep';

/** Buildings of the open-road maps: villas on the coast, chalets, barns and a church in the mountains, and the working
 *  docks of the harbour. Every model is built from a few hundred triangles that all share one material, so a whole
 *  village is a handful of draws; windows, shutters, planks, tiles and corrugation are drawn by that material. */
type RGB = [number, number, number];
type Vec = [number, number, number];
/** What a surface is made of; read by the material. */
const PLAIN = 0, RENDER = 1, TILES = 2, PLANKS = 3, SHEET = 4, RUBBLE = 5;
const lin = (c: number) => new THREE.Color(c).toArray() as RGB;

class Kit {
  private pos: number[] = []; private nor: number[] = []; private uv: number[] = []; private tone: number[] = []; private wall: number[] = [];
  private M = new THREE.Matrix4(); private N = new THREE.Matrix3(); private p = new THREE.Vector3(); seed = 0;
  get empty() { return !this.pos.length; }
  at(x: number, y: number, z: number, yaw: number, seed: number) { this.M.makeRotationY(yaw).setPosition(x, y, z); this.N.setFromMatrix4(this.M); this.seed = seed; return this; }
  /** Corners anticlockwise from outside, starting lower left. `windows` is the height up to which it has them; 0 for none. */
  quad(a: Vec, b: Vec, c: Vec, d: Vec, tone: RGB, part: number, windows = 0, v0 = 0) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), D = new THREE.Vector3(...d), C = new THREE.Vector3(...c), u = B.clone().sub(A), w = C.clone().sub(B);
    const n = u.clone().cross(w); if (n.lengthSq() < 1e-9) n.copy(u).cross(D.clone().sub(A)); n.normalize().applyMatrix3(this.N);
    const L = u.length(), H = D.distanceTo(A), top = C.distanceTo(D), cell = windows ? L / Math.max(1, Math.round(L / 2.9)) : 2.9;
    for (const [q, x, y] of [[A, 0, 0], [B, L, 0], [C, (L + top) / 2, H], [A, 0, 0], [C, (L + top) / 2, H], [D, (L - top) / 2, H]] as [THREE.Vector3, number, number][]) {
      this.p.copy(q).applyMatrix4(this.M); this.pos.push(this.p.x, this.p.y, this.p.z); this.nor.push(n.x, n.y, n.z); this.uv.push(x, y + v0); this.tone.push(...tone, part); this.wall.push(cell, windows, this.seed, Math.round(L / cell));
    }
  }
  box(w: number, h: number, d: number, x: number, y: number, z: number, tone: RGB, part = PLAIN, windows = 0, v0 = 0) {
    const a = x - w / 2, b = x + w / 2, c = z - d / 2, e = z + d / 2, t = y + h;
    this.quad([a, y, e], [b, y, e], [b, t, e], [a, t, e], tone, part, windows, v0); this.quad([b, y, c], [a, y, c], [a, t, c], [b, t, c], tone, part, windows, v0);
    this.quad([b, y, e], [b, y, c], [b, t, c], [b, t, e], tone, part, windows, v0); this.quad([a, y, c], [a, y, e], [a, t, e], [a, t, c], tone, part, windows, v0);
    this.quad([a, t, e], [b, t, e], [b, t, c], [a, t, c], tone, part === RENDER ? PLAIN : part);
  }
  /** Walls with their feet sunk into sloping ground. */
  house(w: number, h: number, d: number, x: number, z: number, tone: RGB, part: number, foot: RGB = lin(0x8b8174)) { this.box(w, h, d, x, 0, z, tone, part, part === PLAIN ? 0 : h); this.box(w + 0.16, 6.5, d + 0.16, x, -6.1, z, foot, RUBBLE); }
  /** A pitched roof with real thickness; the ridge runs along x, or along z when `turned`. Gable walls are filled in. */
  gable(w: number, d: number, x: number, y: number, z: number, rise: number, over: number, roof: RGB, part: number, gable: RGB, gpart: number, turned = false) {
    const along = turned ? d : w, across = turned ? w : d, k = rise / (across / 2), L = along / 2 + over, W = across / 2 + over, e = y - over * k, t = 0.22;
    const P = (u: number, v: number, q: number): Vec => (turned ? [x + q, v, z - u] : [x + u, v, z + q]); // a quarter turn, so faces keep their winding
    const T = (u: number, v: number, q: number): Vec => P(u, v, turned ? -q : q), r = y + rise;
    for (const s of [1, -1]) {
      const a = T(-L * s, e, W * s), b = T(L * s, e, W * s), c = T(L * s, r, 0), f = T(-L * s, r, 0), up = (v: Vec): Vec => [v[0], v[1] + t, v[2]];
      const face = (p: Vec, q: Vec, m: Vec, o: Vec, tone: RGB, kind: number) => (turned ? this.quad(q, p, o, m, tone, kind) : this.quad(p, q, m, o, tone, kind));
      face(up(a), up(b), up(c), up(f), roof, part); face(b, a, f, c, [roof[0] * 0.4, roof[1] * 0.4, roof[2] * 0.4], PLAIN); face(a, b, up(b), up(a), [0.3, 0.27, 0.22], PLAIN);
      const end = T(L * s, 0, 0)[turned ? 2 : 0], g1 = T(along / 2 * s, y, (across / 2) * s), g2 = T(along / 2 * s, y, (-across / 2) * s), g3 = T(along / 2 * s, r, 0); void end;
      if (turned) this.quad(g2, g1, g3, g3, gable, gpart); else this.quad(g1, g2, g3, g3, gable, gpart);
      for (const q of [1, -1]) { const lo = T(L * s, e, W * q), hi = T(L * s, r, 0); const flipd = (s * q > 0) !== turned; if (flipd) this.quad(lo, hi, up(hi), up(lo), [0.3, 0.27, 0.22], PLAIN); else this.quad(hi, lo, up(lo), up(hi), [0.3, 0.27, 0.22], PLAIN); }
    }
  }
  hip(w: number, d: number, x: number, y: number, z: number, rise: number, over: number, roof: RGB) {
    const a = w / 2 + over, b = d / 2 + over, r = Math.max(0, a - b), t = y + rise, A: Vec = [x - a, y, z + b], B: Vec = [x + a, y, z + b], C: Vec = [x + a, y, z - b], D: Vec = [x - a, y, z - b], R: Vec = [x + r, t, z], L: Vec = [x - r, t, z];
    this.box(a * 2, 0.16, b * 2, x, y - 0.14, z, [0.5, 0.46, 0.4]); y += 0.02; this.quad(A, B, R, L, roof, TILES); this.quad(C, D, L, R, roof, TILES); this.quad(B, C, R, R, roof, TILES); this.quad(D, A, L, L, roof, TILES);
  }
  /** An upright cylinder or cone. */
  round(r0: number, r1: number, h: number, x: number, y: number, z: number, tone: RGB, part = PLAIN, sides = 14) {
    for (let k = 0; k < sides; k++) { const a = (k / sides) * Math.PI * 2, b = ((k + 1) / sides) * Math.PI * 2, p = (t: number, r: number, v: number): Vec => [x + Math.sin(t) * r, v, z + Math.cos(t) * r]; this.quad(p(a, r0, y), p(b, r0, y), p(b, r1, y + h), p(a, r1, y + h), tone, part); if (r1 > 0.05) this.quad(p(a, r1, y + h), p(b, r1, y + h), [x, y + h, z], [x, y + h, z], tone, PLAIN); }
  }
  /** A straight member between two points. */
  beam(a: Vec, b: Vec, t: number, tone: RGB) {
    const A = new THREE.Vector3(...a), D = new THREE.Vector3(...b).sub(A), u = new THREE.Vector3(0, 1, 0).cross(D); if (u.lengthSq() < 1e-4) u.set(1, 0, 0); u.normalize().multiplyScalar(t / 2); const v = D.clone().cross(u).normalize().multiplyScalar(t / 2), c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => A.clone().addScaledVector(u, i).addScaledVector(v, j));
    for (let k = 0; k < 4; k++) { const p = c[k], q = c[(k + 1) % 4]; this.quad(q.toArray() as Vec, p.toArray() as Vec, p.clone().add(D).toArray() as Vec, q.clone().add(D).toArray() as Vec, tone, PLAIN); }
  }
  geometry() {
    const g = new THREE.BufferGeometry(), f = (n: string, a: number[], s: number) => g.setAttribute(n, new THREE.Float32BufferAttribute(a, s));
    f('position', this.pos, 3); f('normal', this.nor, 3); f('uv', this.uv, 2); f('tone', this.tone, 4); f('wall', this.wall, 4); return g;
  }
}

function villageMaterial(dusk: boolean) {
  const m = new THREE.MeshStandardNodeMaterial(), uv: any = attribute('uv', 'vec2'), tone: any = attribute('tone', 'vec4'), wall: any = attribute('wall', 'vec4'), n: any = normalWorldGeometry, part = floor(tone.w.add(0.5)), seed = floor(wall.z.add(0.5));
  const is = (k: number): any => step(part.sub(k).abs(), 0.5), px = max(fwidth(uv.x), fwidth(uv.y)), fine = (s: number): any => smoothstep(s * 0.5, s * 0.12, px);
  const weather = grain(vec2(uv.x.mul(0.5).add(seed), uv.y.mul(0.22))).mul(0.16).add(grain(uv.mul(1.9).add(seed)).mul(0.08)).add(0.96);
  let c: any = tone.rgb.mul(weather);
  // Barrel tiles in rows, boards, corrugated sheet and rough stone; each fades out once finer than a pixel.
  const row = uv.y.div(0.34), tile = floor(row).mul(31).add(floor(uv.x.div(0.24))), barrel = sin(uv.x.mul(Math.PI * 2 / 0.24)).mul(0.24).add(0.86).mul(smoothstep(0, 0.25, fract(row)).mul(0.35).add(0.65)).mul(hash(tile.add(700)).mul(0.35).add(0.85));
  const board = uv.y.div(0.19), planks = smoothstep(0, 0.14, fract(board)).mul(0.45).add(0.55).mul(hash(floor(board).add(seed).add(90)).mul(0.22).add(0.89)), sheet = sin(uv.x.mul(Math.PI * 2 / 0.28)).mul(0.17).add(0.93);
  const stones = uv.y.div(0.42), sid = floor(uv.x.div(0.7).add(floor(stones).mul(0.5).add(hash(floor(stones).add(300)).mul(0.4)))), rubble = hash(sid.add(floor(stones).mul(57)).add(900)).mul(0.4).add(0.75).mul(smoothstep(0, 0.1, fract(stones)).mul(0.35).add(0.65));
  c = c.mul(mix(float(1), barrel, is(TILES).mul(fine(0.3)))).mul(mix(float(1), planks, is(PLANKS).mul(fine(0.19)))).mul(mix(float(1), sheet, is(SHEET).mul(fine(0.28)))).mul(mix(float(1), rubble, is(RUBBLE).mul(fine(0.5))));
  // Windows, where a wall has them: one per bay and floor, with shutters on some houses and a door in the middle.
  const has = step(0.5, wall.y).mul(step(n.y.abs(), 0.5)), id: any = vec2(floor(uv.x.div(wall.x)), floor(uv.y.div(2.8))), x = fract(uv.x.div(wall.x)).sub(0.5).mul(wall.x), y = uv.y.sub(id.y.mul(2.8)), aa = px.mul(0.7).add(0.004), lod = smoothstep(0.25, 0.9, px);
  const inside = (v: any, half: any): any => smoothstep(float(half).add(aa), float(half).sub(aa), v.abs()), fits = step(id.y.mul(2.8).add(2.6), wall.y).mul(step(0, uv.y));
  const front = step(0.35, hash(seed.add(3))), doorway = step(id.y, 0.5).mul(step(id.x.sub(floor(wall.w.mul(0.5))).abs(), 0.5)).mul(front), gone = step(hash(id.x.add(id.y.mul(17)).add(seed.mul(7)).add(200)), 0.14).mul(float(1).sub(doorway));
  const half = mix(float(0.52), float(0.5), doorway), mid = mix(float(1.6), float(1.08), doorway), tall = mix(float(0.72), float(1.06), doorway), shown = has.mul(fits).mul(float(1).sub(gone));
  const v = positionWorld.sub(cameraPosition).normalize(), dz = v.dot(n).abs().max(0.2), set = vec2(v.dot(vec3(n.z, 0, n.x.negate())).div(dz), v.y.div(dz)).mul(0.16), hole = inside(x, half).mul(inside(y.sub(mid), tall)).mul(shown);
  const gx = x.add(set.x), gy = y.add(set.y).sub(mid), pane = inside(gx, half).mul(inside(gy, tall)).mul(hole), bars = max(max(inside(gx, 0.03), inside(gy.sub(0.2), 0.025)), float(1).sub(inside(gx, half.sub(0.07)).mul(inside(gy, tall.sub(0.07))))).mul(float(1).sub(doorway)).mul(pane);
  const trimmed = inside(x, half.add(0.11)).mul(inside(y.sub(mid), tall.add(0.11))).mul(shown).sub(hole).clamp(0, 1), shutters = step(0.45, hash(seed.add(13))), leaf = inside(x.abs().sub(half.add(0.34)), 0.27).mul(inside(y.sub(mid), tall)).mul(shown).mul(shutters).mul(float(1).sub(doorway));
  const dye = mix(mix(vec3(0.05, 0.13, 0.11), vec3(0.06, 0.12, 0.2), step(0.4, hash(seed.add(19)))), vec3(0.2, 0.08, 0.04), step(0.72, hash(seed.add(19)))), slat = mix(float(0.8), fract(y.mul(11)).mul(0.5).add(0.6), fine(0.09));
  c = mix(c, vec3(0.62, 0.58, 0.5).mul(weather), trimmed.mul(0.8)); c = mix(c, dye.mul(slat), leaf); c = mix(c, c.mul(0.35), hole); c = mix(c, mix(vec3(0.6, 0.58, 0.54), dye, doorway), max(bars, pane.mul(doorway)));
  const glass = pane.mul(float(1).sub(bars)).mul(float(1).sub(doorway)), far = has.mul(fits).mul(lod).mul(0.2), gl = mix(glass, float(0), lod);
  c = mix(c, tone.rgb.mul(0.4), far); m.colorNode = mix(c, vec3(0.16, 0.2, 0.23), gl);
  m.roughnessNode = mix(mix(float(0.88), float(0.5), is(SHEET)), float(0.08), gl); m.metalnessNode = gl.mul(0.55).add(is(SHEET).mul(0.12));
  if (!detail.lite || dusk) { // people are home at sunset
    const on = step(hash(id.x.add(id.y.mul(23)).add(seed.mul(11)).add(n.x.mul(3).add(n.z.mul(5)).add(9).floor())), dusk ? 0.34 : 0.05), curtain = smoothstep(0.1, 0.42, gx.abs()).mul(0.5).add(0.5);
    m.emissiveNode = vec3(1, 0.62, 0.28).mul(glass).mul(on).mul(curtain).mul(dusk ? 1.5 : 0.3);
  }
  return m;
}

const PLASTER = [0xe9dfca, 0xe3c79d, 0xd9a679, 0xf0ece2, 0xcf8d66, 0xe6d2b0], CLAY = [0xa8553a, 0xb5653f, 0x984a34], LARCH = [0x6b452b, 0x7c5232, 0x54382a], SLATE = [0x4b4a4a, 0x5a4a40, 0x3f4347], BOXES = [0xa3342a, 0x1f4e79, 0x2f6b4f, 0xc8762b, 0x8a8f94, 0x5b2f2a, 0xd0c8b8, 0x24506b];
const WHITE: RGB = [0.72, 0.71, 0.67], IRON: RGB = [0.06, 0.065, 0.07];
type Random = () => number; const pick = <T,>(r: Random, l: T[]) => l[Math.floor(r() * l.length)];

/** Each builds at the origin with its front toward +z. Footprint radius in metres. */
const MODELS = {
  villa: { radius: 11, build(k: Kit, r: Random) {
    const skin = lin(pick(r, PLASTER)), roof = lin(pick(r, CLAY)), w = 9 + Math.floor(r() * 3) * 1.6, h = r() < 0.6 ? 5.9 : 8.7, s = r() < 0.5 ? 1 : -1;
    k.house(w, h, 8, 0, 0, skin, RENDER); if (r() < 0.5) k.hip(w, 8, 0, h, 0, 1.9, 0.7, roof); else k.gable(w, 8, 0, h, 0, 1.8, 0.6, roof, TILES, skin, PLAIN);
    k.house(6, 3.1, 6.4, s * (w / 2 + 3), 0.6, skin, RENDER); k.gable(6, 6.4, s * (w / 2 + 3), 3.1, 0.6, 1.2, 0.45, roof, TILES, skin, PLAIN);
    k.box(0.8, 2.6, 0.8, -s * w * 0.28, h + 0.5, -1.5, skin); k.box(1, 0.14, 1, -s * w * 0.28, h + 3.1, -1.5, roof);
    // Terrace under a timber pergola, and a balcony over the door.
    k.box(w * 0.9, 5, 3.4, 0, -4.9, 5.7, lin(0xa89880), RUBBLE); const wood = lin(0x7a5c40); for (const a of [-1, 0, 1]) k.box(0.2, 2.6, 0.2, a * w * 0.4, 0.1, 7, wood); k.box(w * 0.88, 0.2, 0.2, 0, 2.7, 7, wood); for (let a = -w * 0.4; a <= w * 0.4; a += 0.75) k.box(0.1, 0.12, 3.6, a, 2.9, 5.6, wood);
    if (h > 8) { k.box(4, 0.16, 1.1, 0, 5.5, 4.5, WHITE); for (let a = -1.95; a <= 1.96; a += 0.3) k.box(0.04, 0.9, 0.04, a, 5.66, 5, IRON); k.box(4, 0.05, 0.05, 0, 6.55, 5, IRON); }
  } },
  row: { radius: 14, build(k: Kit, r: Random) { // terraced town houses, each its own colour and height
    let x = -12; for (let i = 0; i < 4; i++) { const w = 6, h = 5.9 + Math.floor(r() * 3) * 2.8, skin = lin(pick(r, PLASTER)), roof = lin(pick(r, CLAY)); k.seed += 17; k.house(w, h, 8.4, x + w / 2, 0, skin, RENDER); k.gable(w, 8.4, x + w / 2, h, 0, 1.6, 0.35, roof, TILES, skin, PLAIN); if (r() < 0.6) k.box(0.7, 1.9, 0.7, x + 1.2, h + 0.6, -1, skin); x += w; }
  } },
  chalet: { radius: 10, build(k: Kit, r: Random) {
    const wood = lin(pick(r, LARCH)), roof = lin(pick(r, SLATE)), w = 10 + r() * 3, d = 10.5, base = lin(0xe6e0d2);
    k.house(w, 2.8, d, 0, 0, base, RENDER); k.box(w + 0.3, 2.8 + (w > 11.5 ? 2.8 : 0), d + 0.3, 0, 2.8, 0, wood, PLANKS, 0); const h = w > 11.5 ? 8.4 : 5.6;
    // The upper walls again, a hand's breadth out, with windows.
    for (const f of [1, -1]) k.box(w - 0.4, h - 2.8, 0.12, 0, 2.8, f * (d / 2 + 0.2), wood, PLANKS, h - 2.8); for (const f of [1, -1]) k.box(0.12, h - 2.8, d - 0.4, f * (w / 2 + 0.2), 2.8, 0, wood, PLANKS, h - 2.8);
    k.gable(w, d, 0, h, 0, w * 0.27, 1.5, roof, TILES, wood, PLANKS, true);
    const rail = lin(0x5b3a24); for (const y of h > 6 ? [2.75, 5.55] : [2.75]) { k.box(w + 1.2, 0.18, 1.6, 0, y, d / 2 + 0.8, rail); k.box(w + 1.2, 0.12, 0.1, 0, y + 1.05, d / 2 + 1.5, rail); for (let a = -w / 2 - 0.5; a <= w / 2 + 0.5; a += 0.28) k.box(0.13, 0.85, 0.05, a, y + 0.2, d / 2 + 1.5, rail); k.box(w + 0.8, 0.25, 0.3, 0, y + 0.9, d / 2 + 1.68, [0.35, 0.03, 0.05]); }
    k.box(1.1, 3.2, 1.1, w * 0.2, h + 0.6, -d * 0.2, lin(0x8d877c), RUBBLE); for (let i = 0; i < 4; i++) k.box(1.9, 0.28, 0.9, w / 2 + 1, 0.1 + i * 0.3, -2 + (i % 2) * 0.06, lin(0x9c7448), PLANKS); // log pile
  } },
  barn: { radius: 12, build(k: Kit, r: Random) {
    const wood = lin(r() < 0.35 ? 0x7c2d22 : pick(r, LARCH)), roof = lin(r() < 0.5 ? 0x6d7072 : 0x7a4a38); k.house(16, 5, 10, 0, 0, wood, PLANKS); k.gable(16, 10, 0, 5, 0, 3.4, 0.8, roof, SHEET, wood, PLANKS);
    k.box(4.4, 4, 0.2, 0, 0, 5.1, [0.42, 0.38, 0.32], PLANKS); k.box(0.2, 4, 0.1, 0, 0, 5.25, wood); k.house(6, 2.8, 5, 10.5, -1, wood, PLANKS); k.gable(6, 5, 10.5, 2.8, -1, 1.3, 0.4, roof, SHEET, wood, PLANKS);
    if (r() < 0.5) { k.round(2.1, 2.1, 9, -11, -3, -1, [0.5, 0.51, 0.5], SHEET); k.round(2.2, 0.1, 1.4, -11, 6, -1, [0.36, 0.37, 0.38]); } for (let i = 0; i < 5; i++) k.round(0.75, 0.75, 1.3, -6 + i * 1.7, -0.1, 8 + (i % 2) * 0.5, lin(0xb99a55), PLANKS, 10); // round bales
  } },
  church: { radius: 13, build(k: Kit) {
    const skin = lin(0xefe9db), roof = lin(0x5b4a40); k.house(9, 7, 17, 0, -2, skin, PLAIN); k.gable(9, 17, 0, 7, -2, 4.4, 0.5, roof, TILES, skin, PLAIN, true);
    for (const s of [1, -1]) for (const z of [-7.5, -4, -0.5, 3]) { k.box(0.14, 3.6, 1.1, s * 4.55, 2, z, [0.12, 0.13, 0.16]); k.box(0.1, 4, 1.5, s * 4.52, 1.8, z, [0.5, 0.47, 0.4]); }
    k.house(4.6, 15, 4.6, 0, 8, skin, PLAIN); for (const [x, z, w, d] of [[0, 10.35, 1.2, 0.1], [2.35, 8, 0.1, 1.2], [-2.35, 8, 0.1, 1.2]]) k.box(w, 2.2, d, x, 11.6, z, IRON); k.box(5.2, 0.35, 5.2, 0, 14.9, 8, [0.5, 0.47, 0.4]); k.round(3.4, 0.06, 9, 0, 15.2, 8, lin(0x3c5148), TILES, 4); k.box(0.12, 1.6, 0.12, 0, 24, 8, lin(0xb08a34)); k.box(0.8, 0.12, 0.12, 0, 24.9, 8, lin(0xb08a34));
    k.box(1.8, 3, 0.2, 0, 0, 10.4, lin(0x4a2f1e), PLANKS);
  } },
  warehouse: { radius: 22, build(k: Kit, r: Random) {
    const tin = lin(pick(r, [0x9aa3a6, 0x5f7a88, 0xb6a98e, 0x7f8d80])), roof = lin(0x8d9295); k.box(38, 9, 20, 0, 0, 0, tin, SHEET); k.gable(38, 20, 0, 9, 0, 2.6, 0.4, roof, SHEET, tin, SHEET); k.box(38.3, 1.1, 20.3, 0, 0, 0, [0.34, 0.33, 0.31]);
    for (let a = -14; a <= 14; a += 7) { k.box(4.6, 5, 0.16, a, 0.1, 10.1, [0.5, 0.5, 0.47], PLANKS); k.box(5, 0.2, 1.2, a, 5.3, 10.6, [0.2, 0.22, 0.24]); for (const s of [1, -1]) k.box(0.25, 5.2, 0.25, a + s * 2.45, 0, 10.2, lin(0xd2a21c)); } for (const f of [1, -1]) k.box(34, 1, 0.12, 0, 7, f * 10.06, [0.1, 0.13, 0.15]);
    for (let a = -12; a <= 12; a += 8) k.round(0.5, 0.5, 1.2, a, 11.2, 0, [0.5, 0.5, 0.5], PLAIN, 8);
  } },
  boxes: { radius: 11, build(k: Kit, r: Random) { // stacked freight containers
    for (let row = 0; row < 3; row++) for (let col = 0; col < 2; col++) { const up = 1 + Math.floor(r() * 4); for (let y = 0; y < up; y++) { const c = lin(pick(r, BOXES)), x = (col - 0.5) * 12.6, z = (row - 1) * 2.7; k.box(12.1, 2.62, 2.4, x, y * 2.62, z, c, SHEET); for (const s of [-6.05, 6.05]) for (const q of [-1.16, 1.16]) k.box(0.16, 2.6, 0.16, x + s, y * 2.62, z + q, [c[0] * 0.6, c[1] * 0.6, c[2] * 0.6]); } }
  } },
  crane: { radius: 15, build(k: Kit) { // ship-to-shore gantry, boom out over the water behind it
    const red = lin(0xb9402c), grey = lin(0xd8d8d2), leg = 34; for (const x of [-9, 9]) { for (const z of [-9, 9]) { k.box(1.3, leg, 1.3, x, 0, z, red); k.box(2, 1.2, 3.4, x, 0, z, IRON); } k.beam([x, 4, -9], [x, leg, 9], 0.6, red); k.box(1, 1.2, 19, x, 13, 0, red); k.box(1.1, 1.4, 64, x * 0.35, leg, -15, red); }
    for (const z of [-9, 9]) { k.box(19, 1.4, 1.2, 0, leg - 1, z, red); k.box(19, 1, 1, 0, 13, z, red); } for (let z = -46; z <= 16; z += 6) k.box(6.4, 0.4, 0.4, 0, leg + 0.5, z, red);
    k.beam([-3, leg, -9], [0, leg + 17, -6], 0.9, red); k.beam([3, leg, -9], [0, leg + 17, -6], 0.9, red); k.beam([0, leg + 17, -6], [0, leg + 1, -44], 0.35, grey); k.beam([0, leg + 17, -6], [0, leg + 1, -26], 0.35, grey); k.beam([0, leg + 17, -6], [0, leg + 1, 15], 0.35, grey);
    k.box(5, 3.4, 8, 0, leg + 1.4, 10, grey, SHEET); k.box(2.4, 2.4, 2.6, 2.8, leg - 3, -20, grey); for (const x of [-1.5, 1.5]) k.box(0.08, 14, 0.08, x, leg - 14, -22, IRON); k.box(6, 0.6, 2.4, 0, leg - 14.5, -22, lin(0xd2a21c));
  } },
  ship: { radius: 80, build(k: Kit, r: Random) { // container ship, lying along x
    const hull = lin(0x22384a), L = 62, B = 13, rust = lin(0x7c2a20), side = (s: number, y0: number, y1: number, b0: number, b1: number, c: RGB) => { const A: Vec = [-L, y0, s * b0], Z: Vec = [L * 0.78, y0, s * b0], A2: Vec = [-L, y1, s * b1], Z2: Vec = [L * 0.82, y1, s * b1], bow: Vec = [L * 0.95, y0, 0], bow2: Vec = [L * 1.12, y1 + 1.5, 0]; if (s > 0) { k.quad(A, Z, Z2, A2, c, PLAIN); k.quad(Z, bow, bow2, Z2, c, PLAIN); } else { k.quad(Z, A, A2, Z2, c, PLAIN); k.quad(bow, Z, Z2, bow2, c, PLAIN); } };
    for (const s of [1, -1]) { side(s, -2, 1.4, B - 1, B - 0.4, rust); side(s, 1.4, 11, B - 0.4, B, hull); } k.quad([-L, -2, -B], [-L, -2, B], [-L, 11, B], [-L, 11, -B], hull, PLAIN); k.box(L * 1.8, 0.3, B * 2 - 0.6, -L * 0.1, 10, 0, lin(0x7a4034));
    for (let x = -L + 26; x < L * 0.74; x += 13) for (let z = -B + 2; z < B - 1; z += 2.6) { const up = 2 + Math.floor(r() * 4); for (let y = 0; y < up; y++) k.box(12.2, 2.62, 2.42, x, 10.4 + y * 2.62, z, lin(pick(r, BOXES)), SHEET); }
    k.box(11, 19, B * 2 - 2, -L + 11, 10.4, 0, WHITE, RENDER, 16.8); k.box(8, 3.2, B * 2 + 2, -L + 12, 29.4, 0, WHITE); k.box(8.2, 1.3, B * 2 + 1.6, -L + 12, 30.6, 0, IRON); k.box(4, 9, 5, -L + 4, 10.4, 0, hull); k.box(0.4, 8, 0.4, -L + 12, 32.6, 0, WHITE);
  } },
  yacht: { radius: 10, build(k: Kit, r: Random) {
    const L = 6.5, hull: RGB = r() < 0.7 ? [0.8, 0.8, 0.78] : lin(0x1f3247); for (const s of [1, -1]) { const a: Vec = [-L, -0.4, s * 1.3], b: Vec = [L * 0.5, -0.4, s * 1.2], c: Vec = [L * 0.55, 1.3, s * 1.8], d: Vec = [-L, 1.2, s * 1.7], e: Vec = [L, -0.2, 0], f: Vec = [L * 1.12, 1.6, 0]; if (s > 0) { k.quad(a, b, c, d, hull, PLAIN); k.quad(b, e, f, c, hull, PLAIN); } else { k.quad(b, a, d, c, hull, PLAIN); k.quad(e, b, c, f, hull, PLAIN); } }
    k.box(L * 1.5, 0.1, 3.2, -L * 0.22, 1.15, 0, lin(0xa98558)); k.box(5, 0.7, 2, -0.5, 1.25, 0, [0.78, 0.78, 0.75]); k.box(0.16, 16, 0.16, 0.8, 1.2, 0, [0.6, 0.6, 0.6]); k.box(5.6, 0.14, 0.14, -2.1, 2.7, 0, [0.6, 0.6, 0.6]);
    const sail: RGB = [0.82, 0.8, 0.74], tip: Vec = [0.7, 16.6, 0.05]; for (const s of [1, -1]) { const a: Vec = [-4.8, 2.9, 0.06 * s], b: Vec = [0.7, 2.9, 0.06 * s], j: Vec = [1, 2, 0.9], q: Vec = [6.8, 1.9, 0]; if (s > 0) { k.quad(a, b, tip, tip, sail, PLAIN); k.quad(j, q, tip, tip, sail, PLAIN); } else { k.quad(b, a, tip, tip, sail, PLAIN); k.quad(q, j, tip, tip, sail, PLAIN); } }
  } },
  lighthouse: { radius: 14, build(k: Kit) {
    const red = lin(0xb03a2e); k.round(17, 11, 9, 0, -5, 0, lin(0x80766a), RUBBLE, 9); for (let i = 0; i < 5; i++) k.round(3.4 - i * 0.3, 3.1 - i * 0.3, 4.6, 0, 4 + i * 4.6, 0, i % 2 ? red : WHITE, PLAIN, 18);
    k.round(2.9, 2.9, 0.35, 0, 27, 0, IRON, PLAIN, 18); k.round(1.4, 1.4, 2.6, 0, 27.3, 0, [0.9, 0.75, 0.4], PLAIN, 12); k.round(1.9, 0.1, 1.6, 0, 29.9, 0, red, PLAIN, 14); for (let a = 0; a < 12; a++) k.box(0.06, 1, 0.06, Math.sin(a * 0.5236) * 2.8, 27.3, Math.cos(a * 0.5236) * 2.8, WHITE); k.seed += 5; k.house(7, 3, 5, 6.5, 0, WHITE, RENDER); k.gable(7, 5, 6.5, 4, 0, 1.5, 0.4, red, TILES, WHITE, PLAIN);
  } },
} satisfies Record<string, { radius: number; build(k: Kit, r: Random): void }>;
type Model = keyof typeof MODELS;
export interface Plot { model: Model; x: number; y: number; z: number; yaw: number; seed: number; radius: number }

/** Metres of quay beside the harbour road, narrowed where a bend leaves no room. */
export const QUAY = 40;
export const isDocks = (track: Track) => track.def.id === 'harbor';

/** Where everything stands. Pure, so that plants and buildings agree about it. */
export function plots(track: Track, hf: Heightfield): Plot[] {
  const theme = track.def.theme; if (theme !== 'coast' && theme !== 'mountain') return [];
  const coast = theme === 'coast', docks = isDocks(track), r = rng(4711 + track.count), out: Plot[] = [], n = track.count, at = (i: number) => ((i % n) + n) % n;
  const boards = adSpots(track, hf), free = (x: number, z: number, rad: number) => boards.every((b) => Math.hypot(b.x - x, b.z - z) > rad + 7) && out.every((p) => Math.hypot(p.x - x, p.z - z) > (p.radius + rad) * 0.82);
  const open = (i: number, m = 30) => { const k = Math.ceil(m / track.step); for (let j = -k; j <= k; j += 2) if (track.kindAt(at(i + j) / n)) return false; return true; };
  const put = (model: Model, i: number, lat: number, o: { y?: number; yaw?: number; water?: boolean; level?: number; depth?: number } = {}) => {
    const rad = MODELS[model].radius, x = track.px[i] + track.lx[i] * lat, z = track.pz[i] + track.lz[i] * lat; if (model !== 'ship' && !free(x, z, rad)) return false;
    let lo = 1e9, hi = -1e9; for (let a = 0; a < 8; a++) { const X = x + Math.cos(a * 0.785) * rad * 0.8, Z = z + Math.sin(a * 0.785) * rad * 0.8, h = hf.at(X, Z); lo = Math.min(lo, h); hi = Math.max(hi, h); const q = o.depth ?? rad; if (Math.abs(hf.roadDistance(x + Math.cos(a * 0.785) * q, z + Math.sin(a * 0.785) * q)) < track.def.halfWidth + track.def.shoulder + 3.5) return false; }
    if (o.water ? hi > -4 : o.y === undefined && (hi - lo > (o.level ?? 4.6) || (coast && lo < 2))) return false;
    out.push({ model, x, y: o.y ?? (o.water ? 0 : hi * 0.75 + lo * 0.25), z, yaw: o.yaw ?? Math.atan2(-track.lx[i] * Math.sign(lat), -track.lz[i] * Math.sign(lat)) + (r() - 0.5) * 0.3, seed: Math.floor(r() * 900) + 20, radius: rad }); return true;
  };
  if (docks) {
    // Cranes on the edge, sheds and stacks behind them, ships alongside.
    let crane = 0; for (let i = 6; i < n; i += Math.round(17 / track.step)) {
      const w = quayWidth(track, i); if (w < QUAY - 1 || !open(i, 40)) continue; const y = track.py[i] - 0.4, yaw = Math.atan2(track.lx[i], track.lz[i]), roll = r(), base = track.wall[i];
      if (crane-- <= 0 && put('crane', i, -(base + w - 13), { y, yaw })) { crane = 13; continue; }
      if (roll < 0.36) put('warehouse', i, -(base + 22), { y, yaw, depth: 14 }); else if (roll < 0.9) put('boxes', i, -(base + 11 + r() * 12), { y, yaw: yaw + (r() < 0.3 ? Math.PI / 2 : 0) });
    }
    for (let i = 20, ships = 0; i < n && ships < 3; i += 12) if (Math.abs(track.curvature[i]) < 1e-4 && open(i, 90) && quayWidth(track, at(i + 25)) > QUAY - 1 && quayWidth(track, at(i - 25)) > QUAY - 1 && put('ship', i, -(track.wall[i] + QUAY + 17), { y: 0, yaw: Math.atan2(track.lx[i], track.lz[i]), depth: 14 })) { ships++; i += Math.round(240 / track.step); }
  }
  let church = 0; const near: Model[] = coast ? ['villa', 'villa', 'row'] : ['chalet', 'chalet', 'chalet', 'barn'];
  // Hamlets: houses gather along some stretches and leave the rest of the road to the landscape.
  for (let s = 40, k = 0; s < track.length; s += 13, k++) {
    const i = Math.floor(s / track.step) % n, busy = Math.sin(s / 95) + Math.sin(s / 41 + 2) * 0.5 > (docks ? -0.3 : 0.15); if (!busy || !open(i)) continue;
    for (const side of coast ? [1] : [1, -1]) for (let row = 0; row < 3; row++) { if (r() < 0.25) continue; const model = !church && row === 1 && !docks ? 'church' : pick(r, near); if (put(model, i, side * (track.wall[i] + (track.def.theme === 'mountain' ? 9 : 7) + MODELS[model].radius + row * 27 + r() * 9), { level: 5.4 }) && model === 'church') church = 1; }
  }
  if (coast) {
    for (let k = 0, left = docks ? 6 : 11; k < 160 && left; k++) { const i = Math.floor(r() * n); if (put('yacht', i, -(130 + r() * 330), { water: true, yaw: r() * 6.28 })) left--; }
    if (!docks) for (let k = 0; k < 60; k++) if (put('lighthouse', Math.floor(n * (0.1 + (k % 30) / 60)), -(150 + k * 3), { water: true, yaw: 0 })) break;
  }
  return out;
}

/** Room for the quay on the sea side of sample `i`: none on bridges, less where the road bends toward the water. */
export function quayWidth(track: Track, i: number) {
  const n = track.count, reach = Math.round(30 / track.step); let w = QUAY;
  for (let k = -reach; k <= reach; k++) { const j = ((i + k) % n + n) % n, fade = Math.max(0, Math.abs(k) * track.step - 8); if (track.kindAt(j / n)) w = Math.min(w, fade); const c = -track.curvature[j]; if (c > 0.004) w = Math.min(w, Math.max(6, 1 / c - track.wall[j] - 8) + fade); }
  return w;
}

/** True where nothing may grow: under buildings, right around them, and on the quays. */
export function villageKeepOut(track: Track, list: Plot[]) {
  const docks = isDocks(track); return (x: number, z: number, road: number) => (docks && road < 0 && road > -(QUAY + 20)) || list.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < (p.radius + 2.5) ** 2);
}

export function buildVillage(track: Track, list: Plot[]): THREE.Group {
  const g = new THREE.Group(), m = villageMaterial(track.def.theme === 'coast'), cells = new Map<string, Kit>();
  for (const p of list) {
    if (detail.sparse && p.model !== 'crane' && p.model !== 'ship') continue; // the docks keep what makes them docks
    const key = `${Math.floor(p.x / 420)},${Math.floor(p.z / 420)}`; let k = cells.get(key); if (!k) cells.set(key, (k = new Kit()));
    MODELS[p.model].build(k.at(p.x, p.y, p.z, p.yaw, p.seed), rng(p.seed * 31 + 7));
  }
  for (const k of cells.values()) { const q = new THREE.Mesh(k.geometry(), m); q.castShadow = true; q.receiveShadow = true; q.matrixAutoUpdate = false; g.add(q); }
  if (isDocks(track)) {
    const deck = new THREE.MeshStandardNodeMaterial({ roughness: 0.9 }), r: any = attribute('road', 'vec2'), px = max(fwidth(r.x), fwidth(r.y)), slab = vec2(r.x, r.y).div(6), joint = max(step(0.992, fract(slab.x)), step(0.992, fract(slab.y))).mul(smoothstep(0.4, 0.05, px)), edge = attribute('uv', 'vec2') as any;
    const base = vec3(0.3, 0.29, 0.27).mul(grain(positionWorld.mul(0.16)).mul(0.22).add(grain(positionWorld.mul(1.1)).mul(0.1)).add(0.95)).mul(hash(floor(slab.x).add(floor(slab.y).mul(31)).add(400)).mul(0.12).add(0.9)).mul(float(1).sub(joint.mul(0.5)));
    // A yellow line and the timber fenders along the edge; weed and salt toward the water.
    deck.colorNode = mix(mix(base, vec3(0.6, 0.4, 0.04), smoothstep(0.02, 0, edge.x.sub(QUAY - 1.4).abs().sub(0.12))), vec3(0.07, 0.085, 0.06), smoothstep(3.2, 0.6, positionWorld.y));
    for (const range of ranges(track, (i) => quayWidth(track, i) > 5)) for (const [a, b] of chunks(range)) {
      const q = new THREE.Mesh(sweep(track, a, b, (i): ProfilePoint[] => { const w = track.wall[i] + 0.4, e = track.wall[i] + quayWidth(track, i), top = -0.42, d = quayWidth(track, i); return [[-e, -track.py[i] - 5, d + 14], [-e, top + 0.35, d + 0.6], [-e + 0.7, top + 0.35, d], [-e + 0.7, top, d - 0.3], [-w, top, 0]].reverse() as ProfilePoint[]; }), deck); q.receiveShadow = true; q.matrixAutoUpdate = false; g.add(q);
    }
  }
  return g;
}
