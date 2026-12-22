// How quickly and tightly a vehicle turns on a held key, away from walls and bends, on a flat endless pad.
// Per entry speed: heading turned after 0.25 / 0.5 / 1 s, sideways metres after 0.5 / 1 s, steady cornering g and radius,
// speed kept after 2 s of full lock, and overshoot: degrees the car still turns after the key comes up.
// Usage: npx tsx tools/turn-lab.ts [car,...]
import { NEUTRAL } from '../src/shared/input';
import { rotate, vec } from '../src/shared/math';
import { initPhysics, RaceSim } from '../src/shared/sim';
import { CARS } from '../src/shared/cars';
import { Track } from '../src/shared/track';
await initPhysics();
const L = 4000, N = 60, R = 640;
const points = Array.from({ length: N }, (_, i) => [Math.cos((i / N) * Math.PI * 2) * L, 0, Math.sin((i / N) * Math.PI * 2) * L] as [number, number, number]);
const pad = new Track({ id: 'pad', name: '', subtitle: '', theme: 'circuit', laps: 1, halfWidth: R, shoulder: 0, shoulderSurface: 'concrete', wetness: 0, ramps: 0, items: false, points, sections: [] });
const cars = (process.argv[2] ?? CARS.map((c) => c.id).join(',')).split(','), deg = 180 / Math.PI;
for (const car of cars) {
  console.log(`${car}\n km/h  turn .25s   .5s    1s | side .5s   1s |    g  radius | kept 2s | after release`);
  for (const kmh of [60, 100, 150, 200, 260]) {
    const sim = new RaceSim(pad, 1); sim.startTick = 0; const c = sim.addCar(0, car, 0), v0 = kmh / 3.6;
    const go = (n: number, steer: number, hold = true) => { for (let i = 0; i < n; i++) { const v = c.tel.speed; c.input = { ...NEUTRAL, steer, throttle: hold && v < v0 ? 1 : 0.3 }; sim.step(); } };
    go(30, 0); { const f = rotate(c.body.rotation(), vec(0, 0, 1)); c.body.setLinvel(vec(f.x * v0, 0, f.z * v0), true); } go(20, 0);
    const head = () => { const f = rotate(c.body.rotation(), vec(0, 0, 1)); return Math.atan2(f.x, f.z); };
    const h0 = head(), p0 = { ...c.body.translation() }, turned = (from = h0) => { const d = head() - from; return Math.atan2(Math.sin(d), Math.cos(d)) * deg; };
    const side = () => { const p = c.body.translation(); return Math.abs((p.x - p0.x) * Math.cos(h0) - (p.z - p0.z) * Math.sin(h0)); };
    go(15, 1); const a = turned(); go(15, 1); const b = turned(), s5 = side(); go(30, 1); const d = turned(), s1 = side();
    const hv = () => { const v = c.body.linvel(); return { a: Math.atan2(v.x, v.z), s: Math.hypot(v.x, v.z) }; };
    const q = hv(); go(30, 1); const r = hv(); let w = r.a - q.a; w = Math.atan2(Math.sin(w), Math.cos(w)) / 0.5; const g = (w * (q.s + r.s)) / 2 / 9.81, rad = (q.s + r.s) / 2 / w;
    go(30, 1); const kept = hv().s / v0, h1 = head(); go(45, 0); const over = turned(h1);
    console.log(`${String(kmh).padStart(5)}  ${a.toFixed(1).padStart(8)} ${b.toFixed(1).padStart(6)} ${d.toFixed(1).padStart(6)} | ${s5.toFixed(1).padStart(7)} ${s1.toFixed(1).padStart(5)} | ${g.toFixed(2)} ${rad.toFixed(0).padStart(6)}m | ${(kept * 100).toFixed(0).padStart(5)}%  | ${over.toFixed(1)}`);
    sim.dispose();
  }
}
