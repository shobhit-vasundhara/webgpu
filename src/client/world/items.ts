import * as THREE from 'three/webgpu';
import { abs, attribute, float, floor, fract, hash, instanceIndex, max, min, mix, positionLocal, positionWorld, smoothstep, step, time, uv, vec3, sin, cos } from 'three/tsl';
import { grain } from '../render/noise';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RAMP } from '../../shared/items';
import type { Track } from '../../shared/track';
import { instances } from './structures';

/** Boost pads, nitro canisters and kickers, drawn from the same list the simulation uses. */
export class ItemsView {
  readonly group = new THREE.Group(); private pads: THREE.Object3D; private cans: THREE.InstancedMesh[] = []; private home: THREE.Matrix4[] = []; private groups: number[] = []; private back = new Map<number, number>(); private t = 0;
  constructor(track: Track, night: boolean) {
    const at = (s: number, lat: number, lift: number) => { const { pos, rot } = track.pose(s, lat, lift); return new THREE.Matrix4().compose(new THREE.Vector3(pos.x, pos.y, pos.z), new THREE.Quaternion(rot.x, rot.y, rot.z, rot.w), new THREE.Vector3(1, 1, 1)); };
    const glow = night ? 1 : 1.9;
    // Pads: a steel tread plate set into the road, hazard paint round the edge and recessed LED chevrons that
    // chase forward one row at a time, like approach lights. Lit like the road, so only the LEDs glow.
    const pad = new THREE.MeshStandardNodeMaterial({ polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), u = uv(), x = abs(u.x.sub(0.5)).mul(2);
    const wp = positionWorld.xz, grime = grain(wp.mul(0.9)).mul(0.5).add(0.5);
    // Diamond tread: two crossing sets of short raised bars.
    const bar = (k: number) => smoothstep(0.32, 0.12, abs(fract(wp.x.mul(2.6).add(wp.y.mul(2.6 * k))).sub(0.5))).mul(smoothstep(0.3, 0.1, abs(fract(wp.x.mul(2.6 * k).sub(wp.y.mul(2.6))).sub(0.5))));
    const tread = max(bar(1), bar(-1));
    const end = min(u.y, float(1).sub(u.y)), border = max(smoothstep(0.86, 0.875, x), smoothstep(0.05, 0.04, end));
    const hazard = step(0.5, fract(u.x.mul(4.2).add(u.y.mul(7.5)).mul(0.9)));
    const N = 4, row = u.y.mul(N).add(x.mul(0.9)), id = floor(row), cell = fract(row);
    const inside = smoothstep(0.78, 0.74, x).mul(step(0.09, u.y)).mul(step(u.y, 0.92));
    const line = smoothstep(0.24, 0.17, abs(cell.sub(0.5))).mul(inside), dots = smoothstep(0.46, 0.3, abs(fract(u.x.mul(14)).sub(0.5)));
    const phase = fract(time.mul(1.5).sub(id.div(N))), chase = float(1).sub(phase).pow(3);
    const steel = vec3(0.16, 0.17, 0.18).mul(tread.mul(0.5).add(0.75)).mul(grime.mul(0.35).add(0.75));
    const paint = mix(vec3(0.02), vec3(0.95, 0.66, 0.03), hazard).mul(grime.mul(0.3).add(0.7));
    const lens = vec3(0.35, 0.12, 0.02);
    pad.colorNode = mix(mix(steel, paint, border), lens, line);
    pad.metalnessNode = mix(float(0.75), float(0.1), max(border, line)); pad.roughnessNode = mix(mix(mix(float(0.5), float(0.36), tread), float(0.55), border), float(0.7), line);
    // Saturated amber that stays amber after tone mapping; the lit row runs brighter, never white.
    pad.emissiveNode = mix(vec3(1, 0.22, 0.01), vec3(1, 0.5, 0.06), chase).mul(line).mul(mix(float(1), dots, 0.25)).mul(chase.mul(1.6).add(0.7)).mul(night ? 1.1 : 2.2);
    const pg = new THREE.PlaneGeometry(4.2, 7.5).rotateX(-Math.PI / 2).rotateY(Math.PI);
    this.pads = instances(pg, pad, track.items.filter((i) => i.kind === 'pad').map((i) => at(i.s, i.lat, 0.03)), false); this.pads.receiveShadow = true; this.group.add(this.pads);
    // Canisters: pressure bottle with collars and valve, turning above the road.
    const parts = ([[new THREE.CapsuleGeometry(0.24, 0.5, 6, 18), 1], [new THREE.TorusGeometry(0.25, 0.035, 8, 22).rotateX(Math.PI / 2).translate(0, 0.2, 0), 0], [new THREE.TorusGeometry(0.25, 0.035, 8, 22).rotateX(Math.PI / 2).translate(0, -0.2, 0), 0], [new THREE.CylinderGeometry(0.07, 0.1, 0.2, 12).translate(0, 0.56, 0), 0], [new THREE.TorusGeometry(0.1, 0.025, 6, 14).translate(0, 0.7, 0), 0]] as [THREE.BufferGeometry, number][])
      .map(([g, k]) => g.setAttribute('body', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count).fill(k), 1)));
    const can = new THREE.MeshStandardNodeMaterial({ metalness: 0.7, roughness: 0.25 }), body: any = attribute('body', 'float'), a = time.mul(2.2).add(hash(instanceIndex).mul(6.28)), c = cos(a), s = sin(a), turn = (v: any) => vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s)));
    const tilt = (v: any) => vec3(v.x.mul(0.94).sub(v.y.mul(0.34)), v.x.mul(0.34).add(v.y.mul(0.94)), v.z);
    can.positionNode = turn(tilt(positionLocal)).add(vec3(0, sin(a.mul(1.3)).mul(0.07), 0));
    can.colorNode = mix(vec3(0.75, 0.78, 0.8), vec3(0.02, 0.3, 0.95), body); can.emissiveNode = vec3(0.03, 0.42, 1.3).mul(body).mul(glow);
    const halo = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }), d = uv().sub(0.5).length().mul(2);
    halo.colorNode = vec3(0.1, 0.55, 1.4).mul(glow); halo.opacityNode = smoothstep(1, 0.75, d).mul(smoothstep(0.55, 0.8, d)).mul(0.8).add(smoothstep(1, 0, d).mul(0.22)).mul(float(1));
    const list = track.items.filter((i) => i.kind === 'nitro'); this.home = list.map((i) => at(i.s, i.lat, 0)); this.groups = list.map((i) => i.group);
    this.cans = [instances(mergeGeometries(parts.map((p) => p.toNonIndexed()))!.translate(0, 0.95, 0), can, this.home, false), instances(new THREE.PlaneGeometry(2.1, 2.1).rotateX(-Math.PI / 2).translate(0, 0.05, 0), halo, this.home, false)];
    this.group.add(...this.cans);
    // Kickers: curved deck on a solid wedge.
    const deck = new THREE.MeshStandardNodeMaterial({ roughness: 0.55, metalness: 0.3, side: THREE.DoubleSide }), v = uv(), stripe = smoothstep(0.46, 0.54, abs(fract(v.y.mul(4).add(abs(v.x.sub(0.5)).mul(1.4)).sub(time.mul(0.9))).sub(0.5)).mul(2)), rim = smoothstep(0.94, 0.96, abs(v.x.sub(0.5)).mul(2));
    deck.colorNode = mix(vec3(0.03, 0.035, 0.04), vec3(0.9, 0.75, 0.05), stripe.mul(0.8)); deck.emissiveNode = vec3(1, 0.72, 0.05).mul(stripe.mul(0.45).add(rim.mul(1.8))).mul(glow * 0.8);
    const side = new THREE.MeshStandardNodeMaterial({ color: 0x15181c, roughness: 0.5, metalness: 0.4, side: THREE.DoubleSide });
    for (const it of track.items) if (it.kind === 'ramp') {
      const n = 14, pos: number[] = [], uvs: number[] = [], idx: number[] = [], sp: number[] = [], si: number[] = [];
      for (let i = 0; i <= n; i++) for (const [e, w] of [[0, RAMP.half], [1, -RAMP.half]]) { const f = i / n, p = track.pose(it.s + f * RAMP.length, it.lat + w, 0.02 + RAMP.height * f * f).pos, q = track.pose(it.s + f * RAMP.length, it.lat + w, -0.1).pos; pos.push(p.x, p.y, p.z); uvs.push(e, f); sp.push(p.x, p.y, p.z, q.x, q.y, q.z); }
      for (let i = 0; i < n; i++) { const b = i * 2; idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); for (const e of [0, 2]) { const k = i * 4 + e; si.push(k, k + 1, k + 4, k + 1, k + 5, k + 4); } }
      si.push(n * 4, n * 4 + 1, n * 4 + 2, n * 4 + 1, n * 4 + 3, n * 4 + 2);
      const mk = (a: number[], i: number[], m: THREE.Material, t?: number[]) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(a, 3)); if (t) g.setAttribute('uv', new THREE.Float32BufferAttribute(t, 2)); g.setIndex(i); g.computeVertexNormals(); const o = new THREE.Mesh(g, m); o.castShadow = true; this.group.add(o); };
      mk(pos, idx, deck, uvs); mk(sp, si, side);
    }
  }
  /** Hides a row after the local driver took it. */
  take(group: number) { if (this.groups.includes(group)) { this.back.set(group, this.t + 4); this.show(group, false); } }
  update(dt: number) { this.t += dt; for (const [g, t] of this.back) if (this.t > t) { this.back.delete(g); this.show(g, true); } }
  reset() { for (const g of this.back.keys()) this.show(g, true); this.back.clear(); }
  /** A room that races without pickups shows none. Ramps are road, so they stay. */
  setPickups(on: boolean) { this.pads.visible = on; for (const m of this.cans) m.visible = on; }
  private show(group: number, on: boolean) { const zero = new THREE.Matrix4().makeScale(0, 0, 0); this.groups.forEach((g, i) => { if (g === group) for (const m of this.cans) m.setMatrixAt(i, on ? this.home[i] : zero); }); for (const m of this.cans) m.instanceMatrix.needsUpdate = true; }
}
