import { beforeAll, describe, expect, it } from 'vitest';
import { AiDriver, RacingLine } from '../src/shared/ai';
import { CARS } from '../src/shared/cars';
import { CHECKPOINTS } from '../src/shared/constants';
import { F_HANDBRAKE, F_NITRO, F_RECOVER, NEUTRAL, quantize, readInput, writeInput } from '../src/shared/input';
import { decodeInputs, decodeSnapshot, encodeInputs, encodeSnapshot } from '../src/shared/protocol';
import { initPhysics, RaceSim, STATE_FLOATS } from '../src/shared/sim';
import { getTrack, TRACKS } from '../src/shared/tracks';
import { torqueCurve, tyreCurve } from '../src/shared/vehicle';

beforeAll(() => initPhysics());
const make = (n = 1, track = 'coastal') => {
  const sim = new RaceSim(getTrack(track), 1); sim.startTick = 0;
  for (let i = 0; i < n; i++) sim.addCar(i, CARS[i % 3].id, i);
  return sim;
};
const go = (sim: RaceSim, ticks: number, i = {}) => { for (let t = 0; t < ticks; t++) { for (const c of sim.cars) c.input = { ...NEUTRAL, ...i }; sim.step(); } };
const snap = (sim: RaceSim) => sim.cars.map((c) => { const a = new Float32Array(STATE_FLOATS); sim.save(c, a); return a; });

describe('tyres and engine', () => {
  it('peaks near 8 degrees, then keeps most of its grip', () => {
    const peak = Math.max(...Array.from({ length: 90 }, (_, d) => tyreCurve((d * Math.PI) / 180)));
    expect(peak).toBeCloseTo(1, 1); expect(tyreCurve(0.8)).toBeGreaterThan(0.75); expect(tyreCurve(0.8)).toBeLessThan(peak);
  });
  it('cuts torque past the limiter', () => { expect(torqueCurve(5500)).toBeGreaterThan(0.95); expect(torqueCurve(9000)).toBe(0); });
});

describe.each(Object.keys(TRACKS))('track %s', (id) => {
  it('has drivable geometry', () => {
    const t = getTrack(id);
    for (let i = 0; i < t.count; i++) {
      expect(Math.abs(t.curvature[i])).toBeLessThan(1 / 18);
      expect(Math.abs(t.ty[i])).toBeLessThan(0.16);
    }
  });
  it('AI completes a lap without getting lost', () => {
    const sim = make(1, id), ai = new AiDriver(sim.cars[0], new RacingLine(sim.track), 1);
    while (!sim.cars[0].progress.finish && sim.tick < 60 * 240) { ai.car.input = ai.drive(sim, 0); sim.step(); }
    expect(sim.cars[0].progress.finish).toBeGreaterThan(60 * 30);
  });
});

describe('vehicle', () => {
  it('rests on its suspension', () => {
    const sim = make(); go(sim, 240); const v = sim.cars[0].body.linvel();
    expect(Math.hypot(v.x, v.y, v.z)).toBeLessThan(0.15); expect(sim.cars[0].tel.contact).toEqual([true, true, true, true]);
  });
  it('reaches 100 km/h in under three seconds, nitro helps', () => {
    const a = make(), b = make(); b.cars[0].state.nitro = 1;
    go(a, 180, { throttle: 1 }); go(b, 180, { throttle: 1, flags: F_NITRO });
    expect(a.cars[0].tel.speed * 3.6).toBeGreaterThan(100); expect(b.cars[0].tel.speed).toBeGreaterThan(a.cars[0].tel.speed + 5);
  });
  it('drifts on handbrake and recovers under countersteer', () => {
    const sim = make(), c = sim.cars[0];
    go(sim, 240, { throttle: 1 }); go(sim, 15, { throttle: 1, steer: 1, flags: F_HANDBRAKE }); go(sim, 12, { throttle: 1, steer: 1 });
    expect(c.state.drift).toBe(1); expect(Math.abs(c.tel.slipAngle)).toBeGreaterThan(0.12);
    go(sim, 20, { throttle: 1, steer: -1 }); go(sim, 50, { throttle: 0.5 });
    expect(c.state.drift).toBe(0); expect(Math.abs(c.tel.slipAngle)).toBeLessThan(0.08);
  });
  it('stays inside the barriers under full-throttle abuse', () => {
    for (const steer of [1, -1]) {
      const sim = make();
      for (let t = 0; t < 1800; t++) {
        sim.cars[0].input = { throttle: 1, brake: 0, steer: t % 200 < 120 ? steer : 0, flags: t % 90 < 40 ? F_NITRO : 0 }; sim.step();
        const c = sim.cars[0], p = c.body.translation();
        expect(Number.isFinite(p.x)).toBe(true); expect(Math.abs(c.tel.lateral)).toBeLessThan(sim.track.wall[c.state.hint] + 0.6);
      }
    }
  });
  it('separates colliding cars', () => {
    const sim = make(8); go(sim, 900, { throttle: 1 });
    for (const a of sim.cars) for (const b of sim.cars) if (a !== b) { const p = a.body.translation(), q = b.body.translation(); expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeGreaterThan(1.6); }
  });
  it('recovers to the road', () => {
    const sim = make(), c = sim.cars[0]; go(sim, 200, { throttle: 1, steer: 1 }); go(sim, 1, { flags: F_RECOVER });
    expect(Math.abs(c.tel.lateral)).toBeLessThan(0.5);
  });
});

