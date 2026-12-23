// Predictability of steering on a flat endless pad, away from walls. For each speed: the yaw rate full lock settles at,
// how far a short key tap turns the car from different pedal states (coasting, on the throttle, braking, right after an
// opposite tap), the spread between them, the slip angle while turning (a big one reads as ice), whether the car fell into
// a slide nobody asked for, and the delay to half of the final yaw rate (the car's weight).
// Usage: npx tsx tools/feel-lab.ts [car,...]
import { NEUTRAL } from '../src/shared/input';
import { rotate, vec } from '../src/shared/math';
import { initPhysics, RaceSim } from '../src/shared/sim';
import { CARS } from '../src/shared/cars';
import { Track } from '../src/shared/track';
await initPhysics();
const L = 4000, N = 60, R = 640;
const points = Array.from({ length: N }, (_, i) => [Math.cos((i / N) * Math.PI * 2) * L, 0, Math.sin((i / N) * Math.PI * 2) * L] as [number, number, number]);
const pad = new Track({ id: 'pad', name: '', subtitle: '', theme: 'circuit', laps: 1, halfWidth: R, shoulder: 0, shoulderSurface: 'concrete', wetness: 0, ramps: 0, items: false, points, sections: [] });
const cars = (process.argv[2] ?? 'm4,rx7,rs5,mcl35,swift').split(','), deg = 180 / Math.PI;
const total = { spread: 0, n: 0, drift: 0, beta: 0 };
for (const car of cars) {
  console.log(`${car}\n km/h  lock°/s  half-ms  slip° | tap .2s: coast  throttle  brake  after-opposite | spread% | unasked slide`);
  for (const kmh of [50, 90, 130, 170, 220]) {
    const v0 = kmh / 3.6;
    const fresh = () => { const sim = new RaceSim(pad, 1); sim.startTick = 0; const c = sim.addCar(0, car, 0); for (let i = 0; i < 30; i++) { c.input = NEUTRAL; sim.step(); } const f = rotate(c.body.rotation(), vec(0, 0, 1)); c.body.setLinvel(vec(f.x * v0, 0, f.z * v0), true); return { sim, c }; };
    const head = (c: any) => { const f = rotate(c.body.rotation(), vec(0, 0, 1)); return Math.atan2(f.x, f.z); };
    const diff = (a: number, b: number) => { const d = a - b; return Math.atan2(Math.sin(d), Math.cos(d)) * deg; };
    let slid = 0;
    // Hold speed, then a tap of `ticks` in the given pedal state; turned = heading change until 0.6 s after release.
    const tap = (pedal: 'coast' | 'throttle' | 'brake' | 'opposite') => {
      const { sim, c } = fresh(); const hold = (n: number, steer: number, th: number, br = 0) => { for (let i = 0; i < n; i++) { c.input = { ...NEUTRAL, steer, throttle: th, brake: br }; sim.step(); if (c.state.drift) slid = 1; } };
      hold(20, 0, c.tel.speed < v0 ? 1 : 0.35);
      if (pedal === 'opposite') { hold(12, -1, 0.5); hold(6, 0, 0.5); }
      // Pedal only during the tap, so the speed it adds or takes away stays small: this compares the turn itself.
      const h0 = head(c), th = pedal === 'throttle' ? 1 : pedal === 'brake' ? 0 : 0.3, br = pedal === 'brake' ? 0.5 : 0;
      hold(12, 1, th, br); hold(36, 0, 0.3);
      const t = diff(head(c), h0); sim.dispose(); return t;
    };
    // Full lock held 2 s: settled yaw rate, delay to half of it, slip angle.
    const { sim, c } = fresh(); let half = 0, yaw = 0, beta = 0; const h = [head(c)];
    for (let i = 0; i < 120; i++) { c.input = { ...NEUTRAL, steer: 1, throttle: c.tel.speed < v0 ? 1 : 0.35 }; sim.step(); h.push(head(c)); if (c.state.drift) slid = 1; }
    yaw = Math.abs(diff(h[120], h[90])) / 0.5; beta = Math.abs(c.tel.slipAngle) * deg;
    for (let i = 1; i <= 120; i++) if (Math.abs(diff(h[i], h[i - 1])) * 60 >= yaw / 2) { half = (i / 60) * 1000; break; }
    sim.dispose();
    const taps = (['coast', 'throttle', 'brake', 'opposite'] as const).map(tap), mean = taps.reduce((a, b) => a + b, 0) / 4;
    const spread = ((Math.max(...taps) - Math.min(...taps)) / Math.abs(mean || 1)) * 100;
    total.spread += spread; total.n++; total.drift += slid; total.beta += beta;
    console.log(`${String(kmh).padStart(5)} ${yaw.toFixed(0).padStart(7)} ${half.toFixed(0).padStart(7)} ${beta.toFixed(1).padStart(6)} |        ${taps.map((t) => t.toFixed(1).padStart(6)).join('  ')}      | ${spread.toFixed(0).padStart(5)}%  | ${slid ? 'YES' : '-'}`);
  }
}
console.log(`\nAVG tap spread ${(total.spread / total.n).toFixed(0)}%  unasked slides ${total.drift}/${total.n}  avg slip ${(total.beta / total.n).toFixed(1)}°`);
