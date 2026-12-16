import * as THREE from 'three/webgpu';
import { attribute, fwidth, positionGeometry, step, uniform, vec3, float, mix, normalView, positionViewDirection, positionLocal, pow, smoothstep, uv, time, sin, normalWorldGeometry, positionWorld, cameraPosition, reflect, fract, texture, color as tslColor, output, vec4 } from 'three/tsl';
import { grain } from '../render/noise';
import { detail } from '../render/quality';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { BODY, getCar, PAINTS, type CarSpec } from '../../shared/cars';
import type { Assets } from '../render/assets';
import { extras } from '../render/extras';
import { farMaterial, flatten, plain } from './far';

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
const SKINS = ['stripes', 'fade', 'slash', 'split'];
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
const FORE = new THREE.Vector3(0, 0, 1), SIDE = new THREE.Vector3(1, 0, 0), LEAN = new THREE.Quaternion(), LIFT = new THREE.Quaternion();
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
  private brake = uniform(0); private head = uniform(1); private flame = uniform(0); private warm = uniform(0);
  private flames = new THREE.Group();
  /** Where the exhausts end, in the chassis frame. */
  exhausts: THREE.Vector3[] = [];
  private shadow: THREE.Mesh;
  /** Wings and the like, built for this one car. */
  private aero: THREE.Group;
  /** An imported model, read afresh for every car made from it. */
  private imported?: THREE.Object3D;
  private materials = new Map<string, THREE.Material>();

  /** `showroom`: the detailed body on every tier, for the menu, the garage and the player's own car in a race, so it looks
   *  the same everywhere. One such car costs little. */
  static async create(assets: Assets, carId: string, paint: string, showroom = false) {
    const { model } = getCar(carId), dir = model === 'concept' ? '' : `${model}/`;
    const lods = await Promise.all((showroom ? [0, 2] : detail.lite ? [1, 2] : [0, 1, 2]).map((i) => assets.model(`/assets/car/${dir}lod${i}.glb`)));
    const scenes = lods.map((l) => l.scene);
    // The simplest body still casts the shadow: the detailed one in every shadow pass cost a third of the frame rate.
    return showroom ? new CarModel([scenes[0]], getCar(carId), paint, scenes[1]) : new CarModel(scenes, getCar(carId), paint);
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
    const plan: { src: THREE.Group; dist: number; form: 'full' | 'parts' | 'whole' }[] = !flat ? sources.map((src, i) => ({ src, dist: (detail.lite ? [0, 14] : [0, 16, 60])[i] ?? 60, form: 'full' }))
      : detail.lite ? [{ src: sources[0], dist: 0, form: 'parts' }, { src: sources[last], dist: 14, form: 'parts' }, { src: sources[last], dist: 45, form: 'whole' }]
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
    this.setPaint(paint);
  }

  /** The car being looked at, the player's own or the one in the garage, keeps its full detail at any camera distance
   *  in use. The early switch to the simple model is meant for rivals only. */
  hero() {
    this.root.traverse((o) => { const l = o as THREE.LOD; if (l.isLOD) l.levels.forEach((v, i) => { if (i) v.distance = Math.max(v.distance, i * 60); }); });
    return this;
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
    return mix(this.paintColor, this.skinColor, stripes.mul(is(1)).add(fade.mul(is(2))).add(slash.mul(is(3))).add(split.mul(is(4))).clamp(0, 1));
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

  /** Nitro out of the exhausts. `flame` is how hard it burns and `warm` how unclean: rich orange when it lights and when it
   *  dies, clear blue with standing shock rings in between. Everything is shaped in the shaders, from two thin shells per
   *  pipe, a glow on the bumper and one pool of light on the road; no real lights, which would cost every surface. */
  private buildFlames(rear: number) {
    const { flame, warm } = this, beat = sin(time.mul(71)).mul(0.07).add(sin(time.mul(43)).mul(0.06)).add(0.9);
    const hue = smoothstep(0.35, 0.6, warm); // quickly from orange to blue: half of each is pink
    const shell = (length: number, radius: (l: number) => number, core: boolean) => {
      const geo = new THREE.LatheGeometry(Array.from({ length: 19 }, (_, i) => new THREE.Vector2(Math.max(0.001, radius(i / 18)), (i / 18) * length)), 14).rotateX(-Math.PI / 2);
      const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
      const l = uv().y, licks = grain(vec3(positionLocal.x.mul(core ? 18 : 11), positionLocal.y.mul(core ? 18 : 11), l.mul(3.2).sub(time.mul(core ? 21 : 13)))).mul(0.5).add(0.5);
      // Steady at the pipe and whipping about toward the tip; fatter and longer while it burns rich.
      const whip = l.mul(l).mul(0.05), wide = warm.mul(0.9).mul(l.mul(2.2).min(1)).add(1);
      m.positionNode = vec3(positionLocal.x.mul(wide).add(sin(time.mul(37).sub(l.mul(6))).mul(whip)), positionLocal.y.mul(wide).add(sin(time.mul(29).sub(l.mul(5))).mul(whip)), positionLocal.z.mul(flame.mul(0.75).add(0.25)).mul(warm.mul(0.45).add(1)).mul(beat));
      // Thin where the shell is seen edge on, so that it reads as glowing gas and not as a cone.
      const body = smoothstep(0.02, 0.42, normalView.dot(positionViewDirection).abs());
      if (core) {
        const rings = pow(sin(l.mul(27).add(1.2)).mul(0.5).add(0.5), 5).mul(smoothstep(0.8, 0.15, l));
        const clean = mix(tslColor(0xcfe6ff).mul(3.2), tslColor(0x2f5bff).mul(2.2), smoothstep(0, 0.55, l)).add(tslColor(0xeaf4ff).mul(rings.mul(6)));
        m.colorNode = mix(clean, mix(tslColor(0xfff0c8).mul(3.4), tslColor(0xff8a2a).mul(2.4), smoothstep(0.1, 0.7, l)), hue).mul(beat);
        m.opacityNode = smoothstep(1, 0.35, l.add(licks.mul(0.3))).mul(body).mul(flame);
      } else {
        const clean = mix(tslColor(0x3f6bff).mul(1.1), tslColor(0x8a4dff).mul(0.9), smoothstep(0.2, 0.9, l));
        m.colorNode = mix(clean, mix(tslColor(0xffa63a).mul(1.9), tslColor(0xff3d10).mul(1.3), smoothstep(0.15, 0.85, l)), hue);
        m.opacityNode = smoothstep(0.95, 0.2, l.add(licks.mul(0.55)).sub(0.15)).mul(smoothstep(0, 0.08, l)).mul(licks.mul(0.7).add(0.35)).mul(body).mul(0.7).mul(flame);
      }
      return { geo, m };
    };
    const core = shell(1.15, (l) => (0.04 + 0.024 * Math.sin(Math.min(1, l * 2.2) * Math.PI / 2)) * Math.pow(1 - l, 0.6) * (1 + 0.16 * Math.cos(l * 27 + 1.2) * (1 - l)), true);
    const plume = shell(1.9, (l) => (0.055 + 0.085 * Math.sin(Math.min(1, l * 2.6) * Math.PI / 2)) * Math.pow(1 - l, 0.55), false);
    const light = (w: number, d: number, power: number, lie: boolean) => {
      const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
      const r = uv().sub(0.5).length().mul(2), fall = smoothstep(1, 0, r);
      m.colorNode = mix(tslColor(0x4f8cff), tslColor(0xff9a3c).mul(1.2), hue).mul(beat).mul(power); m.opacityNode = fall.mul(fall).mul(flame);
      if (lie) { m.polygonOffset = true; m.polygonOffsetFactor = -3; m.polygonOffsetUnits = -3; }
      return { geo: lie ? new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2) : new THREE.PlaneGeometry(w, d), m };
    };
    const halo = light(0.75, 0.75, 1.1, false), pool = light(2.8, 3.6, 0.17, true);
    const put = (p: { geo: THREE.BufferGeometry; m: THREE.Material }, x: number, y: number, z: number, order: number, roll = 0) => { const mesh = new THREE.Mesh(p.geo, p.m); mesh.position.set(x, y, z); mesh.rotation.z = roll; mesh.renderOrder = order; this.flames.add(mesh); };
    this.exhausts.forEach((e, i) => { put(plume, e.x, e.y, e.z, 5, i * 2.1); put(core, e.x, e.y, e.z, 5, i * 2.1); put(halo, e.x, e.y, e.z - 0.06, 5); }); // rolled, so that two pipes never flicker alike
    put(pool, 0, 0.035, rear - 0.75, 2);
  }

  /** Soft contact shadow: cheap ambient occlusion under the floor. */
  private groundShadow() {
    const m = new THREE.MeshBasicNodeMaterial({ color: 0, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const d = uv().sub(0.5).abs().mul(2);
    m.opacityNode = smoothstep(1, 0.5, d.x).mul(smoothstep(1, 0.62, d.y)).mul(0.78);
    const s = new THREE.Mesh(new THREE.PlaneGeometry(2.9, 5.2).rotateX(-Math.PI / 2), m);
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
  /** A point of the machine, in place, to where its pose has put it. */
  posed(p: THREE.Vector3) { return this.frame === this.root ? p : p.applyMatrix4(this.frame.matrix); }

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
