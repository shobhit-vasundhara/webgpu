// A keyboard player stand-in, closer to a real person than assist-lab's blunt one: it sees the road with a
// reaction delay, aims at a point ahead, taps digital steer keys, and lifts or brakes for bends it can see
// coming (with a human's optimism, not the AI's exact corner speeds). Drift mode adds the handbrake into
// tight bends the way a player would. Reports what a player feels: wall hits, spins, unwanted slides.
// Usage: npx tsx tools/player-lab.ts [grip|drift] [car] [assist]
import { assist, type AssistLevel } from '../src/client/game/assist';
import { F_HANDBRAKE, F_RECOVER, quantize, type DriverInput } from '../src/shared/input';
import { rotate, vec } from '../src/shared/math';
import { initPhysics, RaceSim } from '../src/shared/sim';
import { getTrack, TRACKS } from '../src/shared/tracks';
await initPhysics();
const mode = process.argv[2] ?? 'grip', car = process.argv[3] ?? 'm4', level = (process.argv[4] ?? 'off') as AssistLevel;
const DELAY = 7; // ticks, about 120 ms from seeing to pressing
let tot = { hits: 0, spins: 0, wild: 0, laps: 0, time: 0, drift: 0 };
for (const id of Object.keys(TRACKS)) {
  const sim = new RaceSim(getTrack(id), 1); sim.startTick = 0; const c = sim.addCar(0, car, 0), t = sim.track;
  const queue: DriverInput[] = [];
  let stuck = 0, back = 0, tries = 0, resets = 0; const log: string[] = [];
  let hits = 0, was = 0, spins = 0, spun = false, wild = 0, top = 0, driftT = 0, key = 0;
  while (!c.progress.finish && sim.tick < 60 * 240) {
    const i = Math.max(0, c.state.hint), v = Math.max(0, c.tel.speed), n = t.count;
    const p = c.body.translation(), q = c.body.rotation(), f = rotate(q, vec(0, 0, 1)), l = rotate(q, vec(1, 0, 0));
    // Aim point: road centre ahead, a little to the inside of the bend like a player cutting a corner.
    const look = 9 + v * 0.5, j = (i + Math.round(look / t.step)) % n, inside = Math.sign(t.curvature[j]) * Math.min(2.5, Math.abs(t.curvature[j]) * 200);
    // Mid-drift a player steers by where the car is going, not where the nose points.
    const vel = c.body.linvel(), vh = Math.hypot(vel.x, vel.z), fx = c.state.drift && vh > 3 ? vel.x / vh : f.x, fz = c.state.drift && vh > 3 ? vel.z / vh : f.z;
    let ax = t.px[j] + t.lx[j] * inside, az = t.pz[j] + t.lz[j] * inside;
    // On a shortcut, follow its own centre line.
    if (c.tel.road >= 0) { const sc = t.paths[c.tel.road]; let bi = 0, bd = Infinity; for (let k = 0; k < sc.count; k++) { const d = (sc.px[k] - p.x) ** 2 + (sc.pz[k] - p.z) ** 2; if (d < bd) { bd = d; bi = k; } } const sj = Math.min(sc.count - 1, bi + Math.round(look / sc.step)); ax = sc.px[sj]; az = sc.pz[sj]; }
    const x = ax - p.x, z = az - p.z, ang = Math.atan2(x * fz - z * fx, x * fx + z * fz);
    // Bang-bang keys with hysteresis, as fingers do.
    if (key === 0 && Math.abs(ang) > 0.05) key = Math.sign(ang); else if (key !== 0 && ang * key < 0.015) key = 0;
    // Speed judgement: tightest bend in the braking distance a player eyeballs, at an optimistic 2.4 g.
    let k = 0; for (let d = 0; d < 25 + v * 1.4; d += t.step) k = Math.max(k, Math.abs(t.curvature[(i + Math.round(d / t.step)) % n]));
    const target = Math.sqrt(24 / Math.max(k, 1e-4)), over = v - target;
    const sharp = k > 0.012 && v > 20;
    const hb = mode === 'drift' && sharp && Math.abs(ang) > 0.08 && c.state.drift === 0;
    // Stuck against a wall: back off with opposite lock for a second, as a player would.
    stuck = v < 1.5 ? stuck + 1 : 0; if (v > 15) tries = 0; if (stuck > 60) { back = 60; stuck = 0; tries++; }
    const reset = tries > 2; if (reset) { tries = 0; back = 0; resets++; }
    const want: DriverInput = reset ? { throttle: 0, brake: 0, steer: 0, flags: F_RECOVER } : back > 0 ? (back--, { throttle: 0, brake: 1, steer: -key, flags: 0 })
      : quantize({ throttle: over > (mode === 'drift' ? target * 0.15 : 0) ? 0 : 1, brake: over > (mode === 'drift' ? target * 0.15 + 4 : 4) ? 1 : 0, steer: key, flags: hb ? F_HANDBRAKE : 0 });
    queue.push(want);
    const raw = queue.length > DELAY ? queue.shift()! : { throttle: 0, brake: 0, steer: 0, flags: 0 };
    c.input = assist(level, raw, c, t); sim.step();
    top = Math.max(top, c.tel.speed); if (c.tel.scrape && !was) { hits++; if (process.env.WHY && back === 0) log.push(`  hit @${c.state.hint} v${(v * 3.6) | 0} target${(target * 3.6) | 0} k${k.toFixed(3)} curv${t.curvature[i].toFixed(3)} steer${c.state.steer.toFixed(2)} key${key} beta${(c.tel.slipAngle * 57.3) | 0} drift${c.state.drift} lat${c.tel.lateral.toFixed(1)}/${t.wall[i].toFixed(1)} road${c.tel.road}`); } was = c.tel.scrape;
    const up = rotate(c.body.rotation(), vec(0, 1, 0)), beta = Math.abs(c.tel.slipAngle);
    if (beta > 1.1 && !spun && v > 8) spins++; spun = beta > 1.1;
    if (c.state.drift) { driftT++; if (mode === 'grip') wild++; }
    if (up.y < 0.5) spins++;
  }
  if (log.length) console.log(log.slice(0, 400).join('\n'));
  const lap = c.progress.finish ? c.progress.finish / 60 : 0;
  tot.hits += hits; tot.spins += spins; tot.wild += wild; tot.laps += lap ? 1 : 0; tot.time += lap; tot.drift += driftT;
  console.log(`${id.padEnd(9)} ${lap ? `lap ${lap.toFixed(1)} s` : 'NOT FINISHED'}  walls ${hits}  spins ${spins}  resets ${resets}  ${mode === 'grip' ? `unwanted slide ${(wild / 60).toFixed(1)} s` : `drifting ${(driftT / 60).toFixed(1)} s`}  top ${(top * 3.6) | 0}`);
}
console.log(`TOTAL ${mode} ${car} ${level}: finished ${tot.laps}/${Object.keys(TRACKS).length}, time ${tot.time.toFixed(1)} s, walls ${tot.hits}, spins ${tot.spins}, ${mode === 'grip' ? `unwanted slide ${(tot.wild / 60).toFixed(1)} s` : `drift ${(tot.drift / 60).toFixed(1)} s`}`);
