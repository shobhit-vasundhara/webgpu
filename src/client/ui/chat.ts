import { CHAT_COLORS, CHAT_MAX, colorFor, gifOf, type ChatLine, type ChatStatus } from '../../shared/chat';
import type { GifHit, GlobalChat } from '../net/chat';
import { online } from '../net/client';
import { ghostOf } from '../../shared/ghost';
import { h, svg } from './dom';

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
/** In a race a line stays in the feed this long, then fades. */
const FEED_MS = 9000;
/** Opens the chat from anywhere. */
const CHAT_KEY = 'KeyY';
const colorOf = (c: number | undefined, name: string) => CHAT_COLORS[c ?? colorFor(name)] ?? CHAT_COLORS[colorFor(name)];
/** A letter or digit, which an @name must not run into. */
const WORDY = /[\p{L}\p{N}_]/u;
/** A mention card stays this long, unless the pointer or the reply box holds it. */
const ALERT_MS = 9000;
/** A short word for where a player is; nothing for the menus. */
export const statusWord = (s?: ChatStatus) => (s === 'race' ? 'In race' : s === 'lobby' ? 'In lobby' : '');

/** The global chat. On menus: a "Chat" button top right that opens the list with a box to write in. In a race: the
 *  newest lines show over the minimap and fade; Enter opens the box, Enter sends and goes back to driving.
 *  Every player's name has its own colour, from their name. Typing @ suggests who is online;
 *  a line that names this player stands out. Text is always shown as text. */
export class ChatDock {
  readonly el = h('aside.chat', { ariaLabel: 'Chat' });
  private open = false; private unread = 0; private tagged = false; private inRace = false;
  private list = h('ol.lines', { ariaLive: 'polite' });
  private input = h<HTMLInputElement>('input', { type: 'text', maxLength: CHAT_MAX, placeholder: 'Message, @ to mention', ariaLabel: 'Chat message', autocomplete: 'off', spellcheck: true });
  private tags = h('ul.mentions', { hidden: true, role: 'listbox', ariaLabel: 'Mention someone' });
  private picks: string[] = []; private pickAt = 0;
  private send = h<HTMLButtonElement>('button.send', { type: 'submit', disabled: true }, 'Send');
  private gifBtn = h<HTMLButtonElement>('button.gif-btn', { type: 'button', title: 'Send a GIF', ariaLabel: 'Send a GIF', ariaExpanded: 'false', onclick: () => this.pickGifs() }, 'GIF');
  // The GIF picker: a search box, a grid of moving previews (trending until something is typed), GIPHY's credit.
  private find = h<HTMLInputElement>('input.gif-find', { type: 'search', placeholder: 'Search GIPHY', ariaLabel: 'Search GIFs', autocomplete: 'off' });
  private grid = h('div.gif-grid', { role: 'list' });
  private picker = h('div.gif-pick', { hidden: true }, this.find, this.grid, h('p.gif-credit', {}, 'Powered by ', h('b', {}, 'GIPHY')));
  private findWait = 0; private asked = '';
  // A card under the Chat button when someone tags this player while the chat is closed, with a box to reply from it.
  private alert = h('div.mention-card', { hidden: true, role: 'status' });
  private alertTimer = 0; private alertHeld = false; private alertCount = 0;
  private titleFlash = 0; private title = document.title;
  /** Someone mentioned this player: the app plays a sound. */
  onMention?: () => void;
  /** A shared lap in the chat was clicked. */
  onGhost?: (id: string) => void;
  /** GIFs this player closed, by line id: closing one hides it here only. */
  private closed = new Set<number>();
  private pill = h<HTMLButtonElement>('button.pill', { ariaExpanded: 'false', onclick: () => this.toggle() });
  private hint = h('p.hint', {}, h('kbd', {}, 'Enter'), ' or ', h('kbd', {}, 'Y'), ' to chat');
  private panel: HTMLElement;
  /** Owner only (same rule as the online count). Asks once more before it wipes the chat for everyone. */
  private wipe = h<HTMLButtonElement>('button.wipe', { hidden: true, onclick: () => this.wipeClick() }, 'Clear');
  private armed = 0;

