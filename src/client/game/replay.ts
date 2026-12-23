import * as THREE from 'three/webgpu';
import { DT } from '../../shared/constants';
import { clamp } from '../../shared/math';
import type { RaceView } from './race-view';

/** Seconds kept before and after the moment, and the pace of the slow part. */
const BEFORE = 2.8, AFTER = 1.1, SLOW = 0.2, FREEZE = 1.5;
interface Shot { t: number; /** Who has the bomb, -1 for nobody. */ holder: number; p: Float32Array }
export interface Moment {
  /** Race time of the moment, seconds since the start of the simulation. */
  at: number;
  kind: 'finish' | 'party';
  /** Cars it is about, by id: first and second over the line, or the one who was caught or blown up. */
  cars: number[];
  /** Seconds between the first two over the line. */
  gap: number;
}

/** Watches every race and keeps the poses of the few seconds around its deciding moment, then plays them back in slow motion
 *  over the running game. The simulation is never touched: a replay only decides where cars and camera are drawn. */
export class Replay {
  private shots: Shot[] = []; private spare: Shot[] = []; private closed = false; private clock = 0; private held = 0; private side = 1; private lane = 0;
  moment?: Moment; playing = false; holder = -1; readonly focus = new THREE.Vector3();
  /** Called as the picture freezes on the line, and when the replay is over. */
  onFreeze?: () => void; onEnd?: () => void;
  private was = new Map<number, THREE.Vector3>(); private a = new THREE.Vector3(); private b = new THREE.Vector3(); private q = new THREE.Quaternion(); private r = new THREE.Quaternion(); private eye = new THREE.Vector3();
  constructor(private view: RaceView) {}

  get ready() { return !!this.moment && this.closed && this.shots.length > 20; }
  /** Call once a frame, after the cars were placed. */
  record() {
    if (this.closed || this.playing) return;
    const { session, views } = this.view, { sim, party } = session; if (views.length < 2 || !(sim.tick > sim.startTick)) return;
    const t = (sim.tick + session.alpha) * DT, last = this.shots.at(-1); if (last && t < last.t + 0.007) return;
    const shot = this.spare.pop() ?? { t: 0, holder: -1, p: new Float32Array(views.length * 8) }; shot.t = t; shot.holder = party?.holder ?? -1;
    views.forEach((v, i) => shot.p.set([v.pos.x, v.pos.y, v.pos.z, v.rot.x, v.rot.y, v.rot.z, v.rot.w, +v.model.root.visible], i * 8)); this.shots.push(shot);
    const line = sim.cars.filter((c) => c.progress.finish).sort((x, y) => x.progress.finish - y.progress.finish);
    if (!this.moment && party?.over && party.mode !== 'team' && party.mode !== 'paint' && party.mode !== 'mission') {
      const lost = [...party.cars].filter(([, p]) => p.out).sort((x, y) => y[1].out - x[1].out)[0], win = [...party.cars].find(([, p]) => !p.out);
      const who = party.mode === 'cops' && party.won === 2 ? [...party.cars].find(([, p]) => p.team === 2) : lost; this.moment = { at: party.over * DT, kind: 'party', cars: [who?.[0] ?? 0, win?.[0] ?? 0], gap: 0 };
    } else if (line[0] && (!this.moment || this.moment.kind === 'finish')) {
      this.moment = { at: (sim.startTick + line[0].progress.finish) * DT, kind: 'finish', cars: line.slice(0, 2).map((c) => c.id), gap: line[1] ? (line[1].progress.finish - line[0].progress.finish) * DT : 0 };
    }
    const from = (this.moment ? this.moment.at : t) - BEFORE;
    while (this.shots.length > 2 && this.shots[1].t < from) this.spare.push(this.shots.shift()!);
    if (this.moment && t > this.moment.at + AFTER) { this.closed = true; this.spare = []; }
  }

  start() {
    if (!this.ready || this.playing) return false;
    const m = this.moment!, { sim } = this.view.session; this.playing = true; this.view.views.forEach((v) => v.model.closeUp(true)); this.clock = this.shots[0].t; this.held = 0; this.was.clear();
    // The camera stands on the side of the road the winner is on, so the near car never hides the other.
    const p = this.at(this.clock, m.cars[0], this.a), i = sim.track.locate(p.x, p.z), lat = (p.x - sim.track.px[i]) * sim.track.lx[i] + (p.z - sim.track.pz[i]) * sim.track.lz[i]; this.side = lat < 0 ? -1 : 1; this.at(m.at, m.cars[0], this.focus); const j = sim.track.locate(this.focus.x, this.focus.z); this.lane = (this.focus.x - sim.track.px[j]) * sim.track.lx[j] + (this.focus.z - sim.track.pz[j]) * sim.track.lz[j]; if (m.kind === 'finish') this.side = this.lane < 0 ? -1 : 1;
    return true;
  }
  stop() { if (!this.playing) return; this.playing = false; this.view.views.forEach((v) => v.model.closeUp(false)); this.view.camera.snap(); this.onEnd?.(); }

