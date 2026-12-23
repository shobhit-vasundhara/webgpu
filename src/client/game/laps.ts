import * as THREE from 'three/webgpu';
import { float, mix, normalView, smoothstep, positionLocal, uniform, time, vec3 } from 'three/tsl';
import { BODY } from '../../shared/cars';
import { GHOST_EVERY, GHOST_STEP, POSE_BYTES, type GhostLap } from '../../shared/ghost';
import { clamp } from '../../shared/math';
import type { RaceSim, SimCar } from '../../shared/sim';
import { DT } from '../../shared/constants';
import { flatten } from '../car/far';
import { CarModel } from '../car/model';
import type { Assets } from '../render/assets';
import { getCar } from '../../shared/cars';
import { serverUrl } from '../net/client';

/** Seconds since the start at which a car that has just crossed the line did cross it, between two ticks. */
const crossing = (sim: RaceSim, c: SimCar) => { const past = c.progress.s < sim.track.length / 2 ? c.progress.s : 0; return (sim.tick - sim.startTick) * DT - past / Math.max(5, Math.abs(c.tel.speed)); };

/** Follows the player's own car and keeps the poses of their best full lap, whatever is being played. */
export class LapRecorder {
  best?: { time: number; data: string };
  /** Time of the lap last completed, exact to the moment the line was crossed. */
  last = 0;
  /** Called with the time of every full lap. */
  onLap?: (time: number) => void;
  private lap = 0; private from = 0; private n = 0; private poses: number[] = []; private done = false;
  constructor(private sim: RaceSim, private car: SimCar) {}
  /** Call once after every new tick. */
  tick() {
    const { sim, car } = this, pr = car.progress; if (this.done || sim.tick < sim.startTick || car.benched) return;
    if (pr.lap !== this.lap || pr.finish) {
      const at = pr.finish ? pr.finish * DT : crossing(sim, car); if (this.lap > 0) this.close(at - this.from);
      this.lap = pr.lap; this.from = at; this.n = 0; this.poses = []; if (pr.finish) { this.done = true; return; }
    }
    if (this.lap && this.n++ % GHOST_EVERY === 0 && this.poses.length < 7 * 6000) { const p = car.body.translation(), q = car.body.rotation(); this.poses.push(p.x, p.y, p.z, q.x, q.y, q.z, q.w); }
  }
  private close(time: number) {
    if (!(time > 8)) return; this.last = Math.round(time * 1000) / 1000; if (!this.best || time < this.best.time) this.store(time); this.onLap?.(time);
  }
  private store(time: number) {
    // As many poses as the time calls for: a lap crossed between two ticks can be one short.
    const want = Math.floor(time / GHOST_STEP) + 1, a = this.poses; while (a.length / 7 < want) a.push(...a.slice(-7)); a.length = want * 7;
    const b = new Uint8Array(want * POSE_BYTES), v = new DataView(b.buffer);
    for (let i = 0; i < want; i++) { for (let k = 0; k < 3; k++) v.setFloat32(i * POSE_BYTES + k * 4, a[i * 7 + k]); for (let k = 0; k < 4; k++) v.setInt16(i * POSE_BYTES + 12 + k * 2, Math.round(clamp(a[i * 7 + 3 + k], -1, 1) * 32767)); }
    let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); this.best = { time: Math.round(time * 1000) / 1000, data: btoa(s) };
  }
}

