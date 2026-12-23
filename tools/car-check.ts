// Quick sanity drive for given cars on a flat pad: 0-100 and 0-200 km/h, top speed in 25 s, 100-0 braking, any flip.
// Usage: npx tsx tools/car-check.ts id [id ...]
import { initPhysics, RaceSim } from '../src/shared/sim';
import { Track } from '../src/shared/track';
await initPhysics();
const ring: [number, number, number][] = Array.from({ length: 40 }, (_, i) => [6000 * Math.cos(-i / 40 * 6.2832), 0, 6000 * Math.sin(-i / 40 * 6.2832)]);
const pad = new Track({ id: 'pad', name: '', subtitle: '', theme: 'city', laps: 9, halfWidth: 400, shoulder: 3, shoulderSurface: 'concrete', wetness: 0, points: ring, sections: [] });
for (const id of process.argv.slice(2)) {
  const sim = new RaceSim(pad, 9); sim.startTick = 0; const c = sim.addCar(0, id, 0);
  const step = (i: object) => { c.input = { throttle: 0, brake: 0, steer: 0, flags: 0, ...i }; sim.step(); };
  for (let t = 0; t < 60; t++) step({});
  let t100 = '-', t200 = '-', up = 1;
  for (let t = 0; t < 60 * 25; t++) { step({ throttle: 1 }); const k = c.tel.speed * 3.6; if (k >= 100 && t100 === '-') t100 = (t / 60).toFixed(2); if (k >= 200 && t200 === '-') t200 = (t / 60).toFixed(2); const q = c.body.rotation(); up = Math.min(up, 1 - 2 * (q.x * q.x + q.z * q.z)); }
  const top = c.tel.speed * 3.6, y = c.body.translation().y;
  let d = 0, n = 0; while (c.tel.speed > 0.5 && n++ < 60 * 30) { step({ brake: 1 }); d += c.tel.speed / 60; }
  console.log(`${id.padEnd(11)} 0-100 ${t100}s 0-200 ${t200}s top25s ${top.toFixed(0)} km/h  stop from top ${d.toFixed(0)} m  ride y ${y.toFixed(2)}  min up ${up.toFixed(2)}`);
}
