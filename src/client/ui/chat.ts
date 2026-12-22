import { CHAT_COLORS, CHAT_MAX, colorFor, type ChatLine } from '../../shared/chat';
import type { GlobalChat } from '../net/chat';
import { online } from '../net/client';
import { h, svg } from './dom';

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
/** In a race a line stays in the feed this long, then fades. */
const FEED_MS = 9000;
/** Opens the chat from anywhere. */
const CHAT_KEY = 'KeyY';
const colorOf = (c: number | undefined, name: string) => CHAT_COLORS[c ?? colorFor(name)] ?? CHAT_COLORS[colorFor(name)];
/** A letter or digit, which an @name must not run into. */
const WORDY = /[\p{L}\p{N}_]/u;

/** The global chat. On menus: a "Chat" button top right that opens the list with a box to write in. In a race: the
 *  newest lines show over the minimap and fade; Enter opens the box, Enter sends and goes back to driving.
 *  Every player has a name colour, picked from the palette by the dot in the header. Typing @ suggests who is online;
 *  a line that names this player stands out. Text is always shown as text. */
export class ChatDock {
  readonly el = h('aside.chat', { ariaLabel: 'Chat' });
  private open = false; private unread = 0; private tagged = false; private inRace = false;
  private list = h('ol.lines', { ariaLive: 'polite' });
  private input = h<HTMLInputElement>('input', { type: 'text', maxLength: CHAT_MAX, placeholder: 'Message, @ to mention', ariaLabel: 'Chat message', autocomplete: 'off', spellcheck: true });
  private tags = h('ul.mentions', { hidden: true, role: 'listbox', ariaLabel: 'Mention someone' });
  private picks: string[] = []; private pickAt = 0;
  private send = h<HTMLButtonElement>('button.send', { type: 'submit', disabled: true }, 'Send');
  private pill = h<HTMLButtonElement>('button.pill', { ariaExpanded: 'false', onclick: () => this.toggle() });
  private hint = h('p.hint', {}, h('kbd', {}, 'Enter'), ' or ', h('kbd', {}, 'Y'), ' to chat');
  private swatch = h<HTMLButtonElement>('button.me', { ariaLabel: 'Your name colour', title: 'Your name colour', onclick: () => this.colors.toggleAttribute('hidden') });
  private colors = h('div.colors', { hidden: true, role: 'group', ariaLabel: 'Pick your name colour' });
  private panel: HTMLElement;
  /** Owner only (same rule as the online count). Asks once more before it wipes the chat for everyone. */
  private wipe = h<HTMLButtonElement>('button.wipe', { hidden: true, onclick: () => this.wipeClick() }, 'Clear');
  private armed = 0;

