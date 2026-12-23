import * as THREE from 'three/webgpu';
import { normalView, positionLocal, smoothstep, uniform } from 'three/tsl';
import type { PartyState } from '../../shared/party';
import type { CarView } from '../car/view';
import type { World } from '../world';
import { reflected } from '../world';
import type { Particles } from './particles';
import { RoadPaint } from './road-paint';
import { TrapsView } from './traps-view';

/** Colour of side 1 and side 2 in each mode that has sides, for the 3D view and the page alike. */
export const SIDE_COLOR: Record<string, [string, string]> = { cops: ['#4f9bff', '#ffb52e'], team: ['#ff7a2f', '#4f9bff'] };

const basic = (color: number, k = 1) => { const m = new THREE.MeshBasicNodeMaterial(); m.color = new THREE.Color(color).multiplyScalar(k); return m; };
interface Kit { root: THREE.Group; bar?: THREE.Group; red?: THREE.Mesh; blue?: THREE.Mesh; sack?: THREE.Group; strip?: THREE.Mesh }

/** What the party modes add to the picture: the bomb and its beam, light bars, loot sacks and team strips on the roofs,
 *  and the blast. A handful of small unlit meshes, no lights, so it costs the same next to nothing on every tier. Made only
 *  for a party mode, and before the race starts, so nothing compiles while driving. */
export class PartyFx {
  private kits = new Map<number, Kit>(); private bomb = new THREE.Group(); private glow = uniform(0); private spark = new THREE.Vector3();
  private beam: THREE.Mesh; private ring: THREE.Mesh; private ringAt = 9; private t = 0; private trash: { dispose(): void }[] = [];

  private road?: RoadPaint; private traps?: TrapsView;

