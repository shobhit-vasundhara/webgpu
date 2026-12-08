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
