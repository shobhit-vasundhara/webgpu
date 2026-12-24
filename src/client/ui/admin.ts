import { CARS, getCar } from '../../shared/cars';
import type { Admin } from '../game/admin';
import { ABOUT, CAMERA_KNOBS, CAR_KNOBS, type Knob } from '../game/tuning';
import { h } from './dom';
import { online, randomCars, setRandomCars } from '../net/client';

/** Sliders over the running game. Every move applies at once, so a change is felt on the next corner. */
export class AdminPanel {
  readonly el = h('section.admin', { hidden: true });
  private car = ''; private tab = 'Steering';
  constructor(private admin: Admin, private current: () => string, private online: () => boolean, private dealt: () => boolean) {}

  toggle() { this.el.hidden = !this.el.hidden; if (!this.el.hidden) { this.car = this.current(); this.draw(); } }
  /** The chosen vehicle changed elsewhere. */
  follow() { if (!this.el.hidden && this.car !== this.current()) { this.car = this.current(); this.draw(); } }

  private row(id: string | null, k: Knob) {
    const scale = k.degrees ? 180 / Math.PI : k.percent ? 100 : 1, text = (v: number) => `${+(v * scale).toFixed(scale > 1 || k.step >= 1 ? 0 : 2)}${k.percent ? '%' : k.unit ?? ''}`;
    const value = h('output', {}, text(this.admin.value(id, k))), normal = text(this.admin.standard(id, k));
    const undo = h<HTMLButtonElement>('button.undo', { title: `Back to the default, ${normal}`, ariaLabel: `${k.label}: back to the default, ${normal}`, onclick: () => { this.admin.reset(id, k); this.draw(); } }, '↺'), mark = () => { undo.style.visibility = this.admin.changed(id, k) ? '' : 'hidden'; }; mark();
    // Focus goes back to the game after a move: a focused slider would swallow the driving keys.
    const input = h<HTMLInputElement>('input', { type: 'range', min: k.min, max: k.max, step: k.step, value: String(this.admin.value(id, k)), ariaLabel: k.label, onchange: () => input.blur(),
      oninput: () => { this.admin.set(id, k, +input.value); value.textContent = text(+input.value); mark(); } });
    return h('div.knob', {}, h('span', {}, k.label), value, undo, input, h('p', {}, k.info, h('i', {}, ` Default: ${normal}.`)));
  }
  /** Owner only (this machine, or the driver name the server knows as the owner): the hidden boost of a vehicle that
   *  has one, on (the default) or off for normal, listed power. Nobody else sees that a boost exists. */
  private boost(id: string | null) {
    if (!id || online < 0 || !getCar(id).listed) return document.createTextNode('');
    const on = this.admin.boosted(id), set = (v: boolean) => { this.admin.setBoosted(id, v); this.draw(); };
    return h('div.boost', {}, h('span', {}, 'Hidden boost'),
      h('div.seg', { role: 'group', ariaLabel: 'Hidden boost' },
        h(on ? 'button.on' : 'button', { ariaPressed: String(on), onclick: () => set(true) }, 'Overpowered'),
        h(on ? 'button' : 'button.on', { ariaPressed: String(!on), onclick: () => set(false) }, 'Normal')),
      h('p', {}, on ? 'Much more speed and power than the garage shows. Only you can see this switch.' : 'Drives at the normal power the garage shows. Only you can see this switch.'));
  }
  /** Owner only: whether friend rooms deal random cars. The one setting here that counts for everyone, so it says so. */
  private randomCars() {
    if (online < 0) return document.createTextNode('');
    const set = async (on: boolean) => { this.failed = !(await setRandomCars(on)); this.draw(); };
    return h('div.boost.random-cars', {}, h('span', {}, 'Random cars with friends'),
      h('div.seg', { role: 'group', ariaLabel: 'Random cars with friends' }, ([[true, 'On'], [false, 'Off']] as const).map(([v, t]) => h(v === randomCars ? 'button.on' : 'button', { ariaPressed: String(v === randomCars), onclick: () => void set(v) }, t))),
      h('p', {}, this.failed ? 'The server did not answer. Nothing changed.' : randomCars ? 'In Play with friends everyone gets a random top car, all equally fast. Nobody can choose. This counts for every room.' : 'In Play with friends everyone chooses their own car. This counts for every room.'));
  }
  private failed = false;
  private draw() {
    const bike = getCar(this.car).bike, tabs = [...Object.keys(CAR_KNOBS).filter((t) => bike || t !== 'Bike'), 'Camera']; if (!tabs.includes(this.tab)) this.tab = 'Steering';
    const id = this.tab === 'Camera' ? null : this.car, knobs = id ? CAR_KNOBS[this.tab] : CAMERA_KNOBS;
    const pick = h<HTMLSelectElement>('select', { ariaLabel: 'Vehicle', onchange: () => { this.car = pick.value; pick.blur(); this.draw(); } }, CARS.map((c) => h('option', { value: c.id, selected: c.id === this.car }, c.name)));
    this.el.replaceChildren(h('header', {}, h('b', {}, 'Admin'), pick, h('button.close', { ariaLabel: 'Close', onclick: () => this.toggle() }, '✕')),
      h('div.tabs', { role: 'tablist' }, tabs.map((t) => h(t === this.tab ? 'button.on' : 'button', { role: 'tab', ariaSelected: String(t === this.tab), onclick: (e: Event) => { this.tab = t; (e.currentTarget as HTMLElement).blur(); this.draw(); } }, t))),
      this.randomCars(), this.boost(id),
      h('p.hint', {}, ABOUT[this.tab]), h('div.knobs', {}, knobs.map((k) => this.row(id, k))),
      h('p.hint', {}, this.dealt() && (this.tab === 'Grip' || this.tab === 'Speed') ? 'Random cars are on in this room, so everyone has the same grip and speed. These changes wait until you leave it.' : this.online() && id ? 'Only your vehicle gets these changes, in races with friends too. Everyone else keeps their own.' : 'Only you get these changes. They are kept in this browser.'),
      h('footer', {}, h('button.ghost', { onclick: () => { this.admin.reset(id); this.draw(); } }, id ? 'Reset this vehicle' : 'Reset camera')));
  }
}
