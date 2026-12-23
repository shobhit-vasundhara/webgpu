import { SpotLight } from 'three/webgpu';
import { getCar } from '../../shared/cars';
import type { SimCar } from '../../shared/sim';
import { CarModel } from '../car/model';
import { CarView } from '../car/view';
import { Particles } from '../fx/particles';
import { Wind } from '../fx/wind';
import { Skids } from '../fx/skids';
import type { Assets } from '../render/assets';
import type { Engine } from '../render/engine';
import { extras } from '../render/extras';
import { buildWorld, reflected, type World } from '../world';
import { ChaseCamera } from './camera';
import { PartyFx } from '../fx/party-fx';
import { Replay } from './replay';
import type { GhostLap } from '../../shared/ghost';
import { GhostCar, LapRecorder } from './laps';
import type { Session } from './session';
import type { Settings } from './settings';

/** Everything visible in a race. Reads the session, never changes the simulation. */
export class RaceView {
  readonly camera = new ChaseCamera();
  readonly views: CarView[] = [];
  private lamp?: SpotLight;
  private fx: Particles; private skids = new Skids();

  static async create(engine: Engine, assets: Assets, session: Session, settings: Settings, cached?: World, customCar?: File | null, ghost?: GhostLap) {
    const world = cached ?? (await buildWorld(session.sim.track, engine.renderer, assets, engine.quality));
    const models = await Promise.all(session.racers.map((r) => (customCar && r.id === session.localId ? CarModel.createCustom(customCar, getCar(r.car), r.paint) : CarModel.create(assets, r.car, r.paint, r.id === session.localId))));
    const v = new RaceView(engine, world, session, settings);
    session.sim.cars.forEach((c) => {
      const i = session.racers.findIndex((r) => r.id === c.id);
      if (world.reflects) reflected(models[i].root);
      if (world.scene.environmentNode) models[i].mirror(world.scene);
      if (c.id === session.localId) models[i].hero();
      world.scene.add(models[i].root); v.views.push(new CarView(c, models[i]));
    });
    if (session.party) v.party = new PartyFx(world, v.views, session.party, v.fx);
    v.laps = new LapRecorder(session.sim, session.sim.cars.find((c) => c.id === session.localId)!); if (ghost) v.ghost = await GhostCar.create(assets, ghost, session.sim, world.scene);
    session.onTick = () => { for (const x of v.views) x.capture(); v.laps.tick(); };
    session.onRebase = () => { for (const x of v.views) x.rebase(); };
    return v;
  }
  /** Keeps the best lap driven, to send to a friend, and the lap being raced against, if any. */
  laps!: LapRecorder; ghost?: GhostCar;
  /** Party modes only: the bomb, light bars and so on. */
  party?: PartyFx;
  /** Keeps the last seconds of the race and plays back the finish. */
  readonly replay = new Replay(this);
  /** The car the camera follows; the local one unless a player who is out watches somebody else. */
  private watching?: CarView;
  get watched() { return this.watching ?? this.local; }
  watch(v?: CarView) { if (v === this.watching) return; this.watching = v === this.local ? undefined : v; this.camera.snap(); }
  /** Out of a party game for a moment already: no longer shown to anyone. */
  gone(c: SimCar) { const out = c.benched ? this.session.party?.cars.get(c.id)?.out : 0; return !!out && this.session.sim.tick - out > 100; }
  private wind = new Wind();
  private constructor(readonly engine: Engine, readonly world: World, readonly session: Session, private settings: Settings) {
    this.fx = new Particles(engine.quality.particles, world.look.night ? 0.28 : 0.85);
    world.scene.add(this.fx.group, this.skids.mesh, this.wind.mesh);
    if (world.look.night) { this.lamp = new SpotLight(0xe8efff, 1250, 130, 0.56, 0.8, 1.65); world.scene.add(this.lamp, this.lamp.target); if (world.reflects) reflected(this.lamp); }
    engine.renderer.toneMappingExposure = extras.on?.exposure(world.look.exposure, world.look.night) ?? world.look.exposure;
  }
  get local() { return this.views.find((v) => v.car.id === this.session.localId)!; }

  /** The local car's spin caught a rival: sparks between the two and a jolt of the view. */
  knock(id: number) {
    const a = this.local, b = this.views.find((v) => v.car.id === id); if (!b) return;
    const v = b.car.body.linvel(); for (let i = 0; i < 24; i++) this.fx.spark((a.pos.x + b.pos.x) / 2, (a.pos.y + b.pos.y) / 2, (a.pos.z + b.pos.z) / 2, v.x, v.y, v.z);
    this.camera.bump(0.6);
  }
  /** A bump that counted, in a party mode. */
  sparks(b: CarView) { const v = b.car.body.linvel(); for (let i = 0; i < 26; i++) this.fx.spark(b.pos.x, b.pos.y + 0.2, b.pos.z, v.x, v.y, v.z); if (b === this.local) this.camera.bump(0.8); }
  update(dt: number, lookBack: boolean) {
    const me = this.watched, cam = this.engine.camera, { fx } = this.engine;
    for (const v of this.views) { const on = (v.model.root.visible = v.car.active && !this.gone(v.car)); if (on) v.update(dt, this.session.alpha, this.session.offset?.(v.car), this.world, this.fx, this.skids, v === me || v.pos.distanceToSquared(me.pos) < 120 ** 2); }
    this.ghost?.update(dt, this.local.car, this.session.alpha);
    if (this.lamp) { this.lamp.position.set(0, 0.35, 2.3).applyQuaternion(me.rot).add(me.pos); this.lamp.target.position.set(0, -0.6, 24).applyQuaternion(me.rot).add(me.pos); this.lamp.target.updateMatrixWorld(); }
    this.fx.update(this.replay.playing ? dt * 0.3 : dt);
    const vel = me.car.body.linvel();
    this.camera.shakeScale = this.settings.shake;
    this.camera.update(cam, me.pos, me.rot, me.car.tel, vel, me.boost, lookBack, dt, me.punch);
    this.wind.update(dt, this.settings.speedBlur && !lookBack ? me.boost * Math.min(1, me.car.tel.speed / 40) : 0, Math.max(0, me.car.tel.speed));
    fx.speedBlur.value = this.settings.speedBlur ? me.boost * 0.3 + me.punch * 0.3 : 0; // only on nitro: blur at plain speed made the race look worse than the menu
    fx.nitro.value = me.boost + me.punch * 0.8;
    this.replay.record(); if (this.replay.playing) this.replay.play(dt, cam);
    this.world.update(cam, this.replay.playing ? this.replay.focus : me.pos);
    for (const v of this.views) v.car.tel.impact = 0;
  }
  dispose(keepWorld = false) {
    this.party?.dispose(); this.ghost?.dispose();
    for (const v of this.views) v.model.dispose();
    this.lamp?.target.removeFromParent(); this.lamp?.removeFromParent(); this.lamp?.dispose();
    this.fx.dispose(); this.skids.dispose(); this.wind.dispose();
    if (!keepWorld) this.world.dispose();
  }
}
