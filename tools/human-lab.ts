// Imperfect people at the keyboard, to find out whether an ordinary player can get round. player-lab drives better than
// most people do; these drivers react late, aim roughly, misjudge corner speed and hold keys for a human length of time.
//   careful: brakes early enough, about 220 ms behind.   average: brakes late, often too fast, 270 ms behind.
//   flat: full throttle all the way round, steering only.   slider: the same, with the handbrake at every real bend.
//   holder: like drifter, but keeps the drift button down until the bend opens out.
//   rusher: never brakes, only lifts, and late.           drifter: average, but throws the handbrake at every real bend.
// Usage: npx tsx tools/human-lab.ts [car] [seeds] [track,...] [persona,...]   (WHY=1 lists hits)
import { F_HANDBRAKE, quantize, type DriverInput } from '../src/shared/input';
import { rotate, vec } from '../src/shared/math';
import { initPhysics, RaceSim } from '../src/shared/sim';
import { getTrack, TRACKS } from '../src/shared/tracks';
await initPhysics();
const [car = 'm4', seeds = '3', only = '', who = ''] = process.argv.slice(2);
const PEOPLE = {
  careful: { delay: 13, nerve: 0.95, see: 2.6, wander: 0.8, brake: 1, drift: false },
  average: { delay: 16, nerve: 1.15, see: 1.9, wander: 1.3, brake: 1, drift: false },
  rusher: { delay: 16, nerve: 1.3, see: 1.5, wander: 1.5, brake: 0, drift: false },
  drifter: { delay: 15, nerve: 1.15, see: 1.9, wander: 1.2, brake: 1, drift: true },
  flat: { delay: 14, nerve: 9, see: 1.9, wander: 1.0, brake: 0, drift: false },
  slider: { delay: 14, nerve: 9, see: 1.9, wander: 1.0, brake: 0, drift: true },
  holder: { delay: 15, nerve: 1.15, see: 1.9, wander: 1.2, brake: 1, drift: true },
};
const rng = (s: number) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const ANT = +(process.env.ANT ?? 0.6); // share of their own lag people steer ahead of
const none: DriverInput = { throttle: 0, brake: 0, steer: 0, flags: 0 };
type Tot = { km: number; touch: number; crash: number; spin: number; wall: number; time: number; done: number; n: number; drift: number };
const blank = (): Tot => ({ km: 0, touch: 0, crash: 0, spin: 0, wall: 0, time: 0, done: 0, n: 0, drift: 0 });
const add = (a: Tot, b: Tot) => { for (const k in a) (a as any)[k] += (b as any)[k]; };

