import { Vector3 } from 'three/webgpu';
import type { CarView } from '../car/view';
import type { RaceView } from '../game/race-view';
import { h } from './dom';

/** Metres: names are solid up to NEAR and gone by FAR. */
const NEAR = 70, FAR = 130;
/** Pixels from one stacked name to the next. */
const ROW = 22;

/** Driver names floating over the other cars, never over the local one. Plain page elements moved by the compositor,
 *  so they stay sharp at any render resolution and add nothing to draw. */
export class NameTags {
  readonly el = h('div.tags');
  private tags: { view: CarView; el: HTMLElement; clear: boolean; shown: number; x: number; y: number; d: number; scale: number; width: number; lift: number }[] = [];
  private p = new Vector3(); private turn = 0;

  constructor(private view: RaceView, private tint?: (c: CarView['car']) => string | undefined) {
    const { session } = view;
    for (const v of view.views) {
      const r = session.racers.find((x) => x.id === v.car.id); if (!r || r.id === session.localId) continue;
      const el = h('div.tag', {}, r.name); el.style.opacity = '0';
      this.tags.push({ view: v, el, clear: true, shown: 0, x: 0, y: 0, d: 0, scale: 1, width: 0, lift: 0 }); this.el.append(el);
    }
  }

  /** Call after the view has moved the cars and the camera. */
  update() {
    const { camera } = this.view.engine, { p } = this, n = this.tags.length; if (!n) return;
    camera.updateMatrixWorld();
    const check = this.turn++ % n; // one line of sight per frame
    this.tags.forEach((t, k) => {
      p.copy(t.view.pos); p.y += 1.35; const d = p.distanceTo(camera.position);
      let shown = t.view.car.active && !this.view.gone(t.view.car) && t.view !== this.view.watched && d < FAR ? Math.min(1, (FAR - d) / (FAR - NEAR)) : 0;
      if (shown && k === check) t.clear = this.sees(p);
      if (this.tint && k === check) { const c = this.tint(t.view.car) ?? ''; if (t.el.dataset.c !== c) { t.el.dataset.c = c; t.el.style.background = c; t.el.style.color = c ? '#0a0c0f' : ''; } }
      if (!t.clear) shown = 0;
      p.project(camera); if (p.z > 1 || Math.abs(p.x) > 1.1 || Math.abs(p.y) > 1.1) shown = 0;
      shown = Math.round(shown * 20) / 20;
      if (shown !== t.shown) { t.shown = shown; t.el.style.opacity = String(shown); }
      t.x = (p.x + 1) / 2 * innerWidth; t.y = (1 - p.y) / 2 * innerHeight; t.d = d; t.scale = Math.max(0.85, Math.min(1, 1.1 - d / 180));
    });
    // Names of cars running together stack upward, nearest at the bottom, so that each stays readable.
    const up = this.tags.filter((t) => t.shown > 0).sort((a, b) => a.d - b.d);
    up.forEach((t, k) => {
      t.width ||= t.el.offsetWidth; let y = t.y;
      for (let again = true, guard = 0; again && guard < 8; guard++) {
        again = false;
        for (const o of up.slice(0, k)) { const top = o.y - o.lift; if (Math.abs(o.x - t.x) < (o.width * o.scale + t.width * t.scale) / 2 + 4 && Math.abs(top - y) < ROW - 0.5) { y = top - ROW; again = true; } }
      }
      t.lift += (t.y - y - t.lift) * 0.2; // slides to its place instead of jumping
      t.el.style.transform = `translate(${t.x.toFixed(1)}px, ${(t.y - t.lift).toFixed(1)}px) translate(-50%, -100%) scale(${t.scale.toFixed(3)})`;
    });
  }

  /** False when a hill, or the buildings and woods beyond the barriers, stand between the camera and a car. */
  private sees(to: Vector3) {
    const { hf, track } = this.view.world, from = this.view.engine.camera.position, reach = track.def.halfWidth + track.def.shoulder + 14;
    for (let k = 1; k < 8; k++) {
      const f = k / 8, x = from.x + (to.x - from.x) * f, z = from.z + (to.z - from.z) * f;
      if (Math.abs(hf.roadDistance(x, z)) > reach) return false;
      if (!hf.inBore(x, from.y + (to.y - from.y) * f, z) && hf.at(x, z) > from.y + (to.y - from.y) * f + 0.5) return false;
    }
    return true;
  }
}
