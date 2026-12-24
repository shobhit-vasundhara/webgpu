import { Client, type Room } from '@colyseus/sdk';
import { DEFAULT_PORT, ROOM_NAME } from '../../shared/constants';
import { RoomState, type JoinOptions } from '../../shared/protocol';

export type RaceRoomClient = Room<any, RoomState>;
const TOKEN = 'apex-horizon:reconnect';

/** Dev serves the page from Vite, so sockets go to the game server's own port; production shares one origin. */
export function serverUrl() {
  const env = import.meta.env.VITE_SERVER_URL as string | undefined;
  if (env) return env;
  return import.meta.env.DEV ? `${location.protocol}//${location.hostname}:${DEFAULT_PORT}` : location.origin;
}
/** Players online now, or -1 until the server answers and for everyone but the owner. The home screen shows it in any `.online-count` element. */
export let online = -1;
/** Whether friend rooms deal random cars, for the owner's switch in the admin panel. Only the owner is told. */
export let randomCars = true;
/** Owner only: switches it for every friend room. Resolves to whether the server took it. */
export async function setRandomCars(on: boolean) {
  try { const r = await fetch(`${serverUrl()}/rules/random-cars?${new URLSearchParams({ on: on ? '1' : '0', name: presence.name })}`, { method: 'POST' }); if (r.ok) randomCars = (await r.json()).random; return r.ok; } catch { return false; }
}
/** Who is online, for the tooltip on the count. */
export let players: { name: string; device: string; os: string; s?: string }[] = [];
/** The app sets this so the count can list this player by name, and where they are. */
export const presence = { name: '', s: 'menu' as 'menu' | 'lobby' | 'race' };
// One id per browser, kept across reloads and shared by its tabs, so a device counts once.
const me = (() => { const k = 'apex-horizon:device'; try { let v = localStorage.getItem(k); if (!v || !/^[a-z0-9]{8,16}$/.test(v)) { v = Math.random().toString(36).slice(2, 12).padEnd(10, '0'); localStorage.setItem(k, v); } return v; } catch { return Math.random().toString(36).slice(2, 12).padEnd(10, '0'); } })();
const ua = navigator.userAgent;
const os = /Windows/.test(ua) ? 'Windows' : /iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'iOS' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Android/.test(ua) ? 'Android' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'Other';
const device = /iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua)) || (os === 'iOS' && !/iPhone/.test(ua)) ? 'Tablet' : /Mobi|iPhone|Android/.test(ua) ? 'Phone' : 'Desktop';
/** Fills every `.online-count` element: the count, and a list that opens on hover. */
export function drawOnline() {
  for (const el of document.querySelectorAll<HTMLElement>('.online-count')) {
    if (online < 0) { el.replaceChildren(); continue; }
    const list = document.createElement('ul');
    for (const p of players) { const li = document.createElement('li'), b = document.createElement('b'), i = document.createElement('i'); b.textContent = p.name || 'Driver'; i.textContent = `${p.device} · ${p.os}`; const st = document.createElement('em'); st.className = `ps ps-${p.s ?? 'menu'}`; st.textContent = p.s === 'race' ? 'In race' : p.s === 'lobby' ? 'In lobby' : 'Menu'; li.append(b, st, i); list.append(li); }
    if (online > players.length) { const li = document.createElement('li'); li.textContent = `+${online - players.length} more`; list.append(li); }
    const n = document.createElement('span'), dot = document.createElement('i'), t = document.createElement('b'); t.textContent = `${online} playing`; n.append(dot, t);
    el.replaceChildren(n, list);
  }
}
const show = drawOnline;
/** Sends the check-in now, e.g. right after the player picks a name. */
export function pingNow() { void ping(); }
async function ping() {
  if (document.hidden) return;
  const q = new URLSearchParams({ id: me, name: presence.name, device, os, s: presence.s });
  try { const r = await (await fetch(`${serverUrl()}/online?${q}`, { cache: 'no-store' })).json(); online = r.n; players = r.list ?? []; if (typeof r.random === 'boolean') randomCars = r.random; } catch { online = -1; players = []; }
  show();
}
setTimeout(ping, 1000); setInterval(ping, 20000); addEventListener('pagehide', () => navigator.sendBeacon(`${serverUrl()}/online/bye?id=${me}`)); document.addEventListener('visibilitychange', () => { if (!document.hidden) ping(); });

export class Lobby {
  private client = new Client(serverUrl());
  room?: RaceRoomClient;
  rtt = 0;
  private timer = 0;

  create(o: JoinOptions) { return this.adopt(this.client.create(ROOM_NAME, o, RoomState as any)); }
  join(code: string, o: JoinOptions) { return this.adopt(this.client.joinById(code.trim().toUpperCase(), o, RoomState as any)); }
  /** Rejoins after a page reload. Resolves to undefined when there is nothing to return to. */
  async resume() {
    const t = sessionStorage.getItem(TOKEN); if (!t) return;
    sessionStorage.removeItem(TOKEN);
    try { return await this.adopt(this.client.reconnect(t, RoomState as any)); } catch { return undefined; }
  }
  private async adopt(p: Promise<any>): Promise<RaceRoomClient> {
    const room: RaceRoomClient = await p;
    if (!room.state?.players?.size) await new Promise<void>((r) => room.onStateChange.once(() => r()));
    this.room = room;
    room.reconnection.minUptime = 0; room.reconnection.maxRetries = 20; room.reconnection.maxDelay = 2000;
    const keep = () => sessionStorage.setItem(TOKEN, room.reconnectionToken);
    keep(); room.onReconnect(keep);
    const ping = () => room.connection.isOpen && room.ping((ms) => { this.rtt = this.rtt ? this.rtt * 0.7 + ms * 0.3 : ms; room.send('ping', this.rtt); });
    ping(); clearInterval(this.timer); this.timer = window.setInterval(ping, 1500);
    return room;
  }
  async leave() {
    clearInterval(this.timer); sessionStorage.removeItem(TOKEN);
    const r = this.room; this.room = undefined;
    if (r) { r.removeAllListeners(); await r.leave().catch(() => undefined); }
  }
}
export function joinError(e: unknown) {
  const m = e instanceof Error ? e.message : String(e);
  if (/locked|full/i.test(m)) return 'That room is full or already racing.';
  if (/not found|invalid|expired/i.test(m)) return 'No room with that code. Check it and try again.';
  return 'Cannot reach the race server. Check that it is running.';
}
