import * as THREE from 'three/webgpu';
import { attribute, fwidth, positionGeometry, step, uniform, vec3, float, mix, normalView, positionViewDirection, positionLocal, pow, smoothstep, uv, time, sin, normalWorldGeometry, positionWorld, cameraPosition, reflect, fract, texture, color as tslColor, output, select, vec2, vec4 } from 'three/tsl';
import { grain } from '../render/noise';
import { detail } from '../render/quality';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { BODY, getCar, PAINTS, type CarSpec } from '../../shared/cars';
import type { Assets } from '../render/assets';
import { extras } from '../render/extras';
import { farMaterial, flatten, plain } from './far';
import { ART, sponsorArt } from './sponsor-art';

/** A one-off loader for player-supplied files: never touches the Assets URL cache. */
const customLoader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
export const MAX_CUSTOM_MB = 80;

/** Most car exports split the body into several meshes (panels, glass, trim) - no single one spans
 *  the whole car, so picking "the biggest mesh" measures a fender, not the car. Instead, union the
 *  boxes of whichever meshes carry the bulk of the triangles (heaviest first), stopping once they
 *  account for 90% of the total: that reaches the real car length while a sparse stray plane or a
 *  tiny unused part, carrying little of that mass, drops out on its own. */
function carBox(scene: THREE.Object3D): THREE.Box3 {
  const parts: { box: THREE.Box3; tris: number }[] = []; let total = 0;
  scene.traverse((o) => {
    const m = o as THREE.Mesh; if (!m.isMesh) return;
    const g = m.geometry, tris = (g.index ? g.index.count : (g.attributes.position?.count ?? 0)) / 3;
    if (!tris) return;
    const box = new THREE.Box3().setFromObject(m);
    if (box.isEmpty()) return;
    parts.push({ box, tris }); total += tris;
  });
  const box = new THREE.Box3();
  if (!parts.length) return box.setFromObject(scene);
  parts.sort((a, b) => b.tris - a.tris);
  let acc = 0;
  for (const p of parts) { box.union(p.box); acc += p.tris; if (acc >= total * 0.9) break; }
  return box;
}

const REAR_HINTS = /wing|spoiler|exhaust|muffler|taillight|tail_light|tail light|brakelight|brake_light|rear/i;
const FRONT_HINTS = /headlight|head_light|head light|bumper_?f|hood|bonnet|grille|grill|front/i;
/** Nose is +Z by this game's convention (see BODY.frontZ). A part named like a rear wing, exhaust or
 *  taillight (or, failing that, one named like a headlight or grille) says which end is which, so a
 *  model authored facing the other way gets turned around instead of racing backwards. */
function faceForward(scene: THREE.Group) {
  scene.updateMatrixWorld(true);
  const mid = carBox(scene).getCenter(new THREE.Vector3()).z, v = new THREE.Vector3();
  let rearZ = 0, rearN = 0, frontZ = 0, frontN = 0;
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh, mat = mesh.isMesh && !Array.isArray(mesh.material) ? mesh.material : undefined;
    const label = `${o.name} ${mat?.name ?? ''}`;
    o.getWorldPosition(v);
    if (REAR_HINTS.test(label)) { rearZ += v.z; rearN++; }
    else if (FRONT_HINTS.test(label)) { frontZ += v.z; frontN++; }
  });
  const flip = rearN && frontN ? rearZ / rearN > frontZ / frontN : rearN ? rearZ / rearN > mid : frontN ? frontZ / frontN < mid : false;
  if (flip) scene.rotation.y += Math.PI;
}

/** A player's file arrives at an arbitrary scale, pivot and facing, sometimes with stray geometry
 *  (a leftover ground plane, a reference backdrop, an unused spare part) that has nothing to do with
 *  the car itself. Fitting against that geometry would wreck the scale and position of everything,
 *  so it's measured off the car body alone, and anything sitting well clear of it is dropped. */
function fitToCar(scene: THREE.Group, spec: CarSpec) {
  scene.updateMatrixWorld(true);
  const size0 = carBox(scene).getSize(new THREE.Vector3());
  if (size0.x > size0.z) scene.rotation.y += Math.PI / 2;
  faceForward(scene);
  scene.position.set(0, 0, 0); scene.scale.setScalar(1); scene.updateMatrixWorld(true);

  const rough = carBox(scene);
  const roughSize = rough.getSize(new THREE.Vector3());

  // Drop anything whose own bounds sit well outside the shell's: a spoiler bolted on survives, a
  // backdrop plane or an alternate part parked off to the side does not.
  const margin = new THREE.Vector3(Math.max(roughSize.x, 1), Math.max(roughSize.y, 1) + 2, Math.max(roughSize.z, 1));
  const region = rough.clone().expandByVector(margin);
  for (const child of [...scene.children]) {
    const b = new THREE.Box3().setFromObject(child);
    if (!b.isEmpty() && !region.intersectsBox(b)) scene.remove(child);
  }

  // The mass-trimmed box above is only for picking out strays: it can leave out low-poly parts
  // (wheels, mirrors, a splitter) that still touch the ground or stick out past the body. Once
  // strays are gone, measuring everything left gives the car's true footprint and lowest point,
  // so the car sits on the track instead of sinking partway into it.
  const box = new THREE.Box3().setFromObject(scene);
  const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
  const span = Math.max(size.x, size.z, 1e-4);
  const scale = Math.min(50, Math.max(0.02, (spec.hull.front + spec.hull.rear) / span));

  scene.scale.setScalar(scale);
  scene.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
}

