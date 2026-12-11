// Hits the barrier on a straight at speed and angle, then lets the player steer away, as a person would.
// Reports peak spin, speed kept, and whether the car is still stuck on the wall a second and a half later.
// Usage: npx tsx tools/wall-lab.ts [car ...]
import { quantize } from '../src/shared/input';
import { rotate, vec } from '../src/shared/math';
import { initPhysics, RaceSim } from '../src/shared/sim';
import { getTrack } from '../src/shared/tracks';
await initPhysics();
const cars = process.argv.slice(2).length ? process.argv.slice(2) : ['amr23', 'm4'];
const t = getTrack('valley');
// Longest straight on the lap.
let best = 0, run = 0, at = 0; for (let i = 0; i < t.count * 2; i++) { if (Math.abs(t.curvature[i % t.count]) < 0.0015) { run++; if (run > best) { best = run; at = (i - run + 1) % t.count; } } else run = 0; }
for (const car of cars) for (const kmh of [160, 250]) for (const deg of [10, 20, 35]) {
  const sim = new RaceSim(t, 1); sim.startTick = 0; const c = sim.addCar(0, car, 0);
  const s = (at + 5) * t.step, p = t.pose(s, -2, 0.44), a = (deg * Math.PI) / 180, v = kmh / 3.6;
  // Aim toward the left barrier (+lateral side).
  const f = p.fwd, l = vec(t.lx[at + 5], 0, t.lz[at + 5]), dx = f.x * Math.cos(a) + l.x * Math.sin(a), dz = f.z * Math.cos(a) + l.z * Math.sin(a);
  const yaw = Math.atan2(dx, dz); c.body.setTranslation(p.pos, true); c.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
  c.body.setLinvel({ x: dx * v, y: 0, z: dz * v }, true); c.state.hint = t.locate(p.pos.x, p.pos.z);
  let hit = -1, peak = 0, stuck = 0, after = 0, spun = false;
  for (let k = 0; k < 60 * 4; k++) {
    const fw = rotate(c.body.rotation(), vec(0, 0, 1)), head = Math.atan2(fw.z * t.lx[c.state.hint] - fw.x * t.lz[c.state.hint], fw.x * t.tx[c.state.hint] + fw.z * t.tz[c.state.hint]);
    // Before the hit: hold the line into the wall; after: steer back to the road heading.
    c.input = quantize({ throttle: 1, brake: 0, steer: hit < 0 ? 0 : Math.max(-1, Math.min(1, head * 3)), flags: 0 }); sim.step();
    if (hit < 0 && c.tel.scrape) hit = k;
    if (hit >= 0) { peak = Math.max(peak, Math.abs(c.body.angvel().y)); if (Math.abs(c.tel.slipAngle) > 1.2) spun = true; if (k - hit > 45 && c.tel.scrape) stuck++; if (k - hit === 90) after = c.tel.speed * 3.6; }
  }
  console.log(`${car.padEnd(6)} ${kmh} km/h at ${String(deg).padStart(2)} deg: peak spin ${peak.toFixed(1)} rad/s, ${spun ? 'SPUN' : 'no spin'}, speed after 1.5 s ${after | 0} km/h, on the wall after it ${(stuck / 60).toFixed(1)} s`);
}
