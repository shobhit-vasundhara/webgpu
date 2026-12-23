import { DriftMeter } from '../../shared/drift-meter';
import type { SimCar } from '../../shared/sim';
import { BONUS_LAUNCH } from '../../shared/vehicle';
import type { Session } from './session';

/** Watches the local car and turns good driving into points and callouts. Reads the simulation only. */
export class Style {
  total = 0; jumps = 0; onEvent?: (text: string, points: number, kind: 'good' | 'item') => void; onItem?: (kind: 'pad' | 'nitro', group: number) => void;
  /** The local car drove onto a shortcut. */
  onShortcut?: (path: number) => void;
  /** The local car's spin knocked this rival out. */
  onKnock?: (rival: SimCar) => void;
  private knockAt = new Map<number, number>();
  private gift = 0;
  private bonusTick = -1; private road = -1; private cutLap = new Map<number, number>();
  private item = -1; private meter = new DriftMeter(); private air = 0; private draft = 0; private place = 0; private near = new Map<number, number>(); private t = 0; private placeAt = 0;
  constructor(private session: Session, private me: SimCar) {}
  /** Banked drift points: the score of a drift event or drift battle. */
  get drift() { return this.meter.banked; }
  /** Points of the slide in progress, for the live counter. */
  get live() { return this.meter.slide; }
  private add(text: string, pts: number) { this.total += pts; this.onEvent?.(text, pts, 'good'); }
  private drifted(p: number) { if (p) this.add(p > 900 ? 'Epic drift' : p > 300 ? 'Great drift' : 'Drift', p); }
  update(dt: number) {
    const { sim } = this.session, { state: st, tel } = this.me; this.t += dt;
    // A slide still held over the line counts, the same as on the race server.
    if (this.me.progress.finish && this.meter.slide) this.drifted(this.meter.bank());
    if (sim.tick < sim.startTick || this.me.progress.finish || this.me.benched) return;
    const b = this.me.bonus;
    if (b.tick > this.bonusTick) { this.bonusTick = b.tick; if (b.kind === BONUS_LAUNCH) this.add('Perfect launch', 150); else this.add('Clean shift', 25); }
    // A shortcut pays once a lap: finding the way in is the skill, not looping through it.
    if (tel.road !== this.road) {
      this.road = tel.road;
      if (tel.road >= 0) {
        this.onShortcut?.(tel.road);
        const lap = this.me.progress.lap;
        if (this.cutLap.get(tel.road) !== lap) { this.cutLap.set(tel.road, lap); this.add('Shortcut', 120); }
      }
    }
    if (st.item !== this.item) {
      this.item = st.item; const it = sim.track.items.find((x) => x.group === st.item);
      if (it && it.kind !== 'ramp') { this.onItem?.(it.kind, it.group); this.onEvent?.(it.kind === 'pad' ? 'Boost!' : 'Nitro +34%', 0, 'item'); }
    }
    if (st.gift > this.gift + 1) this.onEvent?.('Spin boost', 0, 'item'); this.gift = st.gift;
    this.drifted(this.meter.update(this.me, dt));
    if (st.air > 0) this.air = st.air; else if (this.air) { if (this.air > 0.35) { this.jumps++; this.add(`Air ${this.air.toFixed(1)} s`, Math.round(this.air * 150)); } this.air = 0; }
    this.draft = st.draft > 0.5 ? this.draft + dt : 0; if (this.draft > 1.2) { this.draft = -2; this.add('Slipstream', 60); }
    for (const c of sim.cars) {
      // Online a rewind can replay the same knockout a tick or two later, so each car counts once every two seconds.
      if (c.knocked.tick < sim.tick - 30 || c.knocked.tick < 0 || c.knocked.tick - (this.knockAt.get(c.id) ?? -999) < 120) continue;
      this.knockAt.set(c.id, c.knocked.tick);
      if (c === this.me) { this.onEvent?.('Knocked out', 0, 'item'); }
      else if (c.knocked.by === this.me.id) { this.add('Knockout', 250); this.onKnock?.(c); }
    }
    const p = this.me.body.translation();
    for (const c of sim.cars) {
      if (c === this.me || !c.active) continue; const q = c.body.translation(), d = Math.hypot(p.x - q.x, p.z - q.z);
      // With collisions off cars pass through each other, which is no feat of driving.
      if (sim.rules.contact && d < 2.9 && tel.speed - c.tel.speed > 7 && tel.impact < 0.05 && this.t - (this.near.get(c.id) ?? -9) > 5) { this.near.set(c.id, this.t); this.add('Close pass', 80); }
    }
    const place = sim.ranking().indexOf(this.me) + 1;
    if (place < this.place && this.t - this.placeAt > 1.5 && sim.tick - sim.startTick > 300) { this.placeAt = this.t; this.add('Overtake', 100); } this.place = place;
  }
}