/** Tailpipe x, y, z; a fourth value marks a single pipe on that side only (1 left, -1 right), otherwise a pair. */
/** A part's own colour, artwork included, for tunnel lamps to light: a plain colour here greys out a printed livery. */
const albedo = (s: { color: THREE.Color; map: THREE.Texture | null }): any => { const c = vec3(s.color.r, s.color.g, s.color.b); return s.map ? texture(s.map).rgb.mul(c) : c; };
const EXHAUST: Record<string, [number, number, number, number?]> = {
  concept: [0.34, 0.36, -1.9], m4: [0.12, 0.32, -2.38], p911: [0.6, 0.22, -2.05], p930: [0.52, 0.2, -2.1], r35: [0.62, 0.34, -2.18],
  e36: [0.51, 0.3, -2.12, 1], s14: [0.49, 0.25, -2.08, 1], jzx100: [0.45, 0.24, -2.55, 1], amr23: [0, 0.52, -2.22, 1], mcqueen: [0.32, 0.32, -2.3], c8: [0.58, 0.38, -2.2],
};
/** Caps how bright a car's surface can get. A glint many times brighter than white wins over every other sample in its pixel,
 *  so anti-aliasing cannot soften it and shut lines, grilles and sills break up into white dots. Lamps may go brighter. */
const calm = <T extends THREE.Material>(m: T, most = 1.7): T => { 
  // Surfaces turned edge-on to the view mirror the sky at full strength; the lips of panel gaps are all such slivers.
  const edge = smoothstep(0, 0.25, normalView.dot(positionViewDirection));
  (m as any).outputNode = vec4(output.rgb.min(vec3(mix(float(most * 0.16), float(most), edge))), output.a); return m;
};
const SKINS = ['stripes', 'fade', 'slash', 'split', 'sponsor'];
/** Painted panels get their place on the car as an attribute, since each part's own coordinates are squeezed and shifted. */
function inCarSpace(src: THREE.Object3D) {
  src.updateWorldMatrix(true, true); const inv = new THREE.Matrix4().copy(src.matrixWorld).invert(), M = new THREE.Matrix4(), v = new THREE.Vector3();
  src.traverse((o) => {
    const m = o as THREE.Mesh; if (!m.isMesh || !(m.material as THREE.Material).name?.startsWith('Paint 1') || m.geometry.hasAttribute('car')) return;
    const P = m.geometry.getAttribute('position'), out = new Float32Array(P.count * 3); M.multiplyMatrices(inv, m.matrixWorld);
    for (let i = 0; i < P.count; i++) v.fromBufferAttribute(P, i).applyMatrix4(M).toArray(out, i * 3);
    m.geometry.setAttribute('car', new THREE.BufferAttribute(out, 3));
  });
}
/** Gives back the graphics memory of everything under `o`. */
function release(o: THREE.Object3D, textures = false) {
  o.traverse((c) => {
    const m = c as THREE.Mesh; if (!m.isMesh) return;
    m.geometry.dispose();
    for (const x of [m.material].flat()) { if (textures) for (const t of Object.values(x)) if ((t as THREE.Texture | null)?.isTexture) (t as THREE.Texture).dispose(); x.dispose(); }
  });
}
/** The sponsor's logo on cars where the usual place does not suit: its height on the doors and on the tail in metres (tail 9:
 *  no room for one), then its centre and width on the doors as shares of half the wheelbase. */
const LOGO: Record<string, [door: number, tail: number, centre?: number, wide?: number]> = {
  m4: [0.62, 0.755], rx7: [0.62, 0.6], rx7tuned: [0.62, 0.6], e36: [0.62, 0.87], gt3rs: [0.62, 0.64], rs5: [0.62, 0.73], roadster: [0.62, 0.72], nsx: [0.62, 0.65],
  sian: [0.6, 9, 0.4, 0.42], svj: [0.62, 9], noire: [0.62, 9], supersport: [0.4, 9, 0.27, 0.52],
};
const FORE = new THREE.Vector3(0, 0, 1), SIDE = new THREE.Vector3(1, 0, 0), LEAN = new THREE.Quaternion(), LIFT = new THREE.Quaternion();
const SHOWCASE = 1.8; // times the scene's reflections, on the parked car only
const WHEELS = ['WheelFrontL', 'WheelFrontR', 'WheelRearL', 'WheelRearR'];

/** The visible car: three levels of detail, live wheels, lights and exhaust. Origin is on the ground between the wheels. */
export class CarModel {
  readonly root = new THREE.Group();
  readonly chassis = new THREE.Group();
  /** Everything that tips over with a bike. A car's parts sit straight in the root. */
  private frame = this.root;
  private lod = new THREE.LOD();
  private hubs: THREE.Group[] = [];
  /** Wheel centres in the car frame: front left, front right, rear left, rear right. */
  readonly wheels = Array.from({ length: 4 }, (_, i) => new THREE.Vector3(i % 2 ? -BODY.wheelX : BODY.wheelX, BODY.wheelRadius, i < 2 ? BODY.frontZ : BODY.rearZ));
  private spins: THREE.Object3D[][] = [[], [], [], []];
  readonly sky = uniform(1);
  private paintColor = uniform(new THREE.Color());
  private skinColor = uniform(new THREE.Color()); private skinKind = uniform(0);
  /** Where the sponsor skin's logos sit: middle between the axles, half the distance between them, height on the doors and on the tail. */
  private logoAt = uniform(new THREE.Vector4(0.09, 1.4, 0.62, 0.8)); private logoFit = uniform(new THREE.Vector2(0.16, 0.8));
  private brake = uniform(0); private head = uniform(1); private flame = uniform(0); private warm = uniform(0);
  private flames = new THREE.Group();
  /** Where the exhausts end, in the chassis frame. */
  exhausts: THREE.Vector3[] = [];
  private shadow: THREE.Mesh; private ground = uniform(0.5);
  /** Wings and the like, built for this one car. */
  private aero: THREE.Group;
  /** An imported model, read afresh for every car made from it. */
  private imported?: THREE.Object3D;
  private materials = new Map<string, THREE.Material>();

