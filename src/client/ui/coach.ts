import type { SimCar } from '../../shared/sim';
import type { Settings } from '../game/settings';
import { h } from './dom';

type Device = 'keys' | 'pad' | 'touch';
interface Step { text: string; keys: Record<Device, string[]>; done(c: SimCar): boolean; hold: number }
const key = (k: string) => k.replace(/^Key|^Digit/, '').replace('ShiftLeft', 'Shift').replace('Arrow', '');

/** First-drive lessons. Each one waits for the player to do the thing, then moves on. */
export class Coach {
  readonly el = h('div.coach', { role: 'status' }); private i = -1; private held = 0; private age = 0; private steps: Step[]; private startItem = false; private spun = false;
  constructor(s: Settings, private device: Device, private onDone: () => void, items = true, rivals = true) {
    const k = s.keys;
    const all: Step[] = [
      { text: 'Accelerate', keys: { keys: [key(k.throttle[0])], pad: ['RT'], touch: ['Automatic'] }, done: (c) => c.tel.speed > 14, hold: 0.4 },
      { text: 'Steer through the bends', keys: { keys: [key(k.left[0]), key(k.right[0])], pad: ['Left stick'], touch: ['◀', '▶'] }, done: (c) => Math.abs(c.state.steer) > 0.3, hold: 0.5 },
      { text: 'Drive over orange pads for a boost, and grab blue nitro bottles', keys: { keys: [], pad: [], touch: [] }, done: (c) => { this.startItem ||= c.state.item >= 0; return this.startItem; }, hold: 0 },
      { text: 'Burn nitro on the straights', keys: { keys: [key(k.nitro[0])], pad: ['B'], touch: ['Nitro'] }, done: (c) => !!c.state.boosting, hold: 0.6 },
      { text: 'Hold while steering to drift, release to straighten. Drifting refills nitro', keys: { keys: [key(k.handbrake[0]), '+', key(k.left[0])], pad: ['A', '+', 'Stick'], touch: ['Drift', '+', '◀'] }, done: (c) => !!c.state.drift, hold: 0.5 },
      { text: 'Double-tap beside a rival to spin and knock them out', keys: { keys: [key(k.handbrake[0]), key(k.handbrake[0])], pad: ['A', 'A'], touch: ['Drift', 'Drift'] }, done: (c) => { this.spun ||= !!c.state.spin && !c.state.out; return this.spun; }, hold: 0 },
      { text: 'Yellow ramps launch you past traffic. Now go and win it', keys: { keys: [], pad: [], touch: [] }, done: () => true, hold: 4 },
    ];
    this.steps = all.filter((x) => (items || !/pads|ramps/.test(x.text)) && (rivals || !/rival/.test(x.text))); this.next(); // a circuit has no pads or ramps
  }
  private next() { this.i++; this.held = 0; this.age = 0; const s = this.steps[this.i]; if (!s) { this.el.remove(); this.onDone(); return; } this.el.replaceChildren(h('div.card', {}, h('span', {}, ...s.keys[this.device].map((k) => h(k === '+' ? 'i' : 'kbd', {}, k))), h('p', {}, s.text), h('em', {}, `${this.i + 1}/${this.steps.length}`))); }
  update(dt: number, car: SimCar, racing: boolean) { const s = this.steps[this.i]; if (!s || !racing) return; this.age += dt; if (s.done(car)) this.held += dt; if ((this.held > s.hold && this.age > 1.6) || this.age > 16) this.next(); }
}
