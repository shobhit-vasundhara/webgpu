// Race start and bot pace: how spread out the field stays off the line, how often bots touch, and bot lap times.
// Usage: npx tsx tools/start-lab.ts [track ...]. Field width is across the road, metres; it should stay wide for the first seconds.
import { initPhysics, RaceSim } from '../src/shared/sim';
import { getTrack } from '../src/shared/tracks';
import { CARS } from '../src/shared/cars';
import { AiDriver, RacingLine } from '../src/shared/ai';
await initPhysics();
const tracks = process.argv.slice(2).length ? process.argv.slice(2) : ['coastal', 'gp', 'valley'];
for (const id of tracks) {
  const track = getTrack(id), line = new RacingLine(track), sim = new RaceSim(track, 2); sim.startTick = 60;
  const drivers = Array.from({ length: 6 }, (_, i) => new AiDriver(sim.addCar(i, CARS[i % CARS.length].id, i), line, i === 5 ? 1 : 0.75 - i * 0.05, ((i % 3) - 1) * 0.9));
  const spread: string[] = []; let touches = 0; const touching = new Set<string>(); const laps: number[][] = drivers.map(() => []); const last = drivers.map(() => 0);
  for (let t = 0; t < 60 * 260 && laps.slice(0, 5).some((l) => l.length < 2); t++) {
    const lead = Math.max(...sim.cars.map((c) => sim.distance(c)));
    for (const d of drivers) d.car.input = sim.tick < sim.startTick ? { throttle: 0, brake: 0, steer: 0, flags: 0 } : d.drive(sim, lead);
    sim.step();
    const s = (t - 60) / 60;
    if ([2, 4, 6, 9, 13].some((k) => Math.abs(s - k) < 1e-6)) {
      const lat = sim.cars.map((c) => { const i = Math.max(0, c.state.hint), p = c.body.translation(); return (p.x - track.px[i]) * track.lx[i] + (p.z - track.pz[i]) * track.lz[i]; });
      spread.push(`${s}s:${(Math.max(...lat) - Math.min(...lat)).toFixed(1)}m`);
    }
    if (s > 0 && s < 30) for (let a = 0; a < 6; a++) for (let b = a + 1; b < 6; b++) {
      const p = sim.cars[a].body.translation(), q = sim.cars[b].body.translation(), k = `${a}-${b}`, near = Math.hypot(p.x - q.x, p.z - q.z) < 2.6;
      if (near && !touching.has(k)) { touches++; touching.add(k); } else if (!near) touching.delete(k);
    }
    sim.cars.forEach((c, k) => { const lap = c.progress.lap; if (lap > laps[k].length + 0 && lap >= 1 && laps[k].length < lap) { laps[k].push((t - last[k]) / 60); last[k] = t; } });
  }
  const lap2 = laps.slice(0, 5).map((l) => l[1]?.toFixed(1) ?? '-');
  console.log(`${id.padEnd(8)} width ${spread.join(' ')}  close-calls<30s ${touches}  bot lap2 ${lap2.join('/')}  pro(skill1) ${laps[5][1]?.toFixed(1) ?? '-'}`);
}