  private find(t: number) { let k = 0; while (k < this.shots.length - 2 && this.shots[k + 1].t < t) k++; const x = this.shots[k], y = this.shots[k + 1]; return { x, y, f: clamp((t - x.t) / Math.max(1e-4, y.t - x.t), 0, 1) }; }
  private at(t: number, id: number, out: THREE.Vector3) { const i = Math.max(0, this.view.views.findIndex((v) => v.car.id === id)) * 8, { x, y, f } = this.find(t); return out.set(x.p[i], x.p[i + 1], x.p[i + 2]).lerp(this.b.set(y.p[i], y.p[i + 1], y.p[i + 2]), f); }

  play(dt: number, cam: THREE.PerspectiveCamera) {
    const m = this.moment!, to = m.at - this.clock, bomb = this.view.session.party?.mode === 'bomb';
    if (to <= 0 && this.held < FREEZE) {
      if (!this.held) { this.onFreeze?.(); const v = this.view.views.find((x) => x.car.id === m.cars[0]); if (bomb && v) this.view.party?.blast(v); }
      this.held += dt; this.clock = bomb ? this.clock + dt * SLOW : m.at; // a blast is better in slow motion than as a still
    }
    else {
      // Full speed on the way in, easing into slow motion just before the line.
      const rate = to > 0 ? SLOW + (1 - SLOW) * clamp((to - 0.45) / 0.5, 0, 1) : 0.45;
      this.clock += dt * rate; if (to > 0 && this.clock > m.at) this.clock = m.at;
    }
    if (this.clock >= this.shots.at(-1)!.t) return this.stop();
    const { x, y, f } = this.find(this.clock); this.holder = this.clock < m.at ? x.holder : -1;
    this.view.views.forEach((v, k) => {
      const i = k * 8; this.a.set(x.p[i], x.p[i + 1], x.p[i + 2]).lerp(this.b.set(y.p[i], y.p[i + 1], y.p[i + 2]), f);
      this.q.set(x.p[i + 3], x.p[i + 4], x.p[i + 5], x.p[i + 6]).slerp(this.r.set(y.p[i + 3], y.p[i + 4], y.p[i + 5], y.p[i + 6]), f);
      const old = this.was.get(k), moved = old ? old.distanceTo(this.a) : 0; if (old) old.copy(this.a); else this.was.set(k, this.a.clone());
      v.show(this.a, this.q, moved); v.model.root.visible = !!x.p[i + 7];
    });
    const { track } = this.view.session.sim; this.at(this.clock, m.cars[0], this.focus);
    if (m.kind === 'finish') {
      const w = Math.min(track.wall[0] - 0.9, Math.abs(this.lane) + 5), spot = track.pose(5.2, this.side * w, 0.95), line = track.pose(0, 0, 0.6).pos;
      this.eye.set(spot.pos.x, spot.pos.y, spot.pos.z); cam.position.copy(this.eye);
      // Follows the winner in, then settles on the line.
      const k = clamp(1 - (m.at - this.clock) / 0.9, 0, 1); this.a.copy(this.focus).lerp(this.b.set(line.x, line.y, line.z), k * k * 0.3); 
      const next = m.cars[1] === undefined ? undefined : this.at(this.clock, m.cars[1], this.eye); if (next && next.distanceTo(this.focus) < 14) this.a.lerp(next, 0.42); // both cars in the picture
      this.fov(cam, 58 - 9 * k);
    } else {
      const turn = 0.9 + (this.clock - m.at) * 0.35 + this.held * 0.12, i = track.locate(this.focus.x, this.focus.z), h = Math.atan2(track.tx[i], track.tz[i]) + turn * this.side;
      this.at(Math.min(this.clock, m.at), m.cars[0], this.a); cam.position.set(this.a.x + Math.sin(h) * 8.5, this.a.y + 2.7, this.a.z + Math.cos(h) * 8.5); this.a.copy(this.focus); this.fov(cam, 52);
    }
    cam.up.set(0, 1, 0); cam.lookAt(this.a);
  }
  private fov(cam: THREE.PerspectiveCamera, v: number) { if (Math.abs(cam.fov - v) > 0.01) { cam.fov = v; cam.updateProjectionMatrix(); } }
}
