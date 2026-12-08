import * as THREE from 'three/webgpu';
import { uniform, vec3, float, mix, normalView, positionViewDirection, positionLocal, mx_noise_float, pow, smoothstep, uv, time, sin, normalize, normalWorldGeometry, positionWorld, cameraPosition, reflect, fract, color as tslColor } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BODY, getCar, PAINTS, type CarSpec } from '../../shared/cars';
import type { Assets } from '../render/assets';

const WHEELS = ['WheelFrontL', 'WheelFrontR', 'WheelRearL', 'WheelRearR'];

/** The visible car: three levels of detail, live wheels, lights and exhaust. Origin is on the ground between the wheels. */
export class CarModel {
  readonly root = new THREE.Group();
  readonly chassis = new THREE.Group();
  private lod = new THREE.LOD();
  private hubs: THREE.Group[] = [];
  private spins: THREE.Object3D[][] = [[], [], [], []];
  readonly sky = uniform(1);
  private paintColor = uniform(new THREE.Color());
  private brake = uniform(0); private head = uniform(1); private flame = uniform(0);
  private flames = new THREE.Group();
  private shadow: THREE.Mesh;
  private materials = new Map<string, THREE.Material>();

  static async create(assets: Assets, carId: string, paint: string) {
    const lods = await Promise.all([0, 1, 2].map((i) => assets.model(`/assets/car/lod${i}.glb`)));
    return new CarModel(lods.map((l) => l.scene), getCar(carId), paint);
  }

  private constructor(sources: THREE.Group[], spec: CarSpec, paint: string) {
    for (let i = 0; i < 4; i++) { const h = new THREE.Group(); this.hubs.push(h); this.root.add(h); }
    const wheelLods = this.hubs.map((h) => { const l = new THREE.LOD(); h.add(l); return l; });
    sources.forEach((src, level) => {
      const dist = [0, 16, 60][level], body = new THREE.Group(), clone = src.clone(true);
      const parts = [...clone.children];
      for (const part of parts) {
        this.dress(part);
        const w = WHEELS.findIndex((n) => part.name.startsWith(n));
        if (w < 0) { body.add(part); continue; }
        part.position.set(0, 0, 0);
        let lv = wheelLods[w].levels[level]?.object;
        if (!lv) { lv = new THREE.Group(); wheelLods[w].addLevel(lv, dist, 0.1); }
        lv.add(part);
        if (part.name.includes('_spin')) this.spins[w].push(part);
      }
      this.lod.addLevel(body, dist, 0.1);
    });
    this.chassis.add(this.lod, kit(spec, this.carbon()));
    this.root.add(this.chassis, shadowProxy(sources[2]));
    this.flames.add(...[-0.34, 0.34].map((x) => { const f = this.flameMesh(); f.position.set(x, 0.36, -1.9); return f; }));
    this.chassis.add(this.flames);
    this.shadow = this.groundShadow(); this.root.add(this.shadow);
    this.setPaint(paint);
  }

