import { CHAT_COLORS, colorFor, type ChatWho } from '../../shared/chat';
import { h } from './dom';

/** How long one toast stays. */
const SHOW_MS = 4200;
/** Someone who comes back within this long (a reload, a dropped connection) is not announced again. */
const QUIET_MS = 3 * 60000;

/** "Name joined" toasts on the home screen when another player comes online. Bottom centre, up to 3 at once, newest at the bottom. */
export class JoinToasts {
  readonly el = h('div.joins', { ariaLive: 'polite' });
  private known?: Set<string>;
  private seen = new Map<string, number>();

  /** `who`: everyone online now. `show`: only announce while this is true (home screen). */
  update(who: ChatWho[], me: string, show: boolean) {
    const now = Date.now(), names = new Set(who.map((w) => w.name.toLowerCase()));
    if (this.known) for (const w of who) {
      const k = w.name.toLowerCase();
      if (this.known.has(k) || k === me.toLowerCase() || now - (this.seen.get(k) ?? -Infinity) < QUIET_MS) continue;
      if (show) this.add(w);
    }
    for (const k of names) this.seen.set(k, now);
    this.known = names;
  }
  /** Leaving home clears what is showing. */
  clear() { this.el.replaceChildren(); }

  private add(w: ChatWho) {
    const t = h('div.join-toast', { style: `--c:${CHAT_COLORS[w.c] ?? CHAT_COLORS[colorFor(w.name)]}` },
      h('p', {}, h('b', {}, w.name), h('span', {}, 'just joined the game')));
    this.el.append(t);
    while (this.el.children.length > 3) this.el.firstElementChild!.remove();
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 350); }, SHOW_MS);
  }
}