  constructor(private chat: GlobalChat, private me: () => string, private taken: (code: string) => boolean = () => false) {
    const form = h<HTMLFormElement>('form', { onsubmit: (e: Event) => { e.preventDefault(); this.submit(); } }, this.tags, this.picker, this.gifBtn, this.input, this.send);
    this.find.addEventListener('input', () => { clearTimeout(this.findWait); this.findWait = window.setTimeout(() => void this.searchGifs(), 350); });
    this.find.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.code === 'Escape') { e.preventDefault(); this.pickGifs(false); this.input.focus(); } });
    this.find.addEventListener('keyup', (e) => e.stopPropagation());
    this.input.addEventListener('keydown', (e) => this.key(e));
    this.input.addEventListener('keyup', (e) => e.stopPropagation());
    this.input.addEventListener('input', () => { this.suggest(); this.send.disabled = !this.input.value.trim(); });
    this.input.addEventListener('blur', () => setTimeout(() => this.closeTags(), 150));
    this.panel = h('div.chat-panel', {},
      h('header', {}, h('b', {}, 'Chat'), this.wipe, h('button.close', { ariaLabel: 'Close chat', onclick: () => this.toggle(false) }, '✕')),
      this.list, form, this.hint);
    this.el.append(this.pill, this.panel, this.alert);
    this.alert.addEventListener('pointerenter', () => { this.alertHeld = true; this.armAlert(); });
    this.alert.addEventListener('pointerleave', () => { if (!this.alert.contains(document.activeElement)) { this.alertHeld = false; this.armAlert(); } });
    // Shortcuts: Y opens the chat on any screen (unless the player put a control on Y); in a race Enter does too.
    addEventListener('keydown', (e) => {
      if (this.open || this.el.hidden || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.target as HTMLElement).closest?.('input,select,textarea')) return;
      const y = e.code === CHAT_KEY && !this.taken(CHAT_KEY), enter = this.inRace && (e.code === 'Enter' || e.code === 'NumpadEnter');
      if (!y && !enter) return;
      e.preventDefault(); e.stopPropagation(); this.toggle(true);
    }, true);
    chat.onChange = (fresh) => this.update(fresh);
    chat.onSlow = () => { this.input.value = ''; this.note('Too fast, wait a moment'); };
    this.draw(); this.drawPill();
  }

  /** Races show the chat as a fading feed over the minimap instead of the button. */
  set race(v: boolean) { this.inRace = v; this.toggle(false); this.dismiss(); this.el.classList.toggle('race', v); this.draw(); }

  toggle(v = !this.open) {
    this.open = v; this.el.classList.toggle('open', v); this.pill.ariaExpanded = String(v);
    if (v) { this.dismiss(); this.unread = 0; this.tagged = false; this.wipe.hidden = this.inRace || online < 0 || !this.chat.connected; this.draw(); this.list.scrollTop = this.list.scrollHeight; requestAnimationFrame(() => this.input.focus()); }
    else { this.disarm(); this.closeTags(); this.pickGifs(false); this.input.value = ''; this.send.disabled = true; if (this.el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur(); this.draw(); }
    this.drawPill();
  }

  private key(e: KeyboardEvent) {
    e.stopPropagation(); // nothing typed here drives the car or opens a menu
    if (!this.tags.hidden && this.picks.length) {
      if (e.code === 'ArrowDown' || e.code === 'ArrowUp') { e.preventDefault(); this.pickAt = (this.pickAt + (e.code === 'ArrowDown' ? 1 : -1) + this.picks.length) % this.picks.length; this.drawTags(); return; }
      if (e.code === 'Tab' || e.code === 'Enter' || e.code === 'NumpadEnter') { e.preventDefault(); this.take(this.picks[this.pickAt]); return; }
      if (e.code === 'Escape') { e.preventDefault(); this.closeTags(); return; }
    }
    if (e.code === 'Escape') { e.preventDefault(); this.toggle(false); }
  }
  private note(t: string) { this.input.placeholder = t; setTimeout(() => (this.input.placeholder = 'Message, @ to mention'), 3000); }
  private pickGifs(v = !!this.picker.hidden) {
    this.picker.hidden = !v; this.gifBtn.ariaExpanded = String(v); this.gifBtn.classList.toggle('on', v);
    if (v) { this.closeTags(); this.find.value = ''; this.asked = '\u0000'; void this.searchGifs(); requestAnimationFrame(() => this.find.focus()); }
  }
  private async searchGifs() {
    const q = this.find.value.trim(); if (q === this.asked) return; this.asked = q;
    this.grid.replaceChildren(h('p.gif-note', {}, 'Loading…'));
    const r = await this.chat.gifs(q); if (q !== this.asked || this.picker.hidden) return;
    if (r === 'off') { this.grid.replaceChildren(h('p.gif-note', {}, 'GIF search is not set up on this server yet.')); return; }
    if (r === 'error') { this.grid.replaceChildren(h('p.gif-note', {}, 'Could not reach GIPHY. Try again.')); return; }
    if (!r.length) { this.grid.replaceChildren(h('p.gif-note', {}, `No GIFs for "${q}"`)); return; }
    // Two columns, each GIF into the shorter one, so the grid packs without gaps.
    const cols = [h('div.gif-col'), h('div.gif-col')], tall = [0, 0];
    for (const g of r) { const k = tall[0] <= tall[1] ? 0 : 1; tall[k] += g.h / g.w; cols[k].append(this.gifTile(g)); }
    this.grid.replaceChildren(...cols); this.grid.scrollTop = 0;
  }
  private gifTile(g: GifHit) {
    const img = h<HTMLImageElement>('img', { alt: g.title || 'GIF', loading: 'lazy', decoding: 'async', referrerPolicy: 'no-referrer', draggable: false });
    const b = h<HTMLButtonElement>('button.gif-tile', { type: 'button', title: g.title || 'GIF', role: 'listitem', style: `aspect-ratio:${g.w}/${g.h}`, onclick: () => { if (this.chat.sendGif(g.id)) { this.pickGifs(false); if (this.inRace) this.toggle(false); else this.input.focus(); } } }, img);
    img.onload = () => b.classList.add('ready'); img.src = g.preview;
    return b;
  }

  /** Shows the mention card for a line that tags this player; a second mention while it is up updates it. */
  private mentioned(l: ChatLine) {
    this.alertCount = this.alert.hidden ? 1 : this.alertCount + 1;
    const gif = gifOf(l.text), rest = gif ? l.text.replace(gif.link, '').trim() : l.text, name = l.name;
    const reply = h<HTMLInputElement>('input', { type: 'text', maxLength: CHAT_MAX, placeholder: `Reply to ${name}`, ariaLabel: `Reply to ${name}`, autocomplete: 'off' });
    reply.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.code === 'Escape') { e.preventDefault(); this.dismiss(); } });
    reply.addEventListener('keyup', (e) => e.stopPropagation());
    reply.addEventListener('focus', () => { this.alertHeld = true; clearTimeout(this.alertTimer); });
    reply.addEventListener('blur', () => { this.alertHeld = false; this.armAlert(); });
    const send = () => { const t = reply.value.trim(); if (t && this.chat.say(`@${name} ${t}`.slice(0, CHAT_MAX))) this.dismiss(); };
    this.alert.replaceChildren(
      h('header', {}, h('em.at-icon', {}, '@'), h('span.who', {}, h('b', { style: `color:${colorOf(l.c, name)}` }, name), h('small', {}, 'mentioned you')), this.alertCount > 1 ? h('small.more', {}, `+${this.alertCount - 1}`) : '',
        h('button.x', { type: 'button', ariaLabel: 'Dismiss', onclick: () => this.dismiss() }, '✕')),
      h('button.body', { type: 'button', title: 'Open chat', onclick: () => { this.dismiss(); this.toggle(true); } }, h('span', {}, ...this.text(rest || 'sent a GIF')), gif ? h('img', { src: gif.src, alt: 'GIF', referrerPolicy: 'no-referrer', loading: 'lazy' }) : ''),
      h('form.reply', { onsubmit: (e: Event) => { e.preventDefault(); send(); } }, reply, h('button', { type: 'submit' }, 'Reply'))); 
    this.alert.hidden = false; this.alert.classList.remove('in'); void this.alert.offsetWidth; this.alert.classList.add('in');
    this.armAlert(); this.onMention?.();
    if (document.hidden) this.flashTitle(`@ ${name} mentioned you`);
  }
  private armAlert() { clearTimeout(this.alertTimer); this.alert.classList.toggle('held', this.alertHeld); if (!this.alertHeld) this.alertTimer = window.setTimeout(() => this.dismiss(), ALERT_MS); }
  private dismiss() { clearTimeout(this.alertTimer); this.alert.hidden = true; this.alertHeld = false; this.alertCount = 0; if (this.alert.contains(document.activeElement)) (document.activeElement as HTMLElement).blur(); }
  /** While the game is in the background, the tab title takes turns with who mentioned this player. */
  private flashTitle(t: string) {
    if (!this.titleFlash) this.title = document.title;
    clearInterval(this.titleFlash); let on = false;
    this.titleFlash = window.setInterval(() => { on = !on; document.title = on ? t : this.title; }, 1200);
    const stop = () => { if (document.hidden) return; clearInterval(this.titleFlash); this.titleFlash = 0; document.title = this.title; document.removeEventListener('visibilitychange', stop); };
    document.addEventListener('visibilitychange', stop);
  }

  private submit() {
    const text = this.input.value, sent = this.chat.say(text); if (sent) this.input.value = ''; this.send.disabled = !this.input.value.trim();
    this.closeTags();
    // In a race: sent, or Enter on an empty box, goes straight back to driving.
    if (this.inRace && (sent || !text.trim())) this.toggle(false);
  }

  // @ suggestions: the text after the last @ before the caret, matched against who is online.
  private query() { const v = this.input.value.slice(0, this.input.selectionStart ?? this.input.value.length), m = /(^|\s)@([^@\n]{0,16})$/.exec(v); return m ? { at: v.length - m[2].length - 1, q: m[2].toLowerCase() } : null; }
  private suggest() {
    const q = this.query(), me = this.me().toLowerCase();
    // Online first, then whoever spoke lately (newest first); each name once, never this player.
    const seen = new Set([me]), names: string[] = [];
    for (const n of [...this.chat.who.map((w) => w.name), ...[...this.chat.lines].reverse().map((l) => l.name)]) if (!seen.has(n.toLowerCase())) { seen.add(n.toLowerCase()); names.push(n); }
    // Spaces don't count, so "@claudebot" finds "Claude Bot A".
    const flat = (t: string) => t.toLowerCase().replace(/\s+/g, ''), f = q ? flat(q.q) : '';
    this.picks = !q ? [] : [...names.filter((n) => flat(n).startsWith(f)), ...names.filter((n) => !flat(n).startsWith(f) && flat(n).includes(f))].slice(0, 6);
    this.pickAt = 0; this.drawTags();
  }
  private drawTags() {
    this.tags.hidden = !this.picks.length;
    this.tags.replaceChildren(...this.picks.map((n, i) => h(i === this.pickAt ? 'li.on' : 'li', { role: 'option', ariaSelected: String(i === this.pickAt), style: `--c:${this.colorFor(n)}`, onmousedown: (e: Event) => { e.preventDefault(); this.take(n); } }, '@', h('b', {}, n), this.statusChip(n))));
  }
  private take(name: string) {
    const q = this.query(); if (!q) return;
    const v = this.input.value, end = this.input.selectionStart ?? v.length, put = `@${name} `;
    this.input.value = (v.slice(0, q.at) + put + v.slice(end)).slice(0, CHAT_MAX); this.send.disabled = false;
    const at = Math.min(q.at + put.length, CHAT_MAX); this.input.setSelectionRange(at, at); this.closeTags(); this.input.focus();
  }
  /** A small chip saying a player is racing or in a lobby, or nothing. */
  private statusChip(name: string) { const s = this.chat.who.find((w) => w.name.toLowerCase() === name.toLowerCase())?.s, t = statusWord(s); return t ? h(`small.ps.ps-${s}`, {}, t) : ''; }
  private closeTags() { this.picks = []; this.tags.hidden = true; }

  private wipeClick() {
    if (!this.armed) { this.wipe.textContent = 'Clear for everyone?'; this.wipe.classList.add('armed'); this.armed = window.setTimeout(() => this.disarm(), 3000); return; }
    this.chat.clear(); this.disarm();
  }
  private disarm() { clearTimeout(this.armed); this.armed = 0; this.wipe.textContent = 'Clear'; this.wipe.classList.remove('armed'); }

  /** A name's colour: as they picked it if they are online or spoke lately, else the one from their name. */
  private colorFor(name: string) {
    const n = name.toLowerCase(), w = this.chat.who.find((x) => x.name.toLowerCase() === n) ?? [...this.chat.lines].reverse().find((l) => l.name.toLowerCase() === n);
    return colorOf(w?.c, name);
  }
  /** The text with each @name of someone online or in the chat shown in their colour. */
  private text(t: string) {
    const names = [...new Set([...this.chat.who.map((w) => w.name), ...this.chat.lines.map((l) => l.name)])].sort((a, b) => b.length - a.length), low = t.toLowerCase();
    const out: (string | HTMLElement)[] = []; let from = 0;
    for (let i = t.indexOf('@'); i >= 0; i = t.indexOf('@', i + 1)) {
      if (i > 0 && WORDY.test(t[i - 1])) continue;
      const n = names.find((x) => low.startsWith(x.toLowerCase(), i + 1) && !WORDY.test(t[i + 1 + x.length] ?? ''));
      if (!n) continue;
      out.push(t.slice(from, i), h(n.toLowerCase() === this.me().toLowerCase() ? 'mark.at.you' : 'mark.at', { style: `--c:${this.colorFor(n)}` }, '@' + t.slice(i + 1, i + 1 + n.length)));
      from = i = i + 1 + n.length; i--;
    }
    out.push(t.slice(from)); return out;
  }
  private mentionsMe(l: ChatLine) { const me = this.me().toLowerCase(), low = l.text.toLowerCase(); let i = low.indexOf('@' + me); while (i >= 0) { if ((i === 0 || !WORDY.test(l.text[i - 1])) && !WORDY.test(l.text[i + 1 + me.length] ?? '')) return true; i = low.indexOf('@' + me, i + 1); } return false; }

  private line(l: ChatLine) {
    const cls = `li${l.name === this.me() ? '.mine' : ''}${l.name !== this.me() && this.mentionsMe(l) ? '.you' : ''}`;
    const gif = gifOf(l.text), lap = ghostOf(l.text), link = gif?.link ?? lap?.link, rest = link ? l.text.replace(link, '').trim() : l.text, feed = this.inRace && !this.open;
    const li = h(cls, { title: clock(l.t) }, h('b', { style: `color:${colorOf(l.c, l.name)}` }, l.name), ' ', h('span', {}, ...this.text(rest)), gif && feed ? h('em.gif-tag', {}, 'GIF') : '');
    if (gif && !feed) li.append(this.closed.has(l.id) ? h('button.gif-closed', { type: 'button', onclick: () => { this.closed.delete(l.id); li.replaceWith(this.line(l)); } }, 'GIF hidden · show') : this.gif(l, gif.src));
    if (lap && !feed) li.append(h('button.lap-card', { type: 'button', disabled: this.inRace, onclick: () => { this.toggle(false); this.onGhost?.(lap.id); } }, h('i'), h('span', {}, h('b', {}, 'Race this ghost'), h('small', {}, this.inRace ? 'After this race' : `Beat ${l.name === this.me() ? 'your own' : `${l.name}’s`} lap`))));
    // The race feed lets each line fade on its own; an open chat keeps them all.
    if (this.inRace && !this.open) { const left = FEED_MS - (Date.now() - l.t); if (left <= 0) li.classList.add('gone'); else li.style.animationDelay = `${-(FEED_MS - left)}ms`; }
    return li;
  }
  /** An animated GIF in the chat: fades in once loaded, a ✕ hides it (for this player only), a broken one says so. */
  private gif(l: ChatLine, src: string) {
    const img = h<HTMLImageElement>('img', { alt: 'GIF', loading: 'lazy', decoding: 'async', referrerPolicy: 'no-referrer', draggable: false });
    const box = h('figure.chat-gif', {}, img, h('button.x', { type: 'button', ariaLabel: 'Hide GIF', title: 'Hide GIF', onclick: () => { this.closed.add(l.id); box.closest('li')?.replaceWith(this.line(l)); } }, '✕'));
    img.onload = () => { const end = this.list.scrollHeight - this.list.scrollTop - this.list.clientHeight < img.clientHeight + 60; box.classList.add('ready'); if (end) this.list.scrollTop = this.list.scrollHeight; };
    img.onerror = () => { box.classList.add('broken'); box.replaceChildren(h('span', {}, 'GIF could not load')); };
    img.src = src;
    return box;
  }
  private draw() {
    const ls = this.inRace && !this.open ? this.chat.lines.slice(-5) : this.chat.lines;
    this.list.replaceChildren(...(ls.length || this.inRace ? ls.map((l) => this.line(l)) : [h('li.empty', {}, 'No messages yet. Say hi!')]));
  }
  private drawPill() {
    // A small speech bubble, the word, the shortcut key.
    const icon = svg('svg', { viewBox: '0 0 20 20', class: 'glyph', ariaHidden: 'true' }, svg('path', { d: 'M4 4.5h12a1.5 1.5 0 0 1 1.5 1.5v6.5a1.5 1.5 0 0 1-1.5 1.5H9l-3.5 3v-3H4a1.5 1.5 0 0 1-1.5-1.5V6A1.5 1.5 0 0 1 4 4.5Z' }));
    this.pill.replaceChildren(icon, h('span', {}, 'Chat'), this.taken(CHAT_KEY) ? '' : h('kbd', {}, 'Y'), this.unread ? h(this.tagged ? 'em.at-me' : 'em', {}, this.tagged ? '@' : this.unread > 99 ? '99+' : String(this.unread)) : '');
    this.pill.classList.toggle('off', !this.chat.connected);
    this.pill.title = this.taken(CHAT_KEY) ? 'Chat' : 'Chat (Y)';
    this.pill.ariaLabel = this.tagged ? 'Chat, someone mentioned you' : this.unread ? `Chat, ${this.unread} new` : 'Chat';
  }

  private update(fresh?: ChatLine) {
    if (this.open) this.wipe.hidden = this.inRace || online < 0 || !this.chat.connected;
    if (!this.chat.lines.length) { this.unread = 0; this.tagged = false; }
    if (fresh && !this.inRace && !this.open && fresh.name !== this.me()) { this.unread++; if (this.mentionsMe(fresh)) { this.tagged = true; if (!this.el.hidden) this.mentioned(fresh); } }
    const end = this.list.scrollHeight - this.list.scrollTop - this.list.clientHeight < 40;
    if (fresh && (this.open || this.inRace) && !this.list.querySelector('.empty')) {
      this.list.append(this.line(fresh)); const max = this.inRace && !this.open ? 5 : 60;
      while (this.list.children.length > max) this.list.firstElementChild!.remove();
    } else this.draw();
    if (this.open && (end || fresh?.name === this.me())) this.list.scrollTop = this.list.scrollHeight;
    this.drawPill();
  }
}