  setPaint(id: string) { this.paintColor.value.setHex((PAINTS.find((p) => p.id === id) ?? PAINTS[0]).color); }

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
    const m = new THREE.MeshPhysicalNodeMaterial({ color: 0x0d0e10, roughness: 0.42, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08, side: THREE.DoubleSide });
    m.emissiveNode = this.lampGlow(vec3(0.02));
    m.aoNode = this.sky; return m;
  }

  /** Replaces glTF materials with shared per-car game materials. */
  private dress(o: THREE.Object3D) {
    o.traverse((c) => {
      const m = c as THREE.Mesh; if (!m.isMesh) return;
      const s = m.material as THREE.MeshPhysicalMaterial;
      m.castShadow = false; m.receiveShadow = true;
      const key = s.name + s.uuid;
      let x = this.materials.get(key);
      if (!x) this.materials.set(key, (x = this.material(s)));
      m.material = x;
      if (s.name === 'Glass') m.renderOrder = 2;
    });
  }

  private material(s: THREE.MeshPhysicalMaterial): THREE.Material {
    const base = { color: s.color, map: s.map, normalMap: s.normalMap, roughness: s.roughness, metalness: s.metalness, roughnessMap: s.roughnessMap, metalnessMap: s.metalnessMap };
    if (s.name.startsWith('Paint 1')) {
      const m = new THREE.MeshPhysicalNodeMaterial({ clearcoat: 1, clearcoatRoughness: 0.025, metalness: 0.62 });
      const facing = normalView.dot(positionViewDirection).clamp(0, 1);
      // Metallic flake: tiny tilts of the base-coat normal, under a smooth clear coat.
      const f = positionLocal.mul(420), flake = vec3(mx_noise_float(f), mx_noise_float(f.add(17)), mx_noise_float(f.add(41)));
      m.normalNode = normalize(normalView.add(flake.mul(0.1)));
      m.clearcoatNormalNode = normalView;
      m.colorNode = mix(this.paintColor.mul(0.42), this.paintColor.mul(1.15), pow(facing, float(1.4)));
      m.roughnessNode = float(0.36);
      m.emissiveNode = this.lampGlow(this.paintColor.mul(1.4));
      m.aoNode = this.sky; return m;
    }
    if (s.name.startsWith('Paint 2')) return this.carbon();
    if (s.name === 'Glass') {
      const m = new THREE.MeshPhysicalNodeMaterial({ color: 0x05070a, roughness: 0.03, metalness: 0, transparent: true, depthWrite: false, specularIntensity: 1 });
      const fres = pow(float(1).sub(normalView.dot(positionViewDirection).abs()), float(3));
      m.opacityNode = mix(float(0.62), float(0.96), fres); m.emissiveNode = this.lampGlow(vec3(0.01)); m.aoNode = this.sky; return m;
    }
    const m = new THREE.MeshStandardNodeMaterial({ ...base, name: s.name });
    m.aoNode = this.sky;
    m.emissiveNode = this.lampGlow(vec3(s.color.r, s.color.g, s.color.b), s.name.startsWith('Tire') ? 0 : 0.15);
    if (s.name === 'Brakelight') m.emissiveNode = vec3(1, 0.02, 0.01).mul(this.brake.mul(9).add(1.6));
    else if (s.name === 'Headlight') m.emissiveNode = vec3(0.85, 0.93, 1).mul(this.head.mul(9));
    else if (s.name === 'Signallight') m.emissiveNode = vec3(1, 0.05, 0.01).mul(this.brake.mul(3).add(0.5));
    else if (s.name.startsWith('Tire')) { m.roughness = 0.82; m.color.multiplyScalar(0.75); }
    else if (s.name === 'Rim2') { m.color.setHex(0x9a9da2); m.roughness = 0.22; }
    else if (s.name === 'Rim1') { m.color.setHex(0x17181a); m.metalness = 0.6; m.roughness = 0.35; }
    return m;
  }

  private flameMesh() {
    const g = new THREE.ConeGeometry(0.062, 0.8, 14, 8, true).translate(0, 0.4, 0).rotateX(-Math.PI / 2);
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
    const l = uv().y, n = mx_noise_float(vec3(uv().x.mul(6), l.mul(4).add(time.mul(18)), time.mul(3)));
    const a = smoothstep(1.0, 0.15, l.add(n.mul(0.35))).mul(this.flame);
    m.colorNode = mix(tslColor(0x9fd8ff).mul(3.2), tslColor(0x2347ff).mul(2.2), smoothstep(0.05, 0.55, l)).mul(sin(time.mul(70)).mul(0.12).add(0.9));
    m.opacityNode = a;
    const mesh = new THREE.Mesh(g, m); mesh.renderOrder = 5; return mesh;
  }

  /** Soft contact shadow: cheap ambient occlusion under the floor. */
  private groundShadow() {
    const m = new THREE.MeshBasicNodeMaterial({ color: 0, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const d = uv().sub(0.5).abs().mul(2);
    m.opacityNode = smoothstep(1, 0.5, d.x).mul(smoothstep(1, 0.62, d.y)).mul(0.78);
    const s = new THREE.Mesh(new THREE.PlaneGeometry(2.9, 5.2).rotateX(-Math.PI / 2), m);
    s.position.set(0, 0.025, 0.2); s.renderOrder = 1; return s;
  }

  setState(o: { steer: number; compression: ArrayLike<number>; spin: ArrayLike<number>; brake: number; boost: number; lights: number; airborne: number }) {
    for (let i = 0; i < 4; i++) {
      const front = i < 2, left = i % 2 === 0;
      this.hubs[i].position.set(left ? BODY.wheelX : -BODY.wheelX, BODY.wheelRadius + Math.max(-0.09, Math.min(0.11, o.compression[i])), front ? BODY.frontZ : BODY.rearZ);
      this.hubs[i].rotation.y = front ? o.steer : 0;
      for (const s of this.spins[i]) s.rotation.x = o.spin[i];
    }
    this.brake.value = o.brake; this.flame.value = o.boost; this.flames.visible = o.boost > 0.02; this.head.value = o.lights;
    this.flames.scale.z = 0.6 + o.boost * 0.6;
    this.shadow.visible = o.airborne < 0.12;
  }

  dispose() { this.materials.forEach((m) => m.dispose()); this.root.removeFromParent(); }
}

/** One merged low-detail mesh casts the shadow for every level of detail: a single draw per cascade. */
let proxyGeo: THREE.BufferGeometry | undefined;
const proxyMat = new THREE.MeshBasicNodeMaterial({ colorWrite: false, depthWrite: false });
function shadowProxy(src: THREE.Group) {
  if (!proxyGeo) {
    src.updateMatrixWorld(true);
    const parts: THREE.BufferGeometry[] = [];
    src.traverse((o) => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      const p = m.geometry.getAttribute('position'), a = new Float32Array(p.count * 3), v = new THREE.Vector3();
      for (let i = 0; i < p.count; i++) v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld).toArray(a, i * 3);
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(a, 3)); g.setIndex([...m.geometry.getIndex()!.array]); parts.push(g);
    });
    proxyGeo = mergeGeometries(parts)!;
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