  /** `showroom`: the detailed body on every tier, for the menu, the garage and the player's own car in a race, so it looks
   *  the same everywhere. One such car costs little. */
  static async create(assets: Assets, carId: string, paint: string, showroom = false) {
    const { model } = getCar(carId);
    const lods = await Promise.all(CarModel.files(model, showroom).map((f) => assets.model(f)));
    const scenes = lods.map((l) => l.scene);
    // The simplest body still casts the shadow: the detailed one in every shadow pass cost a third of the frame rate.
    return showroom ? new CarModel([scenes[0]], getCar(carId), paint, scenes[1]) : new CarModel(scenes, getCar(carId), paint);
  }

  /** What a car is made from on the active tier. Weak machines show the player's car from `light.glb`: the same parts,
   *  materials and artwork with a third of the triangles (tools/build-light-cars.mjs). */
  static files(model: string, showroom: boolean) {
    const dir = `/assets/car/${model === 'concept' ? '' : `${model}/`}`;
    return (showroom ? [detail.lite ? 'light' : 'lod0', 'lod2'] : detail.lite ? ['lod1', 'lod2', 'mini'] : ['lod0', 'lod1', 'lod2']).map((f) => `${dir}${f}.glb`);
  }

  /** A player's own .glb, kept to a single level of detail. Wheel spin/steer only works if meshes follow the game's WheelFrontL/R, WheelRearL/R naming; paint swatches only tint a material named "Paint 1". Neither is required to drive. */
  static async createCustom(file: File, spec: CarSpec, paint: string) {
    if (file.size > MAX_CUSTOM_MB * 1024 * 1024) throw new Error(`File is over ${MAX_CUSTOM_MB} MB`);
    const url = URL.createObjectURL(file);
    try {
      const gltf = await customLoader.loadAsync(url);
      fitToCar(gltf.scene, spec);
      const car = new CarModel([gltf.scene], spec, paint); car.imported = gltf.scene; return car;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  private constructor(sources: THREE.Group[], spec: CarSpec, paint: string, caster = sources.at(-1)!) {
    if (spec.bike) this.root.add((this.frame = new THREE.Group()));
    for (let i = 0; i < 4; i++) { const h = new THREE.Group(); this.hubs.push(h); this.frame.add(h); }
    const wheelLods = this.hubs.map((h) => { const l = new THREE.LOD(); h.add(l); return l; });
    // The nearest level keeps every material; the rest are one mesh per moving part (far.ts), and the farthest is a
    // single mesh with its wheels standing still. The lightest tier uses the one-mesh form up close too.
    const last = sources.length - 1, flat = sources.length > 1 && sources.every((s, i) => (i === 0 && !detail.lite) || plain(s));
    const plan: { src: THREE.Group; dist: number; form: 'full' | 'parts' | 'whole' }[] = !flat ? sources.map((src, i) => ({ src, dist: (detail.lite ? [0, 14, 30] : [0, 16, 60])[i] ?? 60, form: 'full' }))
      : detail.lite ? [{ src: sources[0], dist: 0, form: 'parts' }, { src: sources[Math.min(1, last)], dist: 14, form: 'parts' }, { src: sources[last], dist: 30, form: 'whole' }]
        : [{ src: sources[0], dist: 0, form: 'full' }, { src: sources[1], dist: detail.carRange, form: 'parts' }, { src: sources[last], dist: 60, form: 'whole' }];
    const far = flat ? farMaterial(this.paintAt(positionGeometry), this.brake, this.head, this.sky, (c) => this.lampGlow(c.mul(1.2), 0.3)) : undefined;
    if (far) this.materials.set('far', far);
    for (const { src, form } of plan) if (form === 'full') inCarSpace(src);
    plan.forEach(({ src, dist, form }, level) => {
      const body = new THREE.Group();
      const mesh = (g: THREE.BufferGeometry) => { const m = new THREE.Mesh(g, far!); m.receiveShadow = true; return m; };
      if (form === 'whole') { body.add(mesh(flatten(src, 'whole', src.children))); this.lod.addLevel(body, dist, 0.1); wheelLods.forEach((l) => l.addLevel(new THREE.Group(), dist, 0.1)); return; }
      const parts = form === 'full' ? [...src.clone(true).children] : src.children;
      const bodies: THREE.Object3D[] = [];
      for (const part of parts) {
        const w = WHEELS.findIndex((n) => part.name.startsWith(n));
        if (form === 'full') this.dress(part);
        if (w < 0) { if (form === 'full') body.attach(part); else bodies.push(part); continue; }
        this.wheels[w].copy(part.position);
        let lv = wheelLods[w].levels[level]?.object;
        if (!lv) { lv = new THREE.Group(); wheelLods[w].addLevel(lv, dist, 0.1); }
        let shown = part;
        if (form === 'full') { part.position.set(0, 0, 0); lv.attach(part); } else { shown = mesh(flatten(src, part.name, [part], part)); lv.add(shown); }
        if (part.name.includes('_spin')) this.spins[w].push(shown);
      }
      if (bodies.length) body.add(mesh(flatten(src, 'body', bodies)));
      this.lod.addLevel(body, dist, 0.1);
    });
    this.aero = kit(spec, this.carbon()); this.chassis.add(this.lod, this.aero);
    if (spec.bike) { this.wheels[1].copy(this.wheels[0]); this.wheels[3].copy(this.wheels[2]); }
    this.frame.add(this.chassis, shadowProxy(caster, spec.model));
    const e = EXHAUST[spec.model] ?? spec.exhaust ?? [0.45, 0.3, -spec.hull.rear + 0.1]; this.exhausts = [-1, 1].filter((x) => !e[3] || x === e[3]).map((x) => new THREE.Vector3(x * e[0], e[1], e[2])); this.buildFlames(-spec.hull.rear);
    this.chassis.add(this.flames);
    this.shadow = this.groundShadow(); this.shadow.scale.set(spec.hull.halfWidth / 1.12, 1, (spec.hull.front + spec.hull.rear) / 4.34); this.shadow.position.z = (spec.hull.front - spec.hull.rear) / 2; this.root.add(this.shadow);
    const [f, , r] = this.wheels, z = spec.bike ? 2.1 : 1, [door, tail, centre = 0.16, wide = 0.8] = LOGO[spec.model] ?? [0.62, 0.8]; this.logoFit.value.set(centre, wide); this.logoAt.value.set(((f.z + r.z) / 2) * z, ((f.z - r.z) / 2) * z, door, tail);
    this.setPaint(paint);
  }

  /** The car being looked at, the player's own or the one in the garage, keeps its full detail at any camera distance
   *  in use. The early switch to the simple model is meant for rivals only. */
  hero() {
    this.root.traverse((o) => { const l = o as THREE.LOD; if (l.isLOD) l.levels.forEach((v, i) => { if (i) v.distance = Math.max(v.distance, i * 60); }); });
    return this;
  }

  /** On weak graphics the scenery is lit by a formula, which cannot be mirrored. A car covers few pixels and lives by its
   *  reflections, so it keeps the real sky. */
  mirror(scene: THREE.Scene, times = 1) {
    if (!scene.environment) return;
    this.materials.forEach((x) => { const m = x as THREE.MeshStandardNodeMaterial; if (!m.isMeshStandardNodeMaterial) return; m.envMap = scene.environment; m.envMapIntensity = scene.environmentIntensity * times; m.needsUpdate = true; });
  }

  /** The parked car by day: brighter reflections, as the low sun leaves the side facing the viewer in its own shade, and
   *  a firmer shadow beneath. Lamps did the same for the paint but lit the road too, and the car seemed to float on it. */
  showcase(scene: THREE.Scene) {
    this.ground.value = 0.75; this.mirror(scene, SHOWCASE);
  }

  setPaint(id: string) {
    const p = PAINTS.find((x) => x.id === id) ?? PAINTS[0]; this.paintColor.value.setHex(p.color); this.skinColor.value.setHex(p.second ?? p.color);
    this.skinKind.value = p.skin ? SKINS.indexOf(p.skin) + 1 : 0;
  }

  /** The paint at a point of the car (metres, nose toward +z): plain, or one of the two-colour skins. */
  private paintAt(p: any): any {
    if (this.frame !== this.root) p = p.mul(vec3(1.6, 1, 2.1)); // the patterns are laid out for a car's size
    const soft = (d: any): any => { const w = fwidth(d).max(0.002); return smoothstep(w.negate(), w, d); }, is = (k: number): any => step(this.skinKind.sub(k).abs(), 0.5);
    const x = p.x.abs(), lean = p.z.add(p.y.mul(0.9));
    const stripes = soft(x.sub(0.07)).mul(soft(float(0.3).sub(x))), fade = smoothstep(1.1, -1.5, p.z.add(p.y.mul(0.35)));
    // The tail in the second colour behind a raked edge, with two thin bars ahead of it.
    const bar = (at: number, w: number): any => soft(float(w).sub(lean.sub(at).abs())), slash = soft(float(-0.35).sub(lean)).max(bar(-0.17, 0.055)).max(bar(0.06, 0.03));
    const split = soft(p.z.mul(-0.1).add(0.52).sub(p.y));
    const two = mix(this.paintColor, this.skinColor, stripes.mul(is(1)).add(fade.mul(is(2))).add(slash.mul(is(3))).add(split.mul(is(4))).clamp(0, 1));
    return mix(two, this.sponsor(p, soft), is(5));
  }

  /** The sponsor skin: navy, with the tail in the brand's blue behind a white edge and a pulse of thinning bars ahead of
   *  it, and the logo on both doors, the bonnet and the tail. One texture read, whichever of them a point belongs to. */
  private sponsor(p: any, soft: (d: any) => any): any {
    const at: any = this.logoAt, fit: any = this.logoFit, tall = this.frame !== this.root ? 2.1 : 1, z = p.z.sub(at.x), lean = z.add(p.y.sub(0.6).mul(0.9)), edge = at.y.negate().add(0.42);
    const bar = (d: number, w: number): any => soft(float(w).sub(lean.sub(edge.add(d)).abs()));
    const blue = soft(edge.sub(lean)).max(bar(0.17, 0.045)).max(bar(0.29, 0.028)).max(bar(0.385, 0.014)), white = bar(0.03, 0.03);
    const base = mix(mix(this.skinColor, this.paintColor, blue), vec3(0.82), white);
    const { W, H, full, mark, name } = ART, px = (a: number) => a / W, py = (a: number) => 1 - a / H;
    // Sizes in metres: the logo across a door, the mark on the bonnet, the name across the tail.
    const spot = (b: typeof full, wide: any, u: any, v: any): any => { const U = u.div(wide), V = v.div(wide); return { uv: vec2(U.mul(b.w / W).add(px(b.x)), V.mul(b.w / H).add(py(b.y))), on: step(U.abs(), 0.52).mul(step(V.abs(), (0.54 * b.h) / b.w)) }; };
    const side = spot(full, at.y.mul(fit.y), z.sub(at.y.mul(fit.x)).mul(p.x.sign()).negate(), p.y.sub(at.z).mul(tall)), nose = spot(mark, float(0.5), p.x, z.sub(at.y.add(0.12)).negate()), tail = spot(name, float(0.62), p.x.negate(), p.y.sub(at.w));
    const front = z.greaterThan(at.y.sub(0.35)), back = z.lessThan(at.y.negate().sub(0.38));
    const read: any = texture(sponsorArt(), select(front, nose.uv, select(back, tail.uv, side.uv))).rgb.mul(select(front, nose.on, select(back, tail.on, side.on)));
    const art = select(back, vec3(read.b.mul(1.2).min(1)), read); // all white on the tail, where the blue half would vanish
    return base.mul(float(1).sub(art.b.mul(1.25).min(1))).add(art.mul(0.95));
  }

  /** Tunnel lighting: diffuse light from above, plus the reflection of each ceiling lamp sweeping along the body. */
  private lampGlow(albedo: any, gloss = 0.4) {
    const n = normalWorldGeometry.normalize(), dark = float(1).sub(this.sky).max(0);
    const R = reflect(positionWorld.sub(cameraPosition).normalize(), n);
    const along = fract(positionLocal.z.add(R.dot(this.forward).div(R.y.max(0.12)).mul(6)).add(this.travel).div(18)).sub(0.5).abs().mul(18);
    const streak = smoothstep(2.2, 0.6, along).mul(smoothstep(0.12, 0.5, R.y));
    return vec3(1, 0.74, 0.44).mul(dark).mul(albedo.mul(n.y.mul(0.5).add(0.62)).mul(0.42).add(streak.mul(gloss)));
  }
  readonly travel = uniform(0); readonly forward = uniform(new THREE.Vector3(0, 0, 1));

  private carbon() {
    if (detail.lite) { const m = new THREE.MeshStandardNodeMaterial({ color: 0x0d0e10, roughness: 0.35, metalness: 0.2, side: THREE.DoubleSide }); m.aoNode = this.sky; return m; }
    const m = new THREE.MeshPhysicalNodeMaterial({ color: 0x0d0e10, roughness: 0.42, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08, side: THREE.DoubleSide });
    m.emissiveNode = this.lampGlow(vec3(0.02));
    m.aoNode = this.sky; extras.on?.material('carbon', m, { sky: this.sky }); return m;
  }

  /** Replaces glTF materials with shared per-car game materials. */
  private dress(o: THREE.Object3D) {
    o.traverse((c) => {
      const m = c as THREE.Mesh; if (!m.isMesh) return;
      const s = m.material as THREE.MeshPhysicalMaterial;
      m.castShadow = false; m.receiveShadow = true;
      const key = s.name + s.uuid;
      let x = this.materials.get(key);
      if (!x) this.materials.set(key, (x = calm(this.material(s), /^(Brakelight|Signallight|Tail)/.test(s.name) ? 5 : s.name === 'Headlight' ? 2.4 : 1.7)));
      m.material = x;
      if (s.name.startsWith('Glass')) m.renderOrder = 2; else if (s.name === 'Lens') m.renderOrder = 3;
    });
  }

  private material(s: THREE.MeshPhysicalMaterial): THREE.Material {
    const base = { color: s.color, map: s.map, normalMap: s.normalMap, roughness: s.roughness, metalness: s.metalness, roughnessMap: s.roughnessMap, metalnessMap: s.metalnessMap };
    if (s.name.startsWith('Paint 1') && detail.lite) {
      const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.26, metalness: 0.3 }), paint = this.paintAt(attribute('car', 'vec3'));
      m.colorNode = paint; m.emissiveNode = this.lampGlow(paint.mul(1.4)); m.aoNode = this.sky; return m;
    }
    if (s.name.startsWith('Paint 1')) {
      const m = new THREE.MeshPhysicalNodeMaterial({ clearcoat: 1, clearcoatRoughness: 0.03, metalness: 0.5, envMapIntensity: 1.35 });
      const facing = normalView.dot(positionViewDirection).clamp(0, 1), paint = this.paintAt(attribute('car', 'vec3'));
      // Metallic paint: full colour where it faces the viewer, deeper as it turns away. Mostly a coloured surface, so
      // the side in the shade still reads as painted rather than as a dark mirror.
      m.colorNode = mix(paint.mul(0.42), paint.mul(1.12), pow(facing, float(1.5)));
      m.roughnessNode = float(0.4); // under the clear coat
      m.clearcoatNode = smoothstep(0.02, 0.22, normalView.dot(positionViewDirection));
      m.emissiveNode = this.lampGlow(paint.mul(1.4));
      m.aoNode = this.sky; extras.on?.material('paint', m, { sky: this.sky, color: this.paintColor }); return m;
    }
    if (s.name.startsWith('Paint 2')) return this.carbon();
    // A printed livery keeps its own artwork under a clear coat; paint swatches don't change it.
    if (s.name === 'Livery') {
      const m = detail.lite ? new THREE.MeshStandardNodeMaterial({ map: s.map, color: s.color, roughness: 0.3, metalness: 0.1, side: s.side }) : new THREE.MeshPhysicalNodeMaterial({ map: s.map, color: s.color, roughness: 0.4, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.04, side: s.side }); // panels may face either way
      m.emissiveNode = this.lampGlow(albedo(s)); m.aoNode = this.sky; extras.on?.material('livery', m, { sky: this.sky }); return m;
    }
    if (s.name === 'Lens') {
      const m = new THREE.MeshStandardNodeMaterial({ color: 0x0a0b0d, roughness: 0.04, transparent: true, depthWrite: false, opacity: 0.22 }); m.aoNode = this.sky; return m;
    }
    if (s.name === 'Decal') { const m = new THREE.MeshStandardNodeMaterial({ ...base, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 }); m.aoNode = this.sky; return m; }
    if (s.name.startsWith('Glass')) {
      const m = new THREE.MeshPhysicalNodeMaterial({ color: 0x05070a, roughness: 0.04, metalness: 0, envMapIntensity: 1.3, transparent: true, depthWrite: false, specularIntensity: 1, side: s.side }); // some sources model a pane one-sided, facing in
      const fres = pow(float(1).sub(normalView.dot(positionViewDirection).abs()), float(3));
      m.opacityNode = s.name === 'Glass Dark' ? float(1) : mix(float(0.62), float(0.97), fres); if (s.name === 'Glass Dark') m.depthWrite = true; // nothing is modelled behind it
      m.emissiveNode = this.lampGlow(vec3(0.01)); m.aoNode = this.sky; extras.on?.material('glass', m, { sky: this.sky }); return m;
    }
    const m = new THREE.MeshStandardNodeMaterial({ ...base, name: s.name });
    m.aoNode = this.sky;
    if ((s.name === 'Tail' || s.name === 'Lamp') && s.map) { const t = texture(s.map), c: any = t.rgb; m.colorNode = c; m.emissiveNode = c.mul(s.name === 'Tail' ? this.brake.mul(2.6).add(0.35) : this.head.mul(0.45)); m.metalness = 0; m.metalnessMap = null; m.roughness = 0.12; m.roughnessMap = null; }
    else if (s.name === 'Headglass') { m.map = m.normalMap = m.roughnessMap = m.metalnessMap = null; m.color.setHex(0x7d858b); m.metalness = 0.7; m.roughness = 0.14; m.emissiveNode = vec3(0.95, 0.97, 1).mul(pow(normalView.dot(positionViewDirection).clamp(0, 1), float(3))).mul(this.head.mul(0.3)); }
    else if (s.name === 'Brakelight Side') { m.color.setHex(0x4a0303); m.roughness = 0.15; m.metalness = 0; m.emissiveNode = vec3(0.25, 0.005, 0.003).mul(this.brake.add(0.3)); }
    else if (s.name === 'Grille') { m.map = null; m.color.setHex(0x0a0b0c); m.metalness = 0; m.roughness = 0.5; m.metalnessMap = m.roughnessMap = null; }
    else if (s.name === 'Brakelight Clear') { m.color.setHex(0x9c0806); m.emissiveNode = vec3(1, 0.02, 0.01).mul(this.brake.mul(4.5).add(0.35)); } // white artwork, tinted red
    else if (s.name === 'Brakelight') m.emissiveNode = vec3(1, 0.02, 0.01).mul(this.brake.mul(4.5).add(0.9));
    else if (s.name === 'Headlight') m.emissiveNode = vec3(0.85, 0.93, 1).mul(this.head.mul(1.1));
    else if (s.name === 'Signallight') m.emissiveNode = vec3(1, 0.05, 0.01).mul(this.brake.mul(3).add(0.5));
    else if (s.name.startsWith('Tire')) { m.roughness = 0.8; m.metalness = 0; m.color.setHex(0x19191a); }
    else if (s.name === 'Disc') { m.map = null; m.color.setHex(0x3b3d40); m.metalness = 0.8; m.roughness = 0.42; }
    else if (s.name === 'silver' || s.name === 'Wheel Silver') m.roughness = 0.38;
    else if (s.name === 'Exhaust') m.side = THREE.DoubleSide;
    else if (s.name === 'Rim2') { m.color.setHex(0x9a9da2); m.roughness = 0.22; }
    else if (s.name === 'Rim1') { m.color.setHex(0x17181a); m.metalness = 0.6; m.roughness = 0.35; }
    // Tunnel and night glow from the material as finally set up, not the source's: some models ship tyres as
    // plain white that is only darkened above, and the glow built from that white lit them up in every tunnel.
    if (!m.emissiveNode) m.emissiveNode = this.lampGlow(albedo(m), s.name.startsWith('Tire') ? 0 : 0.15);
    return m;
  }