  constructor(world: World, private views: CarView[], private party: PartyState, private fx: Particles) {
    const keep = <T extends { dispose(): void }>(x: T) => { this.trash.push(x); return x; }, mesh = (g: THREE.BufferGeometry, m: THREE.Material) => new THREE.Mesh(keep(g), keep(m));
    // --- Bomb: a cartoon one, big enough to read at speed. Dark iron that glows red from inside with each tick.
    const iron = keep(new THREE.MeshStandardNodeMaterial({ color: 0x1b1e24, roughness: 0.3, metalness: 0.1 })); iron.emissiveNode = (uniform(new THREE.Color(0xff2408)) as any).mul(this.glow).mul((normalView.z.oneMinus() as any).pow(1.6).mul(1.1).add(0.1));
    const dull = keep(new THREE.MeshStandardNodeMaterial({ color: 0x4a4f57, roughness: 0.6, metalness: 0.1 }));
    const ball = new THREE.Mesh(keep(new THREE.SphereGeometry(0.31, 20, 14)), iron), cap = new THREE.Mesh(keep(new THREE.CylinderGeometry(0.1, 0.12, 0.12, 12)), dull); cap.position.y = 0.33;
    const fuse = mesh(new THREE.TorusGeometry(0.14, 0.02, 6, 10, Math.PI * 0.75), basic(0xc9a878)); fuse.position.set(0.14, 0.38, 0);
    // A column of light above it, so the whole field can see where the bomb is.
    const shaft = keep(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false }));
    shaft.colorNode = (uniform(new THREE.Color(0xff3a14)) as any).mul(this.glow.mul(0.6).add(0.9)); shaft.opacityNode = (positionLocal.y.div(16).oneMinus() as any).pow(2).mul(0.34).mul(smoothstep(0, 2.2, positionLocal.y) as any);
    const tube = keep(new THREE.CylinderGeometry(0.16, 0.34, 16, 10, 1, true)); tube.translate(0, 8, 0); this.beam = new THREE.Mesh(tube, shaft); this.beam.position.y = 0.6; this.beam.renderOrder = 5;
    this.bomb.add(ball, cap, fuse, this.beam); this.bomb.visible = false; world.scene.add(this.bomb);
    const wave = keep(new THREE.MeshBasicNodeMaterial({ color: 0xffa050, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false }));
    this.ring = new THREE.Mesh(keep(new THREE.RingGeometry(0.82, 1, 40)), wave); this.ring.rotation.x = -Math.PI / 2; this.ring.visible = false; this.ring.renderOrder = 5; world.scene.add(this.ring);

    // --- On the roofs
    if (party.mode === 'cops' || party.mode === 'team') {
      const lamp = keep(new THREE.BoxGeometry(0.46, 0.11, 0.2)), foot = keep(new THREE.BoxGeometry(1, 0.045, 0.24)), dark = keep(basic(0x0c0e11)), sackCloth = keep(new THREE.MeshStandardNodeMaterial({ color: 0xb98a4e, roughness: 0.9, metalness: 0 })), rope = keep(basic(0x3b2712)), body = keep(new THREE.SphereGeometry(0.34, 14, 10)), neck = keep(new THREE.ConeGeometry(0.17, 0.26, 10)), tie = keep(new THREE.TorusGeometry(0.1, 0.03, 6, 12));
      for (const v of views) {
        const root = new THREE.Group(), kit: Kit = { root }; root.position.set(0, roof(v), -0.25); const boot = deck(v);
        if (party.mode === 'cops') {
          kit.bar = new THREE.Group(); const base = new THREE.Mesh(foot, dark), red = mesh(lamp, basic(0xff2030)), blue = mesh(lamp, basic(0x2060ff)); red.position.set(0.25, 0.07, 0); blue.position.set(-0.25, 0.07, 0);
          kit.bar.add(base, (kit.red = red), (kit.blue = blue)); kit.sack = new THREE.Group(); const b = new THREE.Mesh(body, sackCloth), n = new THREE.Mesh(neck, sackCloth), r = new THREE.Mesh(tie, rope);
          b.scale.set(1.15, 0.82, 1); b.position.y = 0.24; n.rotation.x = Math.PI; n.position.y = 0.6; r.rotation.x = Math.PI / 2; r.position.y = 0.5; kit.sack.add(b, n, r); kit.sack.scale.setScalar(0.8); kit.sack.position.set(0, boot.y - roof(v) - 0.04, boot.z + 0.25); root.add(kit.bar, kit.sack);
        } else {
          kit.strip = mesh(new THREE.BoxGeometry(0.95, 0.09, 0.2), basic(new THREE.Color(SIDE_COLOR.team[(party.cars.get(v.car.id)?.team || 1) - 1]).getHex(), 1.5)); kit.strip.position.y = 0.03; root.add(kit.strip);
        }
        v.model.chassis.add(root); if (world.reflects) reflected(root); this.kits.set(v.car.id, kit);
      }
    }
    if (party.mode === 'paint' && party.paint) this.road = new RoadPaint(world, party.paint);
    if (party.mode === 'bomb' || party.mode === 'knockout') this.traps = new TrapsView(world, party.traps);
    if (world.reflects) { reflected(this.bomb); reflected(this.ring); }
  }

  /** `left`: seconds on the fuse. `beat`: 1 at each tick of the bomb, fading to 0. */
  update(dt: number, left: number, beat: number, holder = this.party.holder, watched?: CarView, tick = 0) {
    this.t += dt; const { party } = this; this.road?.update(); this.traps?.update(dt, tick);
    for (const [id, k] of this.kits) {
      const side = party.cars.get(id)?.team ?? 0;
      if (k.bar && k.sack) {
        k.bar.visible = side === 1; k.sack.visible = side === 2;
        if (side === 1) {
          // Two quick flashes a side, like the real thing. Bright enough to bloom on the tiers that have it.
          const f = (this.t * 2.4 + id * 0.37) % 1, on = (a: number) => (f > a && f < a + 0.12) || (f > a + 0.2 && f < a + 0.32) ? 5 : 0.35;
          paint(k.red!, 0xff2030, on(0)); paint(k.blue!, 0x2060ff, on(0.5));
        }
      }
    }
    const v = holder >= 0 ? this.views.find((x) => x.car.id === holder) : undefined; this.bomb.visible = !!v && v.model.root.visible;
    if (v) {
      const hurry = left < 5 ? 1 - left / 5 : 0; this.glow.value = 0.04 + beat * (0.55 + hurry * 1.6); this.beam.visible = v !== watched; // the driver needs to see the road, not the beam
      const at = deck(v);
      this.bomb.position.set(0, at.y + 0.27, at.z); v.model.chassis.updateWorldMatrix(true, false); this.bomb.position.applyMatrix4(v.model.chassis.matrixWorld); this.bomb.rotation.y = this.t * 1.3; this.bomb.scale.setScalar(1 + beat * (0.06 + hurry * 0.2));
      const w = v.car.body.linvel(), s = this.spark.set(0.27, 0.46, 0).applyAxisAngle(UP, this.bomb.rotation.y).add(this.bomb.position);
      if (Math.random() < dt * (22 + hurry * 40)) this.fx.ember(s.x, s.y, s.z, w.x, w.y + 1, w.z);
    }
    if (this.ring.visible) { this.ringAt += dt; const f = this.ringAt / 0.7; this.ring.scale.setScalar(1 + 15 * (1 - (1 - Math.min(1, f)) ** 3)); (this.ring.material as THREE.MeshBasicNodeMaterial).opacity = Math.max(0, 1 - f) * 0.9; if (f >= 1) this.ring.visible = false; }
  }
  blast(v: CarView) {
    const w = v.car.body.linvel(); this.fx.blast(v.pos.x, v.pos.y, v.pos.z, w.x, w.z);
    this.ring.position.set(v.pos.x, v.pos.y - 0.1, v.pos.z); this.ringAt = 0; this.ring.visible = true;
  }
  dispose() { this.road?.dispose(); this.traps?.dispose(); this.bomb.removeFromParent(); this.ring.removeFromParent(); for (const k of this.kits.values()) k.root.removeFromParent(); for (const x of this.trash) x.dispose(); }
}
const UP = new THREE.Vector3(0, 1, 0);
const paint = (m: THREE.Mesh, c: number, k: number) => (m.material as THREE.MeshBasicNodeMaterial).color.set(c).multiplyScalar(k);

