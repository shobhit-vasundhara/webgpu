import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import { cleanGhost, GHOST_ID, type Beaten, type GhostLap } from '../shared/ghost';
import { ipOf, logPlayer } from './log';

/** Laps players shared, one small file each, so that a link works long after its owner went home. The newest 2000 are kept. */
const dir = fileURLToPath(new URL('../../data/ghosts/', import.meta.url)), notesFile = fileURLToPath(new URL('../../data/beaten.json', import.meta.url)), KEEP = 2000;
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

function read(id: string): GhostLap | undefined {
  if (!GHOST_ID.test(id) || !existsSync(`${dir}${id}.json`)) return undefined;
  try { return JSON.parse(readFileSync(`${dir}${id}.json`, 'utf8')) as GhostLap; } catch { return undefined; }
}
function store(g: Omit<GhostLap, 'id'>): string {
  mkdirSync(dir, { recursive: true });
  let id = ''; do id = [...randomBytes(8)].map((b) => ALPHABET[b % ALPHABET.length]).join(''); while (existsSync(`${dir}${id}.json`));
  writeFileSync(`${dir}${id}.json`, JSON.stringify({ ...g, id }));
  const all = readdirSync(dir).filter((f) => f.endsWith('.json'));
  if (all.length > KEEP) for (const [f] of all.map((f): [string, number] => [f, statSync(dir + f).mtimeMs]).sort((a, b) => a[1] - b[1]).slice(0, all.length - KEEP)) unlinkSync(dir + f);
  return id;
}

/** News for players whose lap was beaten, by lower-case name, until they next open the game. At most ten each. */
const notes: Record<string, Beaten[]> = (() => { try { return JSON.parse(readFileSync(notesFile, 'utf8')); } catch { return {}; } })();
const saveNotes = () => { try { mkdirSync(fileURLToPath(new URL('../../data/', import.meta.url)), { recursive: true }); writeFileSync(notesFile, JSON.stringify(notes)); } catch { /* disk full: they are still in memory */ } };
/** Takes the news waiting for a player. */
export function newsFor(name: string): Beaten[] { const k = name.toLowerCase(), list = Object.hasOwn(notes, k) ? notes[k] : []; if (list.length) { delete notes[k]; saveNotes(); } return list; }
/** The chat room, which knows who is online, hands the news over at once. */
export const news: { onNew?: (name: string) => void } = {};

export function ghostRoutes(app: Express) {
  const sent = new Map<string, number[]>();
  app.post('/ghosts', express.text({ type: '*/*', limit: '400kb' }), (q, r) => {
    r.set('Access-Control-Allow-Origin', '*');
    const ip = ipOf(q) ?? '?', now = Date.now(), times = (sent.get(ip) ?? []).filter((t) => now - t < 60000);
    if (times.length >= 8) { r.status(429).end(); return; }
    let g: ReturnType<typeof cleanGhost>; try { g = cleanGhost(JSON.parse(String(q.body ?? ''))); } catch { /* not JSON */ }
    if (!g) { r.status(400).end(); return; }
    times.push(now); sent.set(ip, times); if (sent.size > 5000) sent.delete(sent.keys().next().value!);
    const old = g.beat ? read(g.beat) : undefined, id = store(g);
    if (old && old.track === g.track && g.time < old.time && old.name.toLowerCase() !== g.name.toLowerCase()) {
      const k = old.name.toLowerCase(), list = Object.hasOwn(notes, k) ? notes[k] : []; notes[k] = [...list.filter((n) => n.by !== g.name || n.track !== g.track), { by: g.name, track: g.track, time: g.time, was: old.time, ghost: id }].slice(-10);
      const names = Object.keys(notes); if (names.length > 2000) delete notes[names[0]]; saveNotes(); news.onNew?.(old.name);
    }
    logPlayer('lap shared', g.name, ipOf(q), `${g.track} ${g.time.toFixed(3)} s, ghost ${id}${old ? `, beat ${old.name}` : ''}`);
    r.json({ id });
  });
  app.get('/ghosts/:id', (q, r) => {
    r.set({ 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
    const g = read(String(q.params.id)); if (!g) { r.status(404).end(); return; } r.json(g);
  });
}
