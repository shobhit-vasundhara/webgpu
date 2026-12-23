import * as THREE from 'three/webgpu';
import { attribute, float, smoothstep, texture, vec2 } from 'three/tsl';
import { LANES, paintColor, type PaintMap } from '../../shared/paint';
import { grain } from '../render/noise';
import type { World } from '../world';
import { sweep } from '../world/sweep';

/** The painted road of a drift painting: one thin skin over the asphalt, coloured from a small picture with one pixel per
 *  piece of road. Pixels are blended and the edge is then cut with noise, so squares on the map look like poured paint. */
export class RoadPaint {
  readonly group = new THREE.Group(); private pic: THREE.DataTexture; private data: Uint8Array; private rgb: number[][]; private mat: THREE.MeshStandardNodeMaterial;
  constructor(world: World, private map: PaintMap) {
    const { track } = world, hw = track.def.halfWidth; this.data = new Uint8Array(map.rows * LANES * 4);
    this.rgb = Array.from({ length: 17 }, (_, i) => { const c = new THREE.Color(paintColor(Math.max(0, i - 1))); return [c.r * 255, c.g * 255, c.b * 255]; });
    this.pic = new THREE.DataTexture(this.data, map.rows, LANES, THREE.RGBAFormat); this.pic.magFilter = this.pic.minFilter = THREE.LinearFilter; this.pic.wrapS = THREE.RepeatWrapping; this.pic.needsUpdate = true;
    const m = (this.mat = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    const r: any = attribute('road', 'vec2'), wob: any = grain(r.mul(vec2(0.55, 0.9))), fine: any = grain(r.mul(vec2(2.6, 3.4)));
    const at = vec2(r.x.div(track.length).add(wob.mul(0.42 / map.rows)), r.y.add(hw).div(hw * 2).add(wob.mul(0.3 / LANES))), t: any = texture(this.pic, at), edge: any = smoothstep(0.34, 0.5, t.a.add(fine.mul(0.16)));
    // Colours were stored with their coverage, so that a stripe does not darken toward its edge.
    const c: any = t.rgb.div(t.a.max(0.02)).clamp(0, 1); m.colorNode = c.mul(fine.mul(0.1).add(0.9)); m.opacityNode = edge.mul(0.9);
    m.roughnessNode = float(0.34).add(fine.mul(0.12)); m.emissiveNode = c.mul(world.look.night ? 0.5 : 0.16);
    const n = Math.max(6, Math.round(track.count / 120));
    for (let i = 0; i < n; i++) { const g = sweep(track, Math.round((i / n) * track.count), Math.round(((i + 1) / n) * track.count), () => [[hw, 0.014, hw], [0, 0.014, 0], [-hw, 0.014, -hw]]), x = new THREE.Mesh(g, m); x.receiveShadow = true; x.matrixAutoUpdate = false; this.group.add(x); }
    world.scene.add(this.group); this.all();
  }
  private put(cell: number, owner: number) { const row = Math.floor(cell / LANES), i = ((cell % LANES) * this.map.rows + row) * 4, c = this.rgb[owner]; this.data[i] = owner ? c[0] : 0; this.data[i + 1] = owner ? c[1] : 0; this.data[i + 2] = owner ? c[2] : 0; this.data[i + 3] = owner ? 255 : 0; }
  private all() { this.map.cells.forEach((o, i) => { if (o) this.put(i, o); }); this.pic.needsUpdate = true; }
  update() {
    const b = this.map.take(); if (!b) return; const v = new DataView(b.buffer);
    for (let i = 0; i < b.byteLength; i += 3) this.put(v.getUint16(i), v.getUint8(i + 2)); this.pic.needsUpdate = true;
  }
  dispose() { this.group.removeFromParent(); for (const x of this.group.children) (x as THREE.Mesh).geometry.dispose(); this.mat.dispose(); this.pic.dispose(); }
}
