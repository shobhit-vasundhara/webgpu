import { Room, matchMaker, type AuthContext, type Client } from '@colyseus/core';
import { CHAT_MAX, cleanColor, cleanStatus, type ChatStatus, type ChatInvite, type ChatLine, type ChatWho } from '../shared/chat';
import { MAX_PLAYERS } from '../shared/constants';
import { TRACKS } from '../shared/tracks';
import { news, newsFor } from './ghosts';
import { logPlayer, word } from './log';

/** The last lines, kept across rooms so a quiet server still greets newcomers with what was said. Memory only. */
const history: ChatLine[] = [];
let seq = 0;

interface Who { name: string; c: number; s: ChatStatus; ip?: string; said: number[]; invited: number[]; direct: boolean }

/** One chat for everyone who has the game open, whatever screen or race they are in. Every tab joins it on load.
 *  Text is plain: clients show it as text, never as markup. Each player may send 5 lines per 10 s. */
export class ChatRoom extends Room {
  maxClients = 2000;
  autoDispose = false;
  private who = new Map<string, Who>();

  onCreate() {
    this.maxMessagesPerSecond = 10; news.onNew = (name) => this.deliver(name);
    this.onMessage('say', (c: Client, v: unknown) => this.say(c, v));
    this.onMessage('clear', (c: Client) => this.clear(c));
    this.onMessage('invite', (c: Client, v: { to?: unknown; room?: unknown }) => this.invite(c, v));
    // The player's name, colour and where they are (menus, lobby, race), after any of them changes.
    this.onMessage('me', (c: Client, v: { name?: unknown; c?: unknown; s?: unknown }) => {
      const w = this.who.get(c.sessionId); if (!w) return;
      const n = word(v?.name, 16); if (n && n !== w.name) { w.name = n; this.deliver(n); } w.c = cleanColor(v?.c, w.name); w.s = cleanStatus(v?.s); this.roll();
    });
  }
  /** `direct`: this very machine, not through the host's proxy. Same rule as the owner's online count. */
  onAuth(_c: Client, _o: unknown, ctx: AuthContext) {
    const proxied = ['x-real-ip', 'x-forwarded-for', 'x-client-ip'].some((k) => ctx.headers.get(k));
    return { ip: ctx.ip, direct: !proxied && /^(::1|(::ffff:)?127\.0\.0\.1)$/.test(ctx.ip ?? '') };
  }
  onJoin(c: Client, o: { name?: unknown; c?: unknown; s?: unknown }, auth?: { ip?: string; direct?: boolean }) {
    const name = word(o?.name, 16) || 'Driver';
    this.who.set(c.sessionId, { name, c: cleanColor(o?.c, name), s: cleanStatus(o?.s), ip: auth?.ip, said: [], invited: [], direct: !!auth?.direct });
    c.send('history', history); this.roll(); this.deliver(name);
  }
  /** Tells a player that somebody beat a lap they shared, on every tab they have open; kept for later when they have none. */
  private deliver(name: string) {
    const to = this.clients.filter((c) => this.who.get(c.sessionId)?.name.toLowerCase() === name.toLowerCase()); if (!to.length) return;
    for (const n of newsFor(name)) for (const c of to) c.send('beaten', n);
  }
  onLeave(c: Client) { this.who.delete(c.sessionId); this.roll(); }
  /** The host of a friends room asks a player to join it. Only the room's host may (checked against the room
   *  itself), only while it is open in the lobby, 10 a minute. Every tab open under that name gets it. Answers
   *  the sender with 'invited' { to, ok }: ok false when nobody by that name has the game open. */
  private invite(c: Client, v: { to?: unknown; room?: unknown }) {
    const w = this.who.get(c.sessionId), to = word(v?.to, 16), code = typeof v?.room === 'string' ? v.room.slice(0, 32) : '';
    if (!w || !to || !code) return;
    const now = Date.now(); w.invited = w.invited.filter((t) => now - t < 60000);
    if (w.invited.length >= 10) { c.send('slow'); return; }
    const room = matchMaker.getLocalRoomById(code) as unknown as { state?: { host: string; phase: string; track: string; laps: number; players: Map<string, { name: string }> } } | undefined;
    const st = room?.state, host = st?.players.get(st.host);
    if (!st || !host || host.name.toLowerCase() !== w.name.toLowerCase() || st.phase !== 'lobby') return;
    w.invited.push(now);
    const card: ChatInvite = { from: w.name, room: code, track: TRACKS[st.track]?.name ?? st.track, trackId: st.track, laps: st.laps, players: st.players.size, max: MAX_PLAYERS };
    let ok = false;
    for (const other of this.clients) { const o = this.who.get(other.sessionId); if (o && other !== c && o.name.toLowerCase() === to.toLowerCase()) { other.send('invite', card); ok = true; } }
    c.send('invited', { to, ok });
    if (ok) logPlayer('invite', w.name, w.ip, `to ${to}, room ${code}`);
  }
  /** Who has the chat open, one entry per name with where they are, for @ suggestions and invites. */
  private rolling = false;
  private roll() {
    if (this.rolling) return; this.rolling = true;
    this.clock.setTimeout(() => {
      this.rolling = false; const seen = new Map<string, ChatWho>();
      // One entry per name; with tabs in different places, the busiest one counts (race, then lobby).
      const rank = { menu: 0, lobby: 1, race: 2 };
      for (const w of this.who.values()) { const k = w.name.toLowerCase(), had = seen.get(k); if (!had || rank[w.s] > rank[had.s]) seen.set(k, { name: w.name, c: w.c, s: w.s }); }
      this.broadcast('who', [...seen.values()].slice(0, 300));
    }, 400);
  }

  /** The owner (this machine, or the owner's driver name) wipes the history for everyone. Anyone else is ignored. */
  private clear(c: Client) {
    const w = this.who.get(c.sessionId); if (!w || !(w.direct || w.name.toLowerCase() === 'shobhit')) return;
    history.length = 0;
    logPlayer('chat cleared', w.name, w.ip);
    this.broadcast('cleared', 1);
  }

  private say(c: Client, v: unknown) {
    const w = this.who.get(c.sessionId); if (!w) return;
    const text = word(v, CHAT_MAX).replace(/\s+/g, ' '); if (!text) return;
    const now = Date.now(); w.said = w.said.filter((t) => now - t < 10000);
    if (w.said.length >= 5) { c.send('slow', 1); return; }
    w.said.push(now);
    const line: ChatLine = { id: ++seq, name: w.name, text, t: now, c: w.c };
    history.push(line); if (history.length > 60) history.shift();
    logPlayer('chat', w.name, w.ip, JSON.stringify(text));
    this.broadcast('line', line);
  }
}