function run(id: string, p: (typeof PEOPLE)['careful'], seed: number): Tot {
  const r = rng(seed * 7919 + 13), sim = new RaceSim(getTrack(id), 1); sim.startTick = 0;
  const c = sim.addCar(0, car, 0), t = sim.track, n = t.count, out = blank(), q: DriverInput[] = [];
  let key = 0, held = 0, wobble = 0, goal = 0, misjudge = 1, bend = -1, was = 0, spun = false, hb = 0, back = 0, stuck = 0, quiet = 0;
  while (!c.progress.finish && sim.tick < 60 * 300) {
    const i = Math.max(0, c.state.hint), v = Math.max(0, c.tel.speed), b = c.body.translation(), f = rotate(c.body.rotation(), vec(0, 0, 1)), vel = c.body.linvel(), vh = Math.hypot(vel.x, vel.z);
    // Attention drifts: the point being aimed at wanders a metre or so off the lane centre.
    if (sim.tick % 50 === 0) goal = (r() * 2 - 1) * p.wander; wobble += (goal - wobble) * 0.04;
    const j = (i + Math.round((8 + v * 0.55) / t.step)) % n, inside = Math.sign(t.curvature[j]) * Math.min(2, Math.abs(t.curvature[j]) * 150);
    const x = t.px[j] + t.lx[j] * (inside + wobble) - b.x, z = t.pz[j] + t.lz[j] * (inside + wobble) - b.z;
    const sl = c.state.drift && vh > 3, fx = sl ? vel.x / vh : f.x, fz = sl ? vel.z / vh : f.z, raw = Math.atan2(x * fz - z * fx, x * fx + z * fz), yaw = c.body.angvel().y, ang = raw - (yaw - v * t.curvature[j]) * (p.delay / 60) * ANT;
    // Fingers: a press or a release lasts at least about 80 ms.
    held++; const want = key === 0 ? (Math.abs(ang) > 0.06 ? Math.sign(ang) : 0) : ang * key < 0.02 ? 0 : key;
    if (want !== key && held > 5) { key = want; held = 0; }
    // The bend ahead, and how fast this person thinks it can be taken (a new guess for each bend).
    let k = 0; for (let d = 0; d < 18 + v * p.see; d += t.step) k = Math.max(k, Math.abs(t.curvature[(i + Math.round(d / t.step)) % n]));
    const now = k > 0.006 ? 1 : 0; if (now !== bend) { bend = now; misjudge = p.nerve * (0.88 + r() * 0.26); }
    const target = Math.sqrt(25 / Math.max(k, 1e-4)) * misjudge, over = v - target;
    const here = Math.abs(t.curvature[(i + Math.round((6 + v * 0.35) / t.step)) % n]);
    if (p.drift && !c.state.drift && here > 0.011 && v > 17 && key && hb < -50) hb = 16;
    if (p === PEOPLE.holder && hb > 0 && hb < 8 && here > 0.008) hb = 8;
    hb--;
    stuck = v < 1.5 && sim.tick > 90 ? stuck + 1 : 0; if (stuck > 50) { back = 55; stuck = 0; }
    q.push(back > 0 ? (back--, { throttle: 0, brake: 1, steer: -key, flags: 0 }) : quantize({
      throttle: over > 1 && !(c.state.drift && over < 6) ? 0 : 1, brake: p.brake && over > 3 ? 1 : 0, steer: key, flags: hb > 0 ? F_HANDBRAKE : 0 }));
    const v0 = vh; c.input = q.length > p.delay ? q.shift()! : none; sim.step();
    const v1 = c.body.linvel(), lost = v0 - Math.hypot(v1.x, v1.z);
    quiet++;
    if (c.tel.scrape) {
      out.wall++;
      if (!was && quiet > 30) { out.touch++; if (process.env.WHY) console.log(`   ${id} s${seed} @${(i / n).toFixed(3)} ${t.kindAt(i / n) ?? ''} v${(v0 * 3.6) | 0} think${(target * 3.6) | 0} k${k.toFixed(3)} drift${c.state.drift} beta${(c.tel.slipAngle * 57) | 0} lat${c.tel.lateral.toFixed(1)} key${key} road${c.tel.road}`); }
      if (lost > 4 && quiet > 30) out.crash++;
      quiet = 0;
    }
    was = c.tel.scrape; const be = Math.abs(c.tel.slipAngle); if (be > 1.2 && !spun && v0 > 8) out.spin++; spun = be > 1.2;
    if (c.state.drift) out.drift++;
  }
  out.n = 1; out.done = c.progress.finish ? 1 : 0; out.time = sim.tick / 60; out.km = t.length / 1000; sim.dispose(); return out;
}
const ids = only ? only.split(',') : Object.keys(TRACKS), people = (who ? who.split(',') : Object.keys(PEOPLE)) as (keyof typeof PEOPLE)[];
const show = (a: Tot) => `${(a.touch / a.n).toFixed(1)}/${(a.crash / a.n).toFixed(1)}/${(a.wall / 60 / a.n).toFixed(1)}s`;
console.log(`${car}: wall touches / hard crashes / seconds on the wall, per lap`);
console.log('track'.padEnd(10) + people.map((p) => p.padStart(16)).join(''));
const sums = people.map(blank);
for (const id of ids) console.log(id.padEnd(10) + people.map((p, k) => { const a = blank(); for (let s = 1; s <= +seeds; s++) add(a, run(id, PEOPLE[p], s)); add(sums[k], a); return (show(a) + (a.done < a.n ? ' DNF' : '')).padStart(16); }).join(''));
console.log('ALL'.padEnd(10) + sums.map((a) => show(a).padStart(16)).join(''));
console.log('avg lap'.padEnd(10) + sums.map((a) => `${(a.time / a.n).toFixed(1)}s`.padStart(16)).join('') + '\nspins'.padEnd(11) + sums.map((a) => String(a.spin).padStart(16)).join('') + '\ndrift s'.padEnd(11) + sums.map((a) => (a.drift / 60 / a.n).toFixed(1).padStart(16)).join(''));
