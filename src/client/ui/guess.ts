import { missionText } from '../../shared/missions';
import type { MissionDesk, Racer } from '../game/session';
import { h } from './dom';

/** Secret mission, after the line: a card for every rival with three missions to choose from. The player goes on driving
 *  underneath, so it is answered with the mouse or by touch and takes no keys. */
export class GuessPanel {
  readonly el = h('section.guess', { hidden: true, role: 'dialog', ariaLabel: 'Guess the missions' }); private left = h('span.left'); private foot = h('div.foot'); private list = h('div.cards'); private drawn = 0; private said = '';
  /** `done`: alone against bots the player ends the guessing; in a room it ends when everyone has guessed or time is up. */
  constructor(private desk: MissionDesk, private racers: Racer[], private me: number, private done?: () => void) {
    this.el.append(h('header', {}, h('div', {}, h('h2', {}, 'Who had what?'), h('p', {}, '2 points for each right guess')), this.left), this.list, this.foot);
  }
  get open() { return !this.el.hidden; }
  show() { if (this.open) return; this.el.hidden = false; this.draw(); }
  hide() { this.el.hidden = true; }
  private name(id: number) { return id === this.me ? 'you' : this.racers.find((r) => r.id === id)?.name ?? 'somebody'; }
  private draw() {
    const { desk } = this; this.drawn = desk.options.length;
    this.list.replaceChildren(...desk.options.map(([slot, list]) => h('div.card', { role: 'group', ariaLabel: this.name(slot) }, h('b', {}, this.name(slot)), list.map((m, n) => h(desk.guesses.get(slot) === n ? 'button.on' : 'button', { ariaPressed: String(desk.guesses.get(slot) === n), onclick: (e: Event) => {
      (e.currentTarget as HTMLElement).blur(); desk.guess(slot, n); for (const b of (e.currentTarget as HTMLElement).parentElement!.querySelectorAll('button')) { b.classList.toggle('on', b === e.currentTarget); b.setAttribute('aria-pressed', String(b === e.currentTarget)); } this.state();
    } }, missionText(m, (id) => this.name(id)))))));
    if (this.done) this.foot.replaceChildren(h('button.primary', { onclick: () => this.done!() }, 'Show the answers')); this.state();
  }
  private state() { if (this.done) return; const all = this.desk.guesses.size >= this.desk.options.length, t = all ? 'All in. Waiting for the others' : `${this.desk.guesses.size} of ${this.desk.options.length} guessed`; if (t !== this.said) { this.said = t; this.foot.replaceChildren(h('p', {}, t)); } }
  /** Seconds left, or undefined while others still race. */
  update(left?: number) { if (!this.open) return; if (this.drawn !== this.desk.options.length) this.draw(); const t = left === undefined ? '' : `${Math.ceil(left)} s`; if (this.left.textContent !== t) this.left.textContent = t; }
}
