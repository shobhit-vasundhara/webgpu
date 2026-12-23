import { Client, type Room } from '@colyseus/sdk';
import { CHAT_ROOM, cleanColor, type ChatStatus, type ChatInvite, type ChatLine, type ChatWho } from '../../shared/chat';
import type { Beaten } from '../../shared/ghost';
import { serverUrl } from './client';

/** One GIF in the picker: a small moving preview and its size. */
export interface GifHit { id: string; title: string; preview: string; w: number; h: number }

/** The global chat: joined once when the game opens, rejoined on its own after the server or the network drops. */
export class GlobalChat {
  lines: ChatLine[] = [];
  /** Who has the chat open now, for @ suggestions. */
  who: ChatWho[] = [];
  connected = false;
  onChange?: (fresh?: ChatLine) => void;
  /** The server asked this player to slow down. */
  onSlow?: () => void;
  /** Someone invited this player to their friends room. */
  onInvite?: (i: ChatInvite) => void;
  /** Somebody beat a lap this player shared. */
  onBeaten?: (b: Beaten) => void;
  /** Answer to an invite this player sent: ok false when that player is not online. */
  onInvited?: (to: string, ok: boolean) => void;
  /** Fires when the online list changes. */
  onWho?: () => void;
  private room?: Room;
  private wait = 1000;
  private sent = '';

  /** `me`: this player's name, chosen colour (or undefined: one from the name) and where they are. */
  constructor(private me: () => { name: string; c?: number; s: ChatStatus }) { void this.connect(); }
  get color() { const m = this.me(); return cleanColor(m.c, m.name); }

  private async connect() {
    try {
      const room = await new Client(serverUrl()).joinOrCreate(CHAT_ROOM, { name: this.me().name, c: this.color, s: this.me().s });
      this.room = room; this.connected = true; this.wait = 1000; this.sent = this.key();
      room.onMessage('history', (h: ChatLine[]) => { this.lines = h.slice(-60); this.onChange?.(); });
      room.onMessage('line', (l: ChatLine) => { this.lines.push(l); if (this.lines.length > 60) this.lines.shift(); this.onChange?.(l); });
      room.onMessage('who', (w: ChatWho[]) => { this.who = Array.isArray(w) ? w : []; this.onWho?.(); });
      room.onMessage('invite', (i: ChatInvite) => this.onInvite?.(i));
      room.onMessage('beaten', (b: Beaten) => this.onBeaten?.(b));
      room.onMessage('invited', (r: { to: string; ok: boolean }) => this.onInvited?.(r.to, r.ok));
      room.onMessage('slow', () => this.onSlow?.());
      room.onMessage('cleared', () => { this.lines = []; this.onChange?.(); });
      room.onLeave(() => { this.room = undefined; this.connected = false; this.onChange?.(); this.retry(); });
      this.onChange?.();
    } catch { this.retry(); }
  }
  private retry() { setTimeout(() => void this.connect(), this.wait); this.wait = Math.min(this.wait * 2, 30000); }
  private key() { return `${this.me().name}|${this.color}|${this.me().s}`; }

  say(text: string) { const t = text.trim(); if (t && this.room) this.room.send('say', t); return !!(t && this.room); }
  /** Host only: asks `to` to join friends room `room`. The server checks this player hosts it. */
  invite(to: string, room: string) { this.room?.send('invite', { to, room }); return !!this.room; }
  /** Owner only: the server ignores it from anyone else. */
  clear() { this.room?.send('clear'); }
  /** The player's name, colour or place may have changed: tell the server when it did. */
  sync() { const k = this.key(); if (k !== this.sent && this.room) { this.sent = k; this.room.send('me', { name: this.me().name, c: this.color, s: this.me().s }); } }
  /** GIFs from GIPHY for the picker: trending when `q` is empty. 'off' when the server has no GIPHY key. */
  async gifs(q: string): Promise<GifHit[] | 'off' | 'error'> {
    try {
      const r = await fetch(`${serverUrl()}/gifs?q=${encodeURIComponent(q.trim())}`, { cache: 'no-store' });
      if (r.status === 503) return 'off';
      return r.ok ? await r.json() as GifHit[] : 'error';
    } catch { return 'error'; }
  }
  /** Posts a GIPHY GIF by its id, as a short link every chat shows as the GIF. */
  sendGif(id: string) { return /^[A-Za-z0-9]+$/.test(id) && this.say(`https://i.giphy.com/${id}.gif`); }
}
