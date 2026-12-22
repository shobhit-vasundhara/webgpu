import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import express from 'express';
import { DEFAULT_PORT, ROOM_NAME } from '../shared/constants';
import { ipOf, logPlayer, word } from './log';
import { RaceRoom } from './room';
import { ChatRoom } from './chat';
import { CHAT_ROOM } from '../shared/chat';

const port = Number(process.env.PORT ?? DEFAULT_PORT);
const app = express();
app.disable('x-powered-by');
// The host's own browser asks for a Wi-Fi address to share. Anyone reaching us by another name only learns that we are up.
app.get('/health', (q, r) => {
  const local = /^(localhost|127\.0\.0\.1)(:|$)/.test(q.headers.host ?? '') && !q.headers['x-forwarded-for'];
  r.json({ ok: true, ...(local && { lan: Object.values(networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map((a) => a!.address) }) });
});

// Live player count for the owner's home screen. Each open tab checks in every 20 s with a random id; an id quiet for 45 s drops out.
interface Visitor { t: number; name: string; device: string; os: string; ip?: string }
const seen = new Map<string, Visitor>();
const drop = (id: string, why: string) => { const v = seen.get(id); if (v) { seen.delete(id); logPlayer('game left', v.name, v.ip, `(${why})`); } };
const sweep = () => { const now = Date.now(); for (const [id, v] of seen) if (now - v.t > 45000) drop(id, 'no signal for 45 s'); };
setInterval(sweep, 15000).unref(); // so the last visitor's exit is logged too, when nobody is left to ask
// A closing tab says goodbye so it leaves the list at once instead of after 45 s.
app.post('/online/bye', (q, r) => { drop(String(q.query.id ?? ''), 'closed the page'); r.set('Access-Control-Allow-Origin', '*').end(); });
app.get('/online', (q, r) => {
  sweep();
  const id = String(q.query.id ?? ''), old = seen.get(id);
  if (/^[a-z0-9]{8,16}$/.test(id) && (old || seen.size < 20000)) {
    const v: Visitor = { t: Date.now(), name: word(q.query.name, 16), device: word(q.query.device, 10), os: word(q.query.os, 10), ip: ipOf(q) };
    seen.set(id, v);
    if (!old) logPlayer('game joined', v.name, v.ip, `${v.device} ${v.os}`.trim());
    else if (old.name !== v.name) logPlayer('game renamed', v.name, v.ip, `was="${old.name || 'no name yet'}"`);
  }
  // Only the owner sees who is online: this machine itself, or the owner's driver name. Everyone else gets -1, which hides the count.
  const direct = !q.headers['x-forwarded-for'] && /^(::1|(::ffff:)?127\.0\.0\.1)$/.test(q.socket.remoteAddress ?? '');
  r.set('Access-Control-Allow-Origin', '*').set('Cache-Control', 'no-store');
  if (!direct && word(q.query.name, 16).toLowerCase() !== 'shobhit') { r.json({ n: -1, list: [] }); return; }
  const list = [...seen.values()].slice(0, 30).map(({ name, device, os }) => ({ name, device, os }));
  r.json({ n: seen.size, list });
});

// In production one process serves both the game files and the sockets.
const client = fileURLToPath(new URL('../client', import.meta.url));
if (existsSync(client)) {
  app.use('/assets', express.static(client + '/assets', { maxAge: '1h' }));
  app.use(express.static(client, { maxAge: 0, extensions: ['html'] }));
}
const http = createServer(app);
const server = new Server({ transport: new WebSocketTransport({ server: http, pingInterval: 4000, pingMaxRetries: 3, maxPayload: 4096, perMessageDeflate: false }), greet: false });
server.define(ROOM_NAME, RaceRoom);
server.define(CHAT_ROOM, ChatRoom);
await server.listen(port);
console.log(`Apex Horizon server on http://localhost:${port}`);