/** Another player's lap, driving beside the player: a car of light, one draw, touching nothing. */
export class GhostCar {
  readonly root = new THREE.Group(); private pos: THREE.Vector3[] = []; private rot: THREE.Quaternion[] = []; private along: number[] = []; private mat: THREE.MeshBasicNodeMaterial; private show = uniform(0);
  /** Start of the player's lap, seconds, or -1 before the first. */
  private from = -1; private lap = 0; private hint = 0;
  /** Seconds the player is behind (+) or ahead (-) at this point of the lap; undefined before the line. */
  gap?: number;
  static async create(assets: Assets, lap: GhostLap, sim: RaceSim, scene: THREE.Scene) { const src = (await assets.model(CarModel.files(getCar(lap.car).model, false).at(-1)!)).scene; return new GhostCar(lap, flatten(src, 'whole', src.children), sim, scene); }
  private constructor(readonly lap0: GhostLap, g: THREE.BufferGeometry, private sim: RaceSim, scene: THREE.Scene) {
    const raw = atob(lap0.data), b = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i++) b[i] = raw.charCodeAt(i); const v = new DataView(b.buffer), { track } = sim; let hint = -1, turns = 0, was = 0;
    for (let o = 0; o + POSE_BYTES <= b.length; o += POSE_BYTES) {
      const p = new THREE.Vector3(v.getFloat32(o), v.getFloat32(o + 4), v.getFloat32(o + 8)); this.pos.push(p); this.rot.push(new THREE.Quaternion(v.getInt16(o + 12), v.getInt16(o + 14), v.getInt16(o + 16), v.getInt16(o + 18)).normalize());
      hint = track.locate(p.x, p.z, hint); let s = hint * track.step; if (s > track.length * 0.9 && !this.along.length) s = 0; if (s < was - track.length / 2) turns++; was = s; this.along.push(Math.max(this.along.at(-1) ?? 0, s + turns * track.length));
    }
    const m = (this.mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false })), rim: any = (normalView.z.abs().oneMinus() as any).pow(1.7), scan: any = smoothstep(0.35, 0.5, positionLocal.y.mul(9).sub(time.mul(1.4)).fract().sub(0.5).abs());
    m.colorNode = mix(vec3(0.01, 0.2, 0.5), vec3(0.35, 1.05, 1.3), rim.add(scan.mul(0.14)).clamp(0, 1)); m.opacityNode = float(this.show).mul(rim.mul(0.45).add(0.5));
    // Depth first, colour after: only the nearest surface glows, not every panel behind it.
    const depth = new THREE.MeshBasicNodeMaterial({ colorWrite: false }), a = new THREE.Mesh(g, depth), c = new THREE.Mesh(g, m); a.renderOrder = 3; c.renderOrder = 4; depth.transparent = true; m.depthFunc = THREE.LessEqualDepth;
    this.root.add(a, c); this.root.visible = false; scene.add(this.root);
  }
  update(dt: number, me: SimCar, alpha: number) {
    const { sim } = this, pr = me.progress;
    if (pr.lap !== this.lap && !pr.finish) { this.lap = pr.lap; this.from = crossing(sim, me); this.hint = 0; }
    if (this.from < 0 || pr.finish) { this.show.value = Math.max(0, (this.show.value as number) - dt * 2); this.root.visible = (this.show.value as number) > 0.01; return; }
    const t = (sim.tick - sim.startTick + alpha - 1) * DT - this.from, k = clamp(t / GHOST_STEP, 0, this.pos.length - 1.001), i = Math.floor(k), n = this.pos.length;
    // A curve through four poses: straight lines between them would cut every corner.
    const p = (j: number) => this.pos[clamp(j, 0, n - 1)], f = k - i, a = p(i - 1), b = p(i), c = p(i + 1), d = p(i + 2), h = (x: number, y: number, z: number, w: number) => y + 0.5 * f * (z - x + f * (2 * x - 5 * y + 4 * z - w + f * (3 * (y - z) + w - x)));
    this.root.quaternion.slerpQuaternions(this.rot[i], this.rot[Math.min(n - 1, i + 1)], f); this.root.position.set(0, -BODY.comHeight, -BODY.comZ).applyQuaternion(this.root.quaternion).add(_v.set(h(a.x, b.x, c.x, d.x), h(a.y, b.y, c.y, d.y), h(a.z, b.z, c.z, d.z)));
    // Fades when it sits right in the player's own car, and at the end of its lap.
    const o = me.body.translation(), near = clamp((Math.hypot(this.root.position.x - o.x, this.root.position.z - o.z) - 1) / 4, 0.12, 1), over = t > this.lap0.time ? 0 : 1; this.show.value = (this.show.value as number) + (near * over - (this.show.value as number)) * Math.min(1, dt * 6); this.root.visible = true;
    const s = pr.s < sim.track.length * 0.9 || t > this.lap0.time * 0.5 ? pr.s : 0; while (this.hint < n - 1 && this.along[this.hint] < s) this.hint++; while (this.hint > 0 && this.along[this.hint - 1] >= s) this.hint--;
    const x = this.along[Math.max(0, this.hint - 1)], y = this.along[this.hint]; this.gap = t - (Math.max(0, this.hint - 1) + (y > x ? (s - x) / (y - x) : 0)) * GHOST_STEP;
  }
  dispose() { this.root.removeFromParent(); this.mat.dispose(); }
}
const _v = new THREE.Vector3();

// --- Sharing ---------------------------------------------------------------
/** The best lap on each track stays on this computer, so that it can be sent any time. */
const key = (track: string) => `apex-horizon:lap:${track}`;
export function keepBest(g: GhostLap) { const old = bestLap(g.track); if (old && old.time <= g.time) return; try { localStorage.setItem(key(g.track), JSON.stringify(g)); } catch { /* full or private */ } }
export function bestLap(track: string): GhostLap | undefined { try { const v = localStorage.getItem(key(track)); return v ? JSON.parse(v) as GhostLap : undefined; } catch { return undefined; } }
/** Stores a lap on the server and gives the number its link carries. */
export async function sendLap(g: GhostLap): Promise<string | undefined> {
  try { const r = await fetch(`${serverUrl()}/ghosts`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(g) }); return r.ok ? ((await r.json()) as { id: string }).id : undefined; } catch { return undefined; }
}
export async function fetchLap(id: string): Promise<GhostLap | undefined> { try { const r = await fetch(`${serverUrl()}/ghosts/${id}`); return r.ok ? await r.json() as GhostLap : undefined; } catch { return undefined; } }