  /** Nitro out of the exhausts. `flame` is how hard it burns, `warm` how unclean (rich orange as it lights and as it dies,
   *  clear blue in between). Per pipe: a narrow white-hot jet with a row of sharp shock
   *  diamonds, a thin blue-violet flame round it that tapers to a point and a glow on the pipe; one faint pool of light
   *  on the road. All shaped in shaders, no real lights. */
  private buildFlames(rear: number) {
    const { flame, warm } = this, beat = sin(time.mul(71)).mul(0.06).add(sin(time.mul(43)).mul(0.05)).add(0.92);
    const hue = smoothstep(0.35, 0.6, warm); // quickly from orange to blue: half of each is pink
    const material = () => new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
    const lathe = (length: number, radius: (l: number) => number) => new THREE.LatheGeometry(Array.from({ length: 33 }, (_, i) => new THREE.Vector2(Math.max(0.001, radius(i / 32)), (i / 32) * length)), 16).rotateX(-Math.PI / 2);
    // Thin where a shell is seen edge on, so that it reads as glowing gas and not as a cone.
    const body = smoothstep(0.02, 0.45, normalView.dot(positionViewDirection).abs());
    // Real flame never holds still: its length jumps about twenty times a second, unevenly along it, and the gas is see-through at its edges, bright only where you look through the most of it.
    const flick = grain(vec3(time.mul(21), positionLocal.z.mul(0.8), 2.3)).mul(0.5).add(0.5) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    const stretch = (k: number): any => positionLocal.z.mul(flame.mul(0.7).add(0.3)).mul(warm.mul(k).add(1)).mul(flick.mul(0.6).add(0.62));
    const thick = pow(body, 1.7);
    // The jet: white at the pipe, then cyan and blue, with two faint shock diamonds; short, the flame does the rest.
    const DIAMONDS = 3, jet = (l: number) => 0.042 * Math.pow(1 - l, 0.55) * (1 - 0.22 * Math.pow(Math.max(0, Math.cos(Math.pow(l, 0.85) * Math.PI * DIAMONDS)), 6) * (1 - l));
    const core = { geo: lathe(0.6, jet), m: material() };
    {
      const l = uv().y, m = core.m, licks = grain(vec3(positionLocal.x.mul(30), positionLocal.y.mul(30), l.mul(5).sub(time.mul(31)))).mul(0.5).add(0.5);
      m.positionNode = vec3(positionLocal.x.mul(warm.mul(0.6).add(1)), positionLocal.y.mul(warm.mul(0.6).add(1)), stretch(0.35));
      const shock = pow(sin(pow(l, 0.85).mul(Math.PI * DIAMONDS).add(Math.PI / 2)).abs(), 16).mul(smoothstep(0.7, 0.1, l));
      const clean = mix(mix(tslColor(0xffffff).mul(3.2), tslColor(0x8fe6ff).mul(2.2), smoothstep(0, 0.3, l)), tslColor(0x3355ff).mul(1.6), smoothstep(0.3, 1, l)).add(tslColor(0xeaf7ff).mul(shock.mul(2.5)));
      m.colorNode = mix(clean, mix(tslColor(0xfff3d0).mul(3.2), tslColor(0xff7a1f).mul(2.2), smoothstep(0.1, 0.7, l)), hue).mul(flick.mul(0.35).add(0.8));
      m.opacityNode = smoothstep(1, 0.3, l.add(licks.mul(0.35))).mul(thick).mul(flame);
    }
    // The flame round it: a ragged blue tongue, violet further out with a warm tip, torn by turbulence.
    const sheath = { geo: lathe(1.25, (l) => (0.05 + 0.055 * Math.sin(Math.min(1, l * 2.6) * Math.PI / 2)) * Math.pow(1 - l, 0.8)), m: material() };
    {
      const l = uv().y, m = sheath.m, licks = grain(vec3(positionLocal.x.mul(16), positionLocal.y.mul(16), l.mul(4.5).sub(time.mul(23)))).mul(0.5).add(0.5);
      const whip = l.mul(l).mul(0.06), wide: any = warm.mul(1.1).mul(l.mul(2.2).min(1)).add(1).mul(licks.mul(0.5).add(0.75));
      m.positionNode = (vec3 as any)(positionLocal.x.mul(wide).add(sin(time.mul(41).sub(l.mul(8))).mul(whip)), positionLocal.y.mul(wide).add(sin(time.mul(33).sub(l.mul(7))).mul(whip)), stretch(0.6));
      const clean = mix(mix(tslColor(0x4a7dff).mul(1.4), tslColor(0x8a46ff).mul(0.9), smoothstep(0.1, 0.6, l)), tslColor(0xff7a5a).mul(0.8), smoothstep(0.55, 1, l));
      m.colorNode = mix(clean, mix(tslColor(0xffae42).mul(2), tslColor(0xff3a0e).mul(1.3), smoothstep(0.1, 0.8, l)), hue);
      m.opacityNode = smoothstep(0.85, 0.2, l.add(licks.mul(0.5)).sub(0.1)).mul(smoothstep(0, 0.05, l)).mul(licks.mul(0.9).add(0.15)).mul(thick).mul(0.6).mul(flame);
    }
    const glow = (w: number, d: number, power: number, lie: boolean) => {
      const m = material(), r = uv().sub(0.5).length().mul(2), fall = smoothstep(1, 0, r);
      m.colorNode = mix(tslColor(0x6fd8ff), tslColor(0xff9a3c).mul(1.2), hue).mul(beat).mul(power); m.opacityNode = fall.mul(fall).mul(fall).mul(flame);
      if (lie) { m.polygonOffset = true; m.polygonOffsetFactor = -3; m.polygonOffsetUnits = -3; }
      return { geo: lie ? new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2) : new THREE.PlaneGeometry(w, d), m };
    };
    const halo = glow(0.42, 0.42, 1.6, false), pool = glow(2, 3, 0.14, true);
    const put = (p: { geo: THREE.BufferGeometry; m: THREE.Material }, x: number, y: number, z: number, order: number, roll = 0) => { const mesh = new THREE.Mesh(p.geo, p.m); mesh.position.set(x, y, z); mesh.rotation.z = roll; mesh.renderOrder = order; this.flames.add(mesh); };
    this.exhausts.forEach((e, i) => { put(sheath, e.x, e.y, e.z, 5, i * 2.1); put(core, e.x, e.y, e.z, 5, i * 2.1); put(halo, e.x, e.y, e.z - 0.04, 5); }); // rolled, so that two pipes never flicker alike
    put(pool, 0, 0.035, rear - 0.6, 2);
  }

  /** Soft contact shadow: cheap ambient occlusion under the floor. */
  private groundShadow() {
    const m = new THREE.MeshBasicNodeMaterial({ color: 0, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const d = uv().sub(0.5).abs().mul(2);
    // A soft, rounded pool just under the floor: the sun casts the real shadow. Stronger and wider, it stacked on the cast
    // shadow and read as a black slab around the car.
    const r = d.x.mul(d.x).add(d.y.mul(d.y)).sqrt();
    // Lite casts no shadow at all, so there this pool is what holds the car to the road: wider, and dark to the sills.
    const only = detail.name === 'lite';
    m.opacityNode = (only ? smoothstep(1, 0.5, d.x).mul(smoothstep(1, 0.62, d.y)).mul(1.1).min(0.95) : smoothstep(1, 0.35, r).mul(smoothstep(1, 0.55, d.x))).mul(this.ground);
    const s = new THREE.Mesh((only ? new THREE.PlaneGeometry(3, 5.5) : new THREE.PlaneGeometry(2.6, 4.9)).rotateX(-Math.PI / 2), m);
    s.position.set(0, 0.025, 0.2); s.renderOrder = 1; return s;
  }

  /** Bikes only: tips the machine over (radians, positive to its left) on the edge of its tyres and lifts the front wheel
   *  about the rear axle. */
  pose(lean: number, lift: number) {
    const q = LEAN.setFromAxisAngle(FORE, -lean), axle = this.wheels[2], edge = 0.07; // where the rounded tread rolls
    this.frame.quaternion.copy(q).multiply(LIFT.setFromAxisAngle(SIDE, -lift));
    this.frame.position.copy(axle).negate().applyQuaternion(LIFT).add(axle); this.frame.position.y -= edge;
    this.frame.position.applyQuaternion(q); this.frame.position.y += edge; this.frame.updateMatrix();
  }
  /** Cars only, for show: leans the body (not the wheels) on its springs, radians: roll positive to its left, pitch
   *  positive nose up. Pivots low between the axles, so the body rolls over its wheels rather than about its roof. */
  tilt(roll: number, pitch: number) {
    this.chassis.rotation.set(-pitch, 0, roll);
    this.chassis.position.set(-Math.sin(roll) * TILT_PIVOT, (1 - Math.cos(roll)) * TILT_PIVOT, Math.sin(pitch) * TILT_PIVOT);
  }
  /** A point of the machine, in place, to where its pose has put it. */
  posed(p: THREE.Vector3) { return this.frame === this.root ? p : p.applyMatrix4(this.frame.matrix); }

  /** Shows the detailed body whatever the distance, for a replay's close-up. */
  closeUp(on: boolean) { this.root.traverse((o) => { const l = o as THREE.LOD; if (!l.isLOD) return; l.autoUpdate = !on; if (on) l.levels.forEach((x, i) => { x.object.visible = i === 0; }); }); }

  setState(o: { steer: number; compression: ArrayLike<number>; spin: ArrayLike<number>; brake: number; boost: number; warm?: number; lights: number; airborne: number }) {
    for (let i = 0; i < 4; i++) {
      const front = i < 2;
      const w = this.wheels[i]; this.hubs[i].position.set(w.x, w.y + Math.max(-0.06, Math.min(0.03, o.compression[i])), w.z);
      this.hubs[i].rotation.y = front ? Math.max(-0.42, Math.min(0.42, o.steer)) : 0;
      for (const s of this.spins[i]) s.rotation.x = o.spin[i];
    }
    this.brake.value = o.brake; this.flame.value = o.boost; this.flames.visible = o.boost > 0.02; this.head.value = o.lights; this.warm.value = o.warm ?? 0;
    this.shadow.visible = o.airborne < 0.12;
  }

  /** Frees what was made for this one car. Bodies stay: every car of the model shares them, in every race. */
  dispose() {
    this.materials.forEach((m) => m.dispose());
    for (const part of [this.flames, this.shadow, this.aero]) release(part);
    if (this.imported) release(this.imported, true);
    // The renderer keeps a record of every mesh it has drawn until the mesh, its shape or its material goes. Where a car
    // shares both, the record would hold on to the car, and through it to the whole finished race.
    this.root.traverse((o) => (o as THREE.EventDispatcher<{ dispose: object }>).dispatchEvent({ type: 'dispose' }));
    this.root.removeFromParent();
  }
}

/** Height of the body's lean pivot above the car frame's origin, metres (the roll centre of a road car). */
const TILT_PIVOT = 0.35;

/** One merged low-detail mesh casts the shadow for every level of detail: a single draw per cascade. */
const proxies = new Map<string, THREE.BufferGeometry>();
const proxyMat = new THREE.MeshBasicNodeMaterial({ colorWrite: false, depthWrite: false });
function shadowProxy(src: THREE.Group, model: string) {
  let proxyGeo = proxies.get(model);
  if (!proxyGeo) {
    src.updateMatrixWorld(true);
    const parts: THREE.BufferGeometry[] = [];
    src.traverse((o) => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      const p = m.geometry.getAttribute('position'), a = new Float32Array(p.count * 3), v = new THREE.Vector3();
      for (let i = 0; i < p.count; i++) v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld).toArray(a, i * 3);
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(a, 3)); g.setIndex([...m.geometry.getIndex()!.array]); parts.push(g);
    });
    proxies.set(model, (proxyGeo = mergeGeometries(parts)!));
  }
  const m = new THREE.Mesh(proxyGeo, proxyMat); m.castShadow = true; return m;
}

