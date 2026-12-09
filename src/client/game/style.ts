import type { SimCar } from '../../shared/sim';
import type { Session } from './session';

/** Watches the local car and turns good driving into points and callouts. Reads the simulation only. */
export class Style {
  total = 0; drift = 0; jumps = 0; onEvent?: (text: string, points: number, kind: 'good' | 'item') => void; onItem?: (kind: 'pad' | 'nitro', group: number) => void;
  private item = -1; private slide = 0; private slideT = 0; private air = 0; private draft = 0; private place = 0; private near = new Map<number, number>(); private t = 0; private placeAt = 0;
  constructor(private session: Session, private me: SimCar) {}
  /** Points of the slide in progress, for the live counter. */
  get live() { return this.slide; }
  private add(text: string, pts: number) { this.total += pts; this.onEvent?.(text, pts, 'good'); }
  update(dt: number) {
    const { sim } = this.session, { state: st, tel } = this.me; this.t += dt;
    if (sim.tick < sim.startTick || this.me.progress.finish) return;
    if (st.item !== this.item) {
      this.item = st.item; const it = sim.track.items.find((x) => x.group === st.item);
      if (it && it.kind !== 'ramp') { this.onItem?.(it.kind, it.group); this.onEvent?.(it.kind === 'pad' ? 'Boost!' : 'Nitro +34%', 0, 'item'); }
    }
    if (st.drift && Math.abs(tel.slipAngle) > 0.12) {
      this.slideT += dt;
      // A committed, sustained slide is worth far more per second than a lot of short taps: real drift
      // scoring (and real drift skill) rewards holding the angle, not just touching it.
      const combo = 1 + Math.min(3, this.slideT * 0.15);
      this.slide += Math.abs(tel.slipAngle) * Math.abs(tel.speed) * dt * 4.2 * combo;
    } else if (!st.drift && this.slide) {
      const p = Math.round(this.slide); this.slide = 0; this.slideT = 0;
      if (p > 20) { this.drift += p; this.add(p > 900 ? 'Epic drift' : p > 300 ? 'Great drift' : 'Drift', p); }
    }
    if (st.air > 0) this.air = st.air; else if (this.air) { if (this.air > 0.35) { this.jumps++; this.add(`Air ${this.air.toFixed(1)} s`, Math.round(this.air * 150)); } this.air = 0; }
    this.draft = st.draft > 0.5 ? this.draft + dt : 0; if (this.draft > 1.2) { this.draft = -2; this.add('Slipstream', 60); }
    const p = this.me.body.translation();
    for (const c of sim.cars) {
      if (c === this.me || !c.active) continue; const q = c.body.translation(), d = Math.hypot(p.x - q.x, p.z - q.z);
      if (d < 2.9 && tel.speed - c.tel.speed > 7 && tel.impact < 0.05 && this.t - (this.near.get(c.id) ?? -9) > 5) { this.near.set(c.id, this.t); this.add('Close pass', 80); }
    }
    const place = sim.ranking().indexOf(this.me) + 1;
    if (place < this.place && this.t - this.placeAt > 1.5 && sim.tick - sim.startTick > 300) { this.placeAt = this.t; this.add('Overtake', 100); } this.place = place;
  }
}