const roofs = new WeakMap<CarView, number>(), decks = new WeakMap<CarView, { y: number; z: number }>();
/** Height of the bodywork at some points along the car's middle, measured on the model itself: cars here run from an F1 car
 *  to a pickup. */
function tops(v: CarView, at: number[]): number[] {
  const { root } = v.model, was = root.position.clone(), turn = root.quaternion.clone(); root.position.set(0, 0, 0); root.quaternion.identity(); root.updateMatrixWorld(true);
  const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0)); ray.camera = new THREE.PerspectiveCamera(); ray.layers.enableAll();
  const out = at.map((z) => { let y = 0; ray.ray.origin.set(0.02, 4, z); for (const h of ray.intersectObject(root, true)) if (h.point.y < 3 && h.point.y > y) y = h.point.y; return y; });
  root.position.copy(was); root.quaternion.copy(turn); root.updateMatrixWorld(true); return out;
}
/** Over the seats. */
function roof(v: CarView): number { let y = roofs.get(v); if (y === undefined) { y = Math.max(...tops(v, [-0.05, -0.25, -0.45])); y = y > 0.5 ? y + 0.03 : 1.2; roofs.set(v, y); } return y; }
/** On the boot, in front of any wing: behind the roof, so that what stands there never hides the road from the driver. */
function deck(v: CarView): { y: number; z: number } {
  let d = decks.get(v); if (d) return d;
  const at = [-1.25, -1.4, -1.55], y = tops(v, at), k = y.indexOf(Math.min(...y.map((n) => (n > 0.35 ? n : 9)))); d = k < 0 ? { y: 0.95, z: -1.4 } : { y: y[k], z: at[k] }; decks.set(v, d); return d;
}