/** Aero parts that set the three cars apart: ducktail, or a swan-neck wing with end plates, splitter and canards. */
function kit(spec: CarSpec, mat: THREE.Material) {
  const g = new THREE.Group();
  if (spec.kit === 'street') return g;
  const foil = (chord: number, span: number, thick: number, camber: number) => {
    const s = new THREE.Shape(), top: THREE.Vector2[] = [], low: THREE.Vector2[] = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 14, y = 5 * thick * (0.2969 * Math.sqrt(t) - 0.126 * t - 0.3516 * t * t + 0.2843 * t ** 3 - 0.1036 * t ** 4), c = camber * 4 * t * (1 - t);
      top.push(new THREE.Vector2(t * chord, (y - c) * chord)); low.push(new THREE.Vector2(t * chord, (-y - c) * chord));
    }
    s.setFromPoints([...top, ...low.reverse()]);
    return new THREE.ExtrudeGeometry(s, { depth: span, bevelEnabled: false, curveSegments: 4 }).translate(0, 0, -span / 2).rotateY(Math.PI / 2);
  };
  const add = (geo: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.x = rx; m.castShadow = true; g.add(m);
  };
  if (spec.kit === 'gt') { add(foil(0.36, 1.62, 0.1, 0.05), 0, 1.02, -1.42, 0.22); return g; }
  add(foil(0.34, 1.78, 0.13, 0.07), 0, 1.36, -1.52, 0.1);
  for (const s of [-1, 1]) {
    add(new THREE.BoxGeometry(0.014, 0.15, 0.38), s * 0.895, 1.335, -1.7);
    const neck = new THREE.Shape().moveTo(0, 0).lineTo(0.16, 0).quadraticCurveTo(0.16, 0.3, 0.02, 0.43).lineTo(-0.12, 0.43).quadraticCurveTo(0.02, 0.28, 0, 0);
    add(new THREE.ExtrudeGeometry(neck, { depth: 0.02, bevelEnabled: false }).rotateY(-Math.PI / 2), s * 0.46, 0.95, -1.56);
  }
  add(new THREE.BoxGeometry(1.7, 0.025, 0.28), 0, 0.12, 2.28);
  return g;
}
