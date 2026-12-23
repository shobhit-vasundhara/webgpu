import { h } from './dom';

/** What the server lets a player send, by index. Eight, on the number keys. */
export const REACTIONS = ['👏', '😂', '🔥', '😱', '😭', '😎', '💀', '🏆'];

/** Quick emoji between friends: number keys 1 to 8 any time in a room race, and buttons whenever hands are free. Reactions
 *  drift up the right-hand side with the sender's name, moved by the compositor alone. */
export class Reactions {
  readonly el = h('div.reacts'); private lane = 0; private sent = 0; private off: () => void;
  private bar = h('div.react-bar', { role: 'group', ariaLabel: 'Send a reaction' }, REACTIONS.map((e, i) => h('button', { tabIndex: -1, title: `Key ${i + 1}`, onclick: (ev: Event) => { ev.stopPropagation(); this.send(i); } }, e, h('small', {}, String(i + 1)))));
  private air = h('div.react-air');
  constructor(private post: (n: number) => void, private bound: (code: string) => boolean) {
    this.el.append(this.air, this.bar);
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement, n = /^Digit([1-8])$/.exec(e.code); if (!n || e.repeat || e.ctrlKey || e.metaKey || e.altKey || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable || this.bound(e.code)) return;
      this.send(+n[1] - 1);
    };
    addEventListener('keydown', key); this.off = () => removeEventListener('keydown', key);
  }
  /** The buttons show only while the player is not driving for a result. */
  set open(v: boolean) { this.bar.classList.toggle('on', v); }
  private send(n: number) { const t = performance.now(); if (t - this.sent < 360) return; this.sent = t; this.post(n); }
  show(n: number, name: string, mine: boolean) {
    const e = REACTIONS[n]; if (!e) return;
    const el = h(mine ? 'div.mine' : 'div', { style: `--x:${(this.lane = (this.lane + 1) % 3) * 104}px;--s:${(Math.random() * 40 - 20).toFixed(0)}px` }, h('b', {}, e), h('span', {}, name));
    this.air.append(el); while (this.air.children.length > 14) this.air.firstChild!.remove(); setTimeout(() => el.remove(), 2900);
  }
  dispose() { this.off(); this.el.remove(); }
}
