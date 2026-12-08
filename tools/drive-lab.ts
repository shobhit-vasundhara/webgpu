// Headless handling measurements: prints acceleration, braking, cornering, drift and AI lap figures.
import { initPhysics, RaceSim } from '../src/shared/sim';
import { getTrack, TRACKS } from '../src/shared/tracks';
import { CARS } from '../src/shared/cars';
import { AiDriver, RacingLine } from '../src/shared/ai';
import { Track } from '../src/shared/track';
import { F_HANDBRAKE, F_NITRO } from '../src/shared/input';
await initPhysics();

// A huge flat disc: the corridor is a 6 km radius ring, 400 m wide.
const ring: [number, number, number][] = Array.from({ length: 40 }, (_, i) => [6000 * Math.cos(-i / 40 * 6.2832), 0, 6000 * Math.sin(-i / 40 * 6.2832)]);
const pad = new Track({ id: 'pad', name: '', subtitle: '', theme: 'city', laps: 9, halfWidth: 400, shoulder: 3, shoulderSurface: 'concrete', wetness: 0, points: ring, sections: [] });
for (const spec of CARS) {
  const sim = new RaceSim(pad, 9); sim.startTick = 0;
  const c = sim.addCar(0, spec.id, 0);
  const run = (n: number, i: object, f?: (t: number) => void) => { for (let t = 0; t < n; t++) { c.input = { throttle: 0, brake: 0, steer: 0, flags: 0, ...i }; sim.step(); f?.(t); } };
  const reset = () => { sim.place(c, 0); run(60, {}); };
  run(60, {});
  const marks: Record<string, string> = {};
  run(1500, { throttle: 1 }, (t) => { for (const k of [100, 200, 300]) if (c.tel.speed * 3.6 >= k) marks[k] ??= (t / 60).toFixed(2); });
  const top = c.tel.speed * 3.6; c.state.nitro = 1; run(190, { throttle: 1, flags: F_NITRO }); const ntop = c.tel.speed * 3.6;
  reset(); run(500, { throttle: 1 });
  while (c.tel.speed > 27.78) run(1, { brake: 1 });
  let d = 0; while (c.tel.speed > 0.5) { run(1, { brake: 1 }); d += c.tel.speed / 60; }
  const corner: string[] = [];
  for (const v of [15, 30, 50, 70]) {
    reset(); while (c.tel.speed < v) run(1, { throttle: 1 });
    run(150, { throttle: 0.6, steer: 1 }); const w = c.body.angvel().y, p = c.body.linvel(), sp = Math.hypot(p.x, p.z);
    corner.push(`${v}->${sp.toFixed(0)}m/s R${(sp / w).toFixed(0)} ${(sp * w / 9.81).toFixed(1)}g b${(c.tel.slipAngle * 57.3).toFixed(0)}`);
    }
  reset(); run(300, { throttle: 1 }); run(20, { throttle: 1, steer: 1 }); run(20, { throttle: 1, steer: 1, flags: F_HANDBRAKE });
  const dr: string[] = [`start ${(c.tel.speed * 3.6) | 0}`];
  for (const steer of [1, 0.3, 1]) { run(60, { throttle: 1, steer }); const p = c.body.linvel(), sp = Math.hypot(p.x, p.z); dr.push(`s${steer} ${(sp * 3.6) | 0}km/h b${(c.tel.slipAngle * 57.3) | 0} R${(sp / c.body.angvel().y) | 0} d${c.state.drift}`); }
  run(45, { throttle: 1, steer: -1 }); run(50, { throttle: 1 });
  console.log(`${spec.name}: 0-100/200/300 ${marks[100]}/${marks[200]}/${marks[300]}s top ${top | 0} nitro ${ntop | 0} 100-0 ${d.toFixed(0)}m\n  grip ${corner.join(' | ')}\n  drift ${dr.join(' | ')} | exit b${(c.tel.slipAngle * 57.3).toFixed(1)} yaw ${c.body.angvel().y.toFixed(2)} ${(c.tel.speed * 3.6) | 0}km/h d${c.state.drift}`);
}
for (const id of Object.keys(TRACKS)) {
  const track = getTrack(id);
  let kmax = 0, grade = 0;
  for (let i = 0; i < track.count; i++) { kmax = Math.max(kmax, Math.abs(track.curvature[i])); grade = Math.max(grade, Math.abs(track.ty[i])); }
  const t0 = performance.now(), line = new RacingLine(track), tl = performance.now() - t0;
  const sim = new RaceSim(track, 2); sim.startTick = 60;
  const ai = Array.from({ length: 8 }, (_, i) => new AiDriver(sim.addCar(i, CARS[i % 3].id, i), line, 1 - i / 8));
  let impacts = 0, air = 0; const t1 = performance.now();
  while (sim.tick < 60 * 400 && sim.cars.some((c) => !c.progress.finish)) {
    const lead = Math.max(...sim.cars.map((c) => sim.distance(c)));
    for (const a of ai) a.car.input = a.drive(sim, lead);
    sim.step();
    for (const c of sim.cars) { if (c.tel.impact > 0.15) impacts++; c.tel.impact = 0; air = Math.max(air, c.state.air); }
  }
  console.log(`${id}: ${track.length | 0}m minR ${(1 / kmax) | 0}m grade ${(grade * 100) | 0}% line ${tl | 0}ms | finish ${sim.ranking().map((c) => c.spec.id[0] + (c.progress.finish / 60).toFixed(1)).join(' ')} | impacts ${impacts} air ${air.toFixed(2)}s | ${((performance.now() - t1) / sim.tick * 1000) | 0}us/tick for 8 cars`);
}
