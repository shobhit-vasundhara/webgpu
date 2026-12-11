// Drives every car round every track on the AI's racing line and counts what a player feels as losing the car:
// rolls past 60 degrees, long airborne hops, and resets. Usage: npx tsx tools/stability-lab.ts [car ...]
import { AiDriver, RacingLine } from '../src/shared/ai';
import { CARS } from '../src/shared/cars';
import { rotate, vec } from '../src/shared/math';
import { initPhysics, RaceSim } from '../src/shared/sim';
import { getTrack, TRACKS } from '../src/shared/tracks';
await initPhysics();
const ids = process.argv.slice(2).length ? process.argv.slice(2) : CARS.map((c) => c.id);
for (const id of ids) for (const t of Object.keys(TRACKS)) {
  const sim = new RaceSim(getTrack(t), 1); sim.startTick = 0; const c = sim.addCar(0, id, 0), ai = new AiDriver(c, new RacingLine(sim.track), 1);
  let rolls = 0, rolled = false, hops = 0, air = 0, top = 0;
  while (!c.progress.finish && sim.tick < 60 * 300) {
    c.input = ai.drive(sim, 0); sim.step();
    const up = rotate(c.body.rotation(), vec(0, 1, 0));
    if (up.y < 0.5 && !rolled) rolls++; rolled = up.y < 0.5;
    if (c.state.air > 0.6 && air <= 0.6) hops++; air = c.state.air; top = Math.max(top, c.tel.speed);
  }
  console.log(`${id.padEnd(8)} ${t.padEnd(9)} ${c.progress.finish ? `lap ${(c.progress.finish / 60).toFixed(1)} s` : 'NOT FINISHED'} top ${(top * 3.6) | 0} km/h, rolls ${rolls}, long hops ${hops}`);
}
