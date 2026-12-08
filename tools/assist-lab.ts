// A crude stand-in for a beginner: flat out, late and blunt key presses. Compares lap time and wall contact per driving level.
import { assist } from '../src/client/game/assist';
import { initPhysics, RaceSim } from '../src/shared/sim';
import { getTrack, TRACKS } from '../src/shared/tracks';
await initPhysics();
for (const level of ['full', 'brake', 'off'] as const) for (const id of Object.keys(TRACKS)) {
  const sim = new RaceSim(getTrack(id), 1); sim.startTick = 0; const c = sim.addCar(0, 'vantara', 0);
  let hits = 0, top = 0, key = 0, was = 0;
  while (!c.progress.finish && sim.tick < 60 * 240) {
    if (sim.tick % 14 === 0) { const bend = sim.track.curvature[(Math.max(0, c.state.hint) + 8) % sim.track.count]; key = Math.abs(bend) > 0.004 ? Math.sign(bend) : Math.abs(c.tel.lateral) > 4 ? -Math.sign(c.tel.lateral) : 0; }
    c.input = assist(level, { throttle: 1, brake: 0, steer: key, flags: 0 }, c, sim.track); sim.step();
    top = Math.max(top, c.tel.speed); if (c.tel.scrape && !was) hits++; was = c.tel.scrape; c.tel.impact = 0;
  }
  console.log(`${level.padEnd(6)} ${id.padEnd(9)} lap ${c.progress.finish ? (c.progress.finish / 60).toFixed(1) + ' s' : 'not finished'}, wall contacts ${hits}, top ${(top * 3.6) | 0} km/h`);
}