  constructor(private chat: GlobalChat, private me: () => string, private setColor: (c: number) => void, private taken: (code: string) => boolean = () => false) {
    const form = h<HTMLFormElement>('form', { onsubmit: (e: Event) => { e.preventDefault(); this.submit(); } }, this.tags, this.input, this.send);
    this.input.addEventListener('keydown', (e) => this.key(e));
    this.input.addEventListener('keyup', (e) => e.stopPropagation());
    this.input.addEventListener('input', () => { this.suggest(); this.send.disabled = !this.input.value.trim(); });
    this.input.addEventListener('blur', () => setTimeout(() => this.closeTags(), 150));
    this.panel = h('div.chat-panel', {},
      h('header', {}, h('b', {}, 'Chat'), this.swatch, this.wipe, h('button.close', { ariaLabel: 'Close chat', onclick: () => this.toggle(false) }, '✕')),
      this.colors, this.list, form, this.hint);
    this.el.append(this.pill, this.panel);
    // Shortcuts: Y opens the chat on any screen (unless the player put a control on Y); in a race Enter does too.
    addEventListener('keydown', (e) => {
      if (this.open || this.el.hidden || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.target as HTMLElement).closest?.('input,select,textarea')) return;
      const y = e.code === CHAT_KEY && !this.taken(CHAT_KEY), enter = this.inRace && (e.code === 'Enter' || e.code === 'NumpadEnter');
      if (!y && !enter) return;
      e.preventDefault(); e.stopPropagation(); this.toggle(true);
    }, true);
    chat.onChange = (fresh) => this.update(fresh);
    chat.onSlow = () => { this.input.value = ''; this.input.placeholder = 'Too fast, wait a moment'; setTimeout(() => (this.input.placeholder = 'Message, @ to mention'), 3000); };
    this.drawColors(); this.draw(); this.drawPill();
  }

  /** Races show the chat as a fading feed over the minimap instead of the button. */
  set race(v: boolean) { this.inRace = v; this.toggle(false); this.el.classList.toggle('race', v); this.draw(); }

  toggle(v = !this.open) {
    this.open = v; this.el.classList.toggle('open', v); this.pill.ariaExpanded = String(v);
    if (v) { this.unread = 0; this.tagged = false; this.wipe.hidden = this.inRace || online < 0 || !this.chat.connected; this.draw(); this.list.scrollTop = this.list.scrollHeight; requestAnimationFrame(() => this.input.focus()); }
    else { this.disarm(); this.closeTags(); this.colors.hidden = true; this.input.value = ''; this.send.disabled = true; if (this.el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur(); this.draw(); }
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
    this.tags.replaceChildren(...this.picks.map((n, i) => h(i === this.pickAt ? 'li.on' : 'li', { role: 'option', ariaSelected: String(i === this.pickAt), style: `--c:${this.colorFor(n)}`, onmousedown: (e: Event) => { e.preventDefault(); this.take(n); } }, '@', h('b', {}, n))));
  }
  private take(name: string) {
    const q = this.query(); if (!q) return;
    const v = this.input.value, end = this.input.selectionStart ?? v.length, put = `@${name} `;
    this.input.value = (v.slice(0, q.at) + put + v.slice(end)).slice(0, CHAT_MAX); this.send.disabled = false;
    const at = Math.min(q.at + put.length, CHAT_MAX); this.input.setSelectionRange(at, at); this.closeTags(); this.input.focus();
  }
  private closeTags() { this.picks = []; this.tags.hidden = true; }

  private drawColors() {
    const mine = this.chat.color;
    this.swatch.style.setProperty('--c', CHAT_COLORS[mine]);
    this.colors.replaceChildren(...CHAT_COLORS.map((c, i) => h(i === mine ? 'button.on' : 'button', { style: `--c:${c}`, ariaLabel: `Colour ${i + 1}`, ariaPressed: String(i === mine),
      onclick: () => { this.setColor(i); this.drawColors(); this.draw(); this.colors.hidden = true; this.input.focus(); } })));
  }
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
    const li = h(cls, { title: clock(l.t) }, h('b', { style: `color:${colorOf(l.c, l.name)}` }, l.name), ' ', h('span', {}, ...this.text(l.text)));
    // The race feed lets each line fade on its own; an open chat keeps them all.
    if (this.inRace && !this.open) { const left = FEED_MS - (Date.now() - l.t); if (left <= 0) li.classList.add('gone'); else li.style.animationDelay = `${-(FEED_MS - left)}ms`; }
    return li;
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
    if (fresh && !this.inRace && !this.open && fresh.name !== this.me()) { this.unread++; if (this.mentionsMe(fresh)) this.tagged = true; }
    const end = this.list.scrollHeight - this.list.scrollTop - this.list.clientHeight < 40;
    if (fresh && (this.open || this.inRace) && !this.list.querySelector('.empty')) {
      this.list.append(this.line(fresh)); const max = this.inRace && !this.open ? 5 : 60;
      while (this.list.children.length > max) this.list.firstElementChild!.remove();
    } else this.draw();
    if (this.open && (end || fresh?.name === this.me())) this.list.scrollTop = this.list.scrollHeight;
    this.drawColors(); this.drawPill();
  }
}
