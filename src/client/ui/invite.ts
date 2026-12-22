import type { ChatInvite } from '../../shared/chat';
import { getTrack } from '../../shared/tracks';
import { h, outline, svg } from './dom';

/** How long an invitation stays on screen before it goes away on its own. */
const SHOW_MS = 30000;

/** The invitation a player gets when a host invites them: who, the track (its shape lapped by a glowing streak),
 *  length, laps and how full the room is, Join race or Not now. Goes away by itself after 30 s. One at a time; a newer one replaces it. Shown on every screen, races included. */
export class InviteCard {
  readonly el = h('aside.invitation', { hidden: true, role: 'alertdialog', ariaLabel: 'Race invitation' });
  private timer = 0;
  constructor(private join: (room: string) => Promise<void>, private here: () => string | undefined) {}

  show(i: ChatInvite) {
    if (this.here() === i.room) return; // already in that room
    clearTimeout(this.timer);
    let art: Node = document.createTextNode(''), km = '';
    try {
      const t = getTrack(i.trackId), d = outline(t.px, t.pz).path; km = `${(t.length / 1000).toFixed(1)} km`;
      // The circuit, drawn in on arrival, with a glowing streak lapping it.
      art = svg('svg', { viewBox: '-10 -10 120 120', class: 'inv-art', ariaHidden: 'true' },
        svg('path', { d, class: 'base', pathLength: '100' }), svg('path', { d, class: 'lap', pathLength: '100' }));
    } catch { /* unknown track: no art */ }
    const join = h<HTMLButtonElement>('button.yes', { onclick: async () => { join.disabled = true; this.hide(); await this.join(i.room); } }, h('span', {}, 'Join race'));
    const chip = (t: string) => h('span', {}, t);
    this.el.replaceChildren(art,
      h('div.inv-body', {},
        h('p.inv-kicker', {}, 'Race invite'),
        h('p.inv-from', {}, h('b', {}, i.from), ' wants you on the grid'),
        h('p.inv-track', {}, i.track),
        h('p.inv-chips', {}, km && chip(km), chip(`${i.laps} ${i.laps === 1 ? 'lap' : 'laps'}`), chip(`${i.players}/${i.max} drivers`))),
      h('div.inv-acts', {}, h('button.no', { onclick: () => this.hide() }, 'Not now'), join));
    this.el.hidden = false; this.el.classList.remove('in'); void this.el.offsetWidth; this.el.classList.add('in');
    this.timer = window.setTimeout(() => this.hide(), SHOW_MS);
  }
  hide() { clearTimeout(this.timer); this.el.hidden = true; }
}
