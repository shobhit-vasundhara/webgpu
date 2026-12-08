// Real network race: N headless clients against a running server. Usage: tsx tools/net-lab.ts [players] [url] [seconds]
import { Client } from '@colyseus/sdk';
import { AiDriver, RacingLine } from '../src/shared/ai';
import { ROOM_NAME } from '../src/shared/constants';
import { RoomState, type PlayerState } from '../src/shared/protocol';
import { initPhysics } from '../src/shared/sim';
import { NetSession } from '../src/client/net/session';

await initPhysics();
const N = +(process.argv[2] ?? 4), url = process.argv[3] ?? 'http://localhost:2567', limit = +(process.argv[4] ?? 400);
const track = process.argv[5] ?? 'coastal';
const join = async (p: Promise<any>) => { const r = await p; if (!r.state?.players?.size) await new Promise<void>((k) => r.onStateChange.once(() => k())); r.onMessage('notice', (m: string) => console.log('notice:', m)); return r; };
const host = await join(new Client(url).create(ROOM_NAME, { name: 'Bot 1', track }, RoomState as any));
const rooms = [host];
for (let i = 1; i < N; i++) rooms.push(await join(new Client(url).joinById(host.roomId, { name: `Bot ${i + 1}`, car: ['vantara', 'kestrel', 'ronin'][i % 3] }, RoomState as any)));
console.log('room', host.roomId, 'players', host.state.players.size);
const refused = await new Client(url).joinById('ZZZZZ', {}).then(() => 'JOINED?!', (e) => e.message); console.log('wrong code ->', refused);
const rtts: number[] = []; host.ping((ms: number) => rtts.push(ms));
for (const r of rooms) r.send('ready', true);
await new Promise((r) => setTimeout(r, 600)); host.send('start');
await new Promise<void>((r) => { const i = setInterval(() => { if (host.state.phase === 'loading') { clearInterval(i); r(); } }, 10); });
await new Promise((r) => setTimeout(r, 300));
const bots = rooms.map((room) => { const s = new NetSession(room); s.rtt = rtts[0] ?? 60; return { room, s, ai: new AiDriver(s.sim.cars.find((c) => c.id === s.localId)!, new RacingLine(s.sim.track), 1 - Math.random() * 0.2), errs: [] as number[], replay: [] as number[], margins: [] as number[] }; });
const late = await new Client(url).joinById(host.roomId, {}).then(() => 'JOINED?!', (e) => e.message); console.log('late join ->', late);
for (const r of rooms) r.send('loaded');
let last = performance.now(); const t0 = last; let dropped = false;
await new Promise<void>((done) => {
  const loop = setInterval(() => {
    const n = performance.now(), dt = (n - last) / 1000; last = n;
    for (const b of bots) {
      const before = b.s.stats.replay; b.s.update(dt, () => b.ai.drive(b.s.sim, 0));
      if (b.s.stats.replay !== before && b.s.sim.tick > b.s.sim.startTick) { b.errs.push(b.s.stats.correction); b.replay.push(b.s.stats.replay); b.margins.push(b.s.stats.margin); }
    }
    if (!dropped && N > 2 && n - t0 > 25_000) { dropped = true; const c = rooms[N - 1]; console.log('dropping client', N); c.onReconnect(() => console.log('client reconnected after', Math.round(performance.now() - n), 'ms')); c.connection.close(); }
    if (host.state.phase === 'results' || n - t0 > limit * 1000) { clearInterval(loop); done(); }
  }, 1000 / 60);
});
const q = (a: number[], f: number) => { const s = [...a].sort((x, y) => x - y); return +(s[Math.floor(s.length * f)] ?? 0).toFixed(3); };
console.log('phase', host.state.phase, 'rtt', rtts[0], 'ms');
for (const b of bots) console.log(`slot ${b.s.localId}: correction m p50 ${q(b.errs, 0.5)} p95 ${q(b.errs, 0.95)} p99 ${q(b.errs, 0.99)} | replay ms p95 ${q(b.replay, 0.95)} | margin p5 ${q(b.margins, 0.05)} p50 ${q(b.margins, 0.5)} | in ${(b.s.stats.inBytes / 1024).toFixed(1)} KB/s ${b.s.stats.inRate.toFixed(0)}/s out ${b.s.stats.outRate.toFixed(0)}/s`);
for (const [, p] of host.state.players as Map<string, PlayerState>) console.log(`P${p.place} ${p.name} ${p.time.toFixed(3)}s connected ${p.connected}`);
const same = rooms.every((r) => JSON.stringify([...r.state.players.values()].map((p: any) => [p.place, p.time])) === JSON.stringify([...host.state.players.values()].map((p: any) => [p.place, p.time])));
console.log('all clients agree on results:', same);
host.send('rematch'); await new Promise((r) => setTimeout(r, 400)); console.log('after rematch ->', rooms[1].state.phase);
for (const r of rooms) await r.leave(); process.exit(0);