describe.each(Object.keys(TRACKS))('items on %s', (id) => {
  const at = (kind: string) => { const sim = make(1, id), c = sim.cars[0], it = sim.track.items.find((x) => x.kind === kind)!, p = sim.track.pose(it.s - 12, it.lat, 0.44); c.body.setTranslation(p.pos, true); c.body.setRotation(p.rot, true); c.body.setLinvel({ x: p.fwd.x * 50, y: p.fwd.y * 50, z: p.fwd.z * 50 }, true); c.state.hint = -1; c.state.gear = 4; return { sim, c }; };
  it('pads surge, canisters refill, ramps fly and land upright', () => {
    const a = at('pad'); go(a.sim, 50, { throttle: 1 }); expect(a.c.tel.speed).toBeGreaterThan(57);
    const b = at('nitro'); b.c.state.nitro = 0.1; go(b.sim, 30, { throttle: 1 }); expect(b.c.state.nitro).toBeGreaterThan(0.4);
    const r = at('ramp'); let air = 0; for (let k = 0; k < 150; k++) { go(r.sim, 1, { throttle: 1 }); air = Math.max(air, r.c.state.air); }
    expect(air).toBeGreaterThan(0.4); expect(air).toBeLessThan(1.6); expect(r.c.state.air).toBe(0); expect(r.c.tel.speed).toBeGreaterThan(40);
  });
});

describe('race rules', () => {
  it('counts a lap only through every checkpoint in order', () => {
    const sim = make(), c = sim.cars[0], L = sim.track.length;
    const jump = (f: number) => { const p = sim.track.pose(f * L, 0, 0.44); c.body.setTranslation(p.pos, true); c.body.setLinvel({ x: 0, y: 0, z: 0 }, true); c.state.hint = -1; sim.step(); };
    jump(0.001); expect(c.progress.lap).toBe(1);
    jump(0.9); jump(0.999); jump(0.001); expect(c.progress.finish).toBe(0); // shortcut across the infield
    for (let k = 1; k < CHECKPOINTS; k++) jump((k + 0.1) / CHECKPOINTS);
    jump(0.002); expect(c.progress.finish).toBeGreaterThan(0);
  });
  it('does not reward reversing over the line', () => {
    const sim = make(2), [a, b] = sim.cars, L = sim.track.length;
    const put = (c: typeof a, s: number) => { const p = sim.track.pose(s, c.id * 4, 0.44); c.body.setTranslation(p.pos, true); c.state.hint = -1; sim.step(); };
    put(a, 5); put(b, 60); put(a, L - 20);
    expect(sim.ranking()[0]).toBe(b);
  });
  it('holds cars on the grid until the start', () => {
    const sim = make(); sim.startTick = 120; const p = { ...sim.cars[0].body.translation() };
    go(sim, 119, { throttle: 1 }); const q = sim.cars[0].body.translation();
    expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeLessThan(0.05); go(sim, 60, { throttle: 1 }); expect(sim.cars[0].tel.speed).toBeGreaterThan(8);
  });
});

describe('networking primitives', () => {
  it('round-trips inputs and rejects malformed packets', () => {
    const i = quantize({ throttle: 0.4, brake: 1, steer: -0.37, flags: 5 }), v = new DataView(new ArrayBuffer(4));
    writeInput(v, 0, i); expect(readInput(v, 0)).toEqual(i);
    expect(decodeInputs(encodeInputs(77, [i, i]))).toEqual({ first: 77, list: [i, i] });
    for (const bad of [new Uint8Array(0), new Uint8Array([0, 0, 0, 0, 9]), new Uint8Array([0, 0, 0, 0, 255, 1]), {} as Uint8Array]) expect(decodeInputs(bad)).toBeNull();
  });
  it('round-trips snapshots', () => {
    const sim = make(3); go(sim, 100, { throttle: 1 });
    const s = { tick: 100, cars: snap(sim).map((state, id) => ({ id, margin: -3, input: quantize(NEUTRAL), state })) };
    expect(decodeSnapshot(encodeSnapshot(s))).toEqual(s);
  });
  it('rewind and replay reproduces the original run', () => {
    const sim = make(4), drive = (t: number) => ({ throttle: 1, brake: 0, steer: Math.sin(t / 25), flags: t % 70 < 10 ? F_HANDBRAKE : 0 });
    const run = (n: number) => { for (let k = 0; k < n; k++) { for (const c of sim.cars) c.input = quantize(drive(sim.tick)); sim.step(); } };
    run(300); const saved = snap(sim); run(15); const truth = sim.cars.map((c) => ({ ...c.body.translation() }));
    sim.cars.forEach((c, i) => sim.load(c, saved[i])); sim.tick = 300; run(15);
    sim.cars.forEach((c, i) => { const p = c.body.translation(); expect(Math.hypot(p.x - truth[i].x, p.y - truth[i].y, p.z - truth[i].z)).toBeLessThan(0.02); });
  });
});
