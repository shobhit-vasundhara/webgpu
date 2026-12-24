import { existsSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import express from 'express';
import { DEFAULT_PORT, ROOM_NAME } from '../shared/constants';
import { ipOf, logPlayer, word } from './log';
import { RaceRoom } from './room';
import { randomCars, setRandomCars } from './rules';
import { ChatRoom } from './chat';
import { ghostRoutes } from './ghosts';
import { CHAT_ROOM, cleanStatus } from '../shared/chat';

const port = Number(process.env.PORT ?? DEFAULT_PORT);
const app = express();
app.disable('x-powered-by');
// The host's own browser asks for a Wi-Fi address to share. Anyone reaching us by another name only learns that we are up.
app.get('/health', (q, r) => {
  const local = /^(localhost|127\.0\.0\.1)(:|$)/.test(q.headers.host ?? '') && !q.headers['x-forwarded-for'];
  r.json({ ok: true, ...(local && { lan: Object.values(networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map((a) => a!.address) }) });
});

// Live player count for the owner's home screen. Each open tab checks in every 20 s with a random id; an id quiet for 45 s drops out.
interface Visitor { t: number; name: string; device: string; os: string; s: string; ip?: string }
const seen = new Map<string, Visitor>();
const drop = (id: string, why: string) => { const v = seen.get(id); if (v) { seen.delete(id); logPlayer('game left', v.name, v.ip, `(${why})`); } };
const sweep = () => { const now = Date.now(); for (const [id, v] of seen) if (now - v.t > 45000) drop(id, 'no signal for 45 s'); };
setInterval(sweep, 15000).unref(); // so the last visitor's exit is logged too, when nobody is left to ask
// A closing tab says goodbye so it leaves the list at once instead of after 45 s.
// Performance reports from players' own computers (F8 in the game, or ?perf), saved for the host to read in logs/perf.
// Size-capped, one per IP each 20 s, the newest 200 kept: nothing here is trusted or run, only stored.
const perfDir = fileURLToPath(new URL('../../logs/perf/', import.meta.url)), perfSeen = new Map<string, number>();
app.options('/perf', (q, r) => { r.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'content-type' }).end(); });
app.post('/perf', express.text({ type: '*/*', limit: '3mb' }), (q, r) => {
  r.set('Access-Control-Allow-Origin', '*');
  const ip = ipOf(q) ?? '?', now = Date.now();
  if (now - (perfSeen.get(ip) ?? 0) < 20000) { r.status(429).end(); return; }
  let data: { kind?: unknown; name?: unknown; device?: { gpu?: unknown } };
  try { data = JSON.parse(String(q.body ?? '')); } catch { r.status(400).end(); return; }
  if (data?.kind !== 'apex-horizon perf') { r.status(400).end(); return; }
  perfSeen.set(ip, now);
  mkdirSync(perfDir, { recursive: true });
  const who = word(data.name, 16).replace(/[^\w-]+/g, '_') || 'player', file = `${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}-${who}.json`;
  writeFileSync(perfDir + file, JSON.stringify(data, null, 1));
  const old = readdirSync(perfDir).filter((f) => f.endsWith('.json')).sort(); for (const f of old.slice(0, Math.max(0, old.length - 200))) unlinkSync(perfDir + f);
  logPlayer('perf report', String(data.name ?? ''), ip, `logs/perf/${file} gpu=${JSON.stringify(word(data.device?.gpu, 80))}`);
  r.json({ ok: true, file });
});
// GIF search for the chat picker, through GIPHY. The key stays on this server (GIPHY_KEY in .env), never in the page.
// Answers are cached for 10 minutes and each IP may search 40 times a minute. Without a key it answers 503.
try { process.loadEnvFile(fileURLToPath(new URL('../../.env', import.meta.url))); } catch { /* no .env file */ }
const gifCache = new Map<string, { t: number; body: string }>(), gifAsk = new Map<string, number[]>();
app.get('/gifs', async (q, r) => {
  r.set({ 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
  const key = process.env.GIPHY_KEY; if (!key) { r.status(503).json({ error: 'no key' }); return; }
  const ip = ipOf(q) ?? '?', now = Date.now(), times = (gifAsk.get(ip) ?? []).filter((t) => now - t < 60000);
  if (times.length >= 40) { r.status(429).end(); return; }
  times.push(now); gifAsk.set(ip, times);
  const term = word(q.query.q, 50).toLowerCase(), hit = gifCache.get(term);
  if (hit && now - hit.t < 600000) { r.type('json').send(hit.body); return; }
  const url = term ? `https://api.giphy.com/v1/gifs/search?api_key=${key}&q=${encodeURIComponent(term)}&limit=30&rating=pg-13&bundle=messaging_non_clips` : `https://api.giphy.com/v1/gifs/trending?api_key=${key}&limit=30&rating=pg-13&bundle=messaging_non_clips`;
  try {
    const g = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!g.ok) { r.status(502).json({ error: `giphy ${g.status}` }); return; }
    const data = (await g.json() as { data?: { id: string; title?: string; images?: Record<string, { url?: string; width?: string; height?: string }> }[] }).data ?? [];
    const list = data.filter((d) => /^[A-Za-z0-9]+$/.test(d.id) && d.images?.fixed_width_small?.url).map((d) => {
      const p = d.images!.fixed_width_small!; return { id: d.id, title: word(d.title, 60), preview: p.url, w: Number(p.width) || 100, h: Number(p.height) || 100 };
    });
    const body = JSON.stringify(list); gifCache.set(term, { t: now, body }); if (gifCache.size > 500) gifCache.delete(gifCache.keys().next().value!);
    r.type('json').send(body);
  } catch { r.status(502).json({ error: 'giphy unreachable' }); }
});
ghostRoutes(app);
/** The owner: this machine itself, or the owner's driver name. */
const isOwner = (q: express.Request) => (!q.headers['x-forwarded-for'] && /^(::1|(::ffff:)?127\.0\.0\.1)$/.test(q.socket.remoteAddress ?? '')) || word(q.query.name, 16).toLowerCase() === 'shobhit';
// The owner's switch in the admin panel: whether friend rooms deal random cars or let everyone pick.
app.post('/rules/random-cars', (q, r) => {
  r.set('Access-Control-Allow-Origin', '*');
  if (!isOwner(q) || (q.query.on !== '0' && q.query.on !== '1')) { r.status(403).end(); return; }
  setRandomCars(q.query.on === '1'); logPlayer('random cars', word(q.query.name, 16), ipOf(q), randomCars() ? 'on' : 'off'); r.json({ random: randomCars() });
});
app.post('/online/bye', (q, r) => { drop(String(q.query.id ?? ''), 'closed the page'); r.set('Access-Control-Allow-Origin', '*').end(); });
app.get('/online', (q, r) => {
  sweep();
  const id = String(q.query.id ?? ''), old = seen.get(id);
  if (/^[a-z0-9]{8,16}$/.test(id) && (old || seen.size < 20000)) {
    const v: Visitor = { t: Date.now(), name: word(q.query.name, 16), device: word(q.query.device, 10), os: word(q.query.os, 10), s: cleanStatus(q.query.s), ip: ipOf(q) };
    seen.set(id, v);
    if (!old) logPlayer('game joined', v.name, v.ip, `${v.device} ${v.os}`.trim());
    else if (old.name !== v.name) logPlayer('game renamed', v.name, v.ip, `was="${old.name || 'no name yet'}"`);
  }
  // Only the owner sees who is online. Everyone else gets -1, which hides the count.
  r.set('Access-Control-Allow-Origin', '*').set('Cache-Control', 'no-store');
  if (!isOwner(q)) { r.json({ n: -1, list: [] }); return; }
  const list = [...seen.values()].slice(0, 30).map(({ name, device, os, s }) => ({ name, device, os, s }));
  r.json({ n: seen.size, list, random: randomCars() });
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
