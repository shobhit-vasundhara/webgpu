import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import express from 'express';
import { DEFAULT_PORT, ROOM_NAME } from '../shared/constants';
import { RaceRoom } from './room';

const port = Number(process.env.PORT ?? DEFAULT_PORT);
const app = express();
app.disable('x-powered-by');
// The host's own browser asks for a Wi-Fi address to share. Anyone reaching us by another name only learns that we are up.
app.get('/health', (q, r) => {
  const local = /^(localhost|127\.0\.0\.1)(:|$)/.test(q.headers.host ?? '') && !q.headers['x-forwarded-for'];
  r.json({ ok: true, ...(local && { lan: Object.values(networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map((a) => a!.address) }) });
});

// Live player count for the home screen. Each open tab checks in every 20 s with a random id; an id quiet for 45 s drops out.
const seen = new Map<string, { t: number; name: string; device: string; os: string }>();
const word = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);
// A closing tab says goodbye so it leaves the list at once instead of after 45 s.
app.post('/online/bye', (q, r) => { seen.delete(String(q.query.id ?? '')); r.set('Access-Control-Allow-Origin', '*').end(); });
app.get('/online', (q, r) => {
  const now = Date.now(), id = String(q.query.id ?? '');
  if (/^[a-z0-9]{8,16}$/.test(id) && (seen.has(id) || seen.size < 20000)) seen.set(id, { t: now, name: word(q.query.name, 16), device: word(q.query.device, 10), os: word(q.query.os, 10) });
  for (const [k, v] of seen) if (now - v.t > 45000) seen.delete(k);
  const list = [...seen.values()].slice(0, 30).map(({ name, device, os }) => ({ name, device, os }));
  r.set('Access-Control-Allow-Origin', '*').set('Cache-Control', 'no-store').json({ n: seen.size, list });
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
await server.listen(port);
console.log(`Apex Horizon server on http://localhost:${port}`);
