import { beforeAll, describe, expect, it } from 'vitest';
import { AiDriver, RacingLine } from '../src/shared/ai';
import { CARS } from '../src/shared/cars';
import { CHECKPOINTS } from '../src/shared/constants';
import { F_ANALOG, F_HANDBRAKE, F_MANUAL, F_NITRO, F_RECOVER, F_SHIFT_DOWN, F_SHIFT_UP, F_SPIN, NEUTRAL, quantize, readInput, writeInput } from '../src/shared/input';
import { DriftMeter } from '../src/shared/drift-meter';
import { decodeInputs, decodeSnapshot, encodeInputs, encodeSnapshot } from '../src/shared/protocol';
import { award, driftOrder, movement, resetSeries, standings, type Entry } from '../src/shared/series';
import { DEFAULT_RULES, initPhysics, RaceSim, STATE_FLOATS, type Rules } from '../src/shared/sim';
import { getTrack, TRACKS } from '../src/shared/tracks';
import { BONUS_LAUNCH, BONUS_SHIFT, REDLINE, torqueCurve, tyreCurve } from '../src/shared/vehicle';

beforeAll(() => initPhysics());
const make = (n = 1, track = 'coastal', rules: Rules = DEFAULT_RULES) => {
  const sim = new RaceSim(getTrack(track), 1, rules); sim.startTick = 0;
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

describe.each(Object.keys(TRACKS).filter((id) => getTrack(id).paths.length))('shortcuts on %s', (id) => {
  const t = getTrack(id);
  it('are drivable, and really are shorter', () => {
    for (const p of t.paths) {
      for (let i = 0; i < p.count; i++) { expect(Math.abs(p.curvature[i])).toBeLessThan(1 / 18); expect(Math.abs(p.ty[i])).toBeLessThan(0.16); }
      // Progress runs continuously along a shortcut, so checkpoints it skips still tick over; keep them modest anyway.
      expect(p.span).toBeLessThan(t.length / 6);
      expect(p.length).toBeLessThan(p.span);
    }
    // Junctions sit on open road: a gap in a tunnel wall or a bridge parapet would lead nowhere.
    for (const p of t.paths) for (let s = p.sFrom - 30; s < p.sFrom + 60; s += 6) {
      expect(['tunnel', 'bridge']).not.toContain(t.kindAt(s / t.length));
      expect(['tunnel', 'bridge']).not.toContain(t.kindAt((s + p.span - 30) / t.length));
    }
    // The barrier opens where each one meets the road, on one side only.
    expect([...t.gapL, ...t.gapR].some((g) => g)).toBe(true);
  });
  it('a car can drive through one and still finish the lap', () => {
    const sim = make(1, id), c = sim.cars[0], ai = new AiDriver(c, new RacingLine(sim.track), 1), p = t.paths[0];
    let on = 0, phase = 0; // 0 racing to the entry, 1 following the shortcut, 2 racing home
    while (!c.progress.finish && sim.tick < 60 * 300) {
      const q = c.body.translation(), s = c.progress.s;
      if (phase === 0 && c.progress.lap === 1 && s > p.sFrom - 90 && s < p.sFrom + 10) phase = 1;
      if (phase === 1) {
        let j = 0, best = Infinity; for (let i = 0; i < p.count; i++) { const d = (p.px[i] - q.x) ** 2 + (p.pz[i] - q.z) ** 2; if (d < best) { best = d; j = i; } }
        const k = Math.min(p.count - 1, j + 4), f = c.body.linvel(), h = Math.atan2(f.x, f.z), want = Math.atan2(p.px[k] - q.x, p.pz[k] - q.z);
        const turn = Math.atan2(Math.sin(want - h), Math.cos(want - h));
        c.input = { ...NEUTRAL, steer: Math.max(-1, Math.min(1, turn * 3)), throttle: c.tel.speed < 19 ? 0.8 : 0, brake: c.tel.speed > 24 ? 0.5 : 0 };
        if (c.tel.road >= 0) on++;
        if (j >= p.count - 3 || (on > 30 && c.tel.road < 0)) phase = 2;
      } else c.input = ai.drive(sim, 0);
      sim.step();
    }
    expect(on).toBeGreaterThan(60);
    expect(c.progress.finish).toBeGreaterThan(0);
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

describe.each(Object.keys(TRACKS).filter((id) => TRACKS[id].items !== false))('items on %s', (id) => {
  const at = (kind: string) => { const sim = make(1, id), c = sim.cars[0], it = sim.track.items.find((x) => x.kind === kind)!, p = sim.track.pose(it.s - 12, it.lat, 0.44); c.body.setTranslation(p.pos, true); c.body.setRotation(p.rot, true); c.body.setLinvel({ x: p.fwd.x * 50, y: p.fwd.y * 50, z: p.fwd.z * 50 }, true); c.state.hint = -1; c.state.gear = 4; return { sim, c }; };
  it('pads surge, canisters refill, ramps fly and land upright', () => {
    const a = at('pad'); go(a.sim, 50, { throttle: 1 }); expect(a.c.tel.speed).toBeGreaterThan(57);
    const b = at('nitro'); b.c.state.nitro = 0.1; go(b.sim, 30, { throttle: 1 }); expect(b.c.state.nitro).toBeGreaterThan(0.4);
    if (!getTrack(id).items.some((x) => x.kind === 'ramp')) return; // a circuit with no ramps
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

describe('house rules', () => {
  // Car 1 parked dead ahead of car 0, which drives straight into it.
  const crash = (contact: boolean) => {
    const sim = make(2, 'coastal', { items: true, contact }), [a, b] = sim.cars; go(sim, 1); // one step, so a has a lateral position to aim along
    const p = sim.track.pose(a.progress.s + 30, a.tel.lateral, 0.44);
    b.body.setTranslation(p.pos, true); b.body.setRotation(p.rot, true); b.state.hint = -1; go(sim, 60);
    const start = { ...b.body.translation() }; let closest = Infinity;
    for (let t = 0; t < 240; t++) { a.input = { ...NEUTRAL, throttle: 1 }; b.input = NEUTRAL; sim.step(); const q = a.body.translation(), r = b.body.translation(); closest = Math.min(closest, Math.hypot(q.x - r.x, q.z - r.z)); }
    const end = b.body.translation();
    return { closest, pushed: Math.hypot(end.x - start.x, end.z - start.z) };
  };
  it('collisions on: a car blocks and is shoved', () => { const r = crash(true); expect(r.closest).toBeGreaterThan(1.6); expect(r.pushed).toBeGreaterThan(2); });
  it('collisions off: cars pass through each other', () => { const r = crash(false); expect(r.closest).toBeLessThan(0.6); expect(r.pushed).toBeLessThan(0.05); });
  it('pickups off: canisters and pads do nothing', () => {
    const sim = make(1, 'coastal', { items: false, contact: true }), c = sim.cars[0], it = sim.track.items.find((x) => x.kind === 'nitro')!, p = sim.track.pose(it.s - 12, it.lat, 0.44);
    c.body.setTranslation(p.pos, true); c.body.setRotation(p.rot, true); c.body.setLinvel({ x: p.fwd.x * 50, y: p.fwd.y * 50, z: p.fwd.z * 50 }, true); c.state.hint = -1; c.state.gear = 4; c.state.nitro = 0.1;
    go(sim, 30, { throttle: 1 }); expect(c.state.nitro).toBeLessThan(0.15); expect(c.state.surge).toBe(0);
  });
});

describe('controls', () => {
  it('follows a stick more closely than a key', () => {
    const key = make(), pad = make(); go(key, 120, { throttle: 1 }); go(pad, 120, { throttle: 1 });
    go(key, 2, { throttle: 1, steer: 1 }); go(pad, 2, { throttle: 1, steer: 1, flags: F_ANALOG });
    expect(pad.cars[0].state.steer).toBeGreaterThan(key.cars[0].state.steer * 1.5);
  });
  const heading = (c: { body: { linvel(): { x: number; z: number } } }) => { const v = c.body.linvel(); return Math.atan2(v.x, v.z); };
  const apart = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  it('never steers or brakes for the player', () => {
    // Into a bend with only the throttle held: the car must run straight on until it meets the barrier.
    const sim = make(), c = sim.cars[0], t = sim.track; let bent = 0, n = 0;
    go(sim, 120, { throttle: 1 }); const from = heading(c);
    while (n++ < 1200 && !c.tel.scrape) { go(sim, 1, { throttle: 1 }); if (c.tel.scrape) break; bent = Math.max(bent, apart(heading(c), from)); expect(c.tel.brake).toBe(0); }
    expect(c.tel.scrape).toBeTruthy(); expect(Math.max(...t.curvature.map(Math.abs))).toBeGreaterThan(0.01); expect(bent).toBeLessThan(0.06);
  });
  it('ends a slide and runs straight once the steering is released', () => {
    const sim = make(), c = sim.cars[0]; go(sim, 200, { throttle: 1 });
    go(sim, 14, { throttle: 1, steer: 1, flags: F_HANDBRAKE }); expect(c.state.drift).toBe(1);
    go(sim, 10, { throttle: 1 }); const from = heading(c); go(sim, 30, { throttle: 1 });
    expect(c.state.drift).toBe(0); expect(apart(heading(c), from)).toBeLessThan(0.12);
  });
  it('manual gearbox holds gear until told, refuses an over-revving downshift', () => {
    const sim = make(), c = sim.cars[0];
    go(sim, 300, { throttle: 1, flags: F_MANUAL }); expect(c.state.gear).toBe(1);
    go(sim, 1, { throttle: 1, flags: F_MANUAL | F_SHIFT_UP }); expect(c.state.gear).toBe(2);
    go(sim, 240, { throttle: 1, flags: F_MANUAL }); expect(c.state.gear).toBe(2);
    go(sim, 1, { throttle: 1, flags: F_MANUAL | F_SHIFT_DOWN }); expect(c.state.gear).toBe(2); // first would blow past the limiter
    go(sim, 240, { brake: 1, flags: F_MANUAL }); expect(c.state.gear).toBeLessThanOrEqual(1); // stopped: back to first or reverse
  });
  it('rewards a clean upshift near the red line', () => {
    const sim = make(), c = sim.cars[0];
    let t = 0; while (t++ < 400) { go(sim, 1, { throttle: 1, flags: F_MANUAL }); const rpm = Math.abs(c.tel.speed) / 0.385 * c.spec.gears[0] * c.spec.finalDrive * 9.549; if (rpm > REDLINE * 0.9) break; }
    go(sim, 1, { throttle: 1, flags: F_MANUAL | F_SHIFT_UP });
    expect(c.state.gear).toBe(2); expect(c.bonus.kind).toBe(BONUS_SHIFT); expect(c.state.shift).toBe(0);
  });
  it('gives a launch surge only for throttle timed to the lights', () => {
    const run = (hold: number) => { const sim = make(); sim.startTick = 240; go(sim, 240 - hold); go(sim, hold, { throttle: 1 }); go(sim, 1, { throttle: 1 }); return sim.cars[0]; };
    const timed = run(30), early = run(200);
    expect(timed.bonus.kind).toBe(BONUS_LAUNCH); expect(timed.state.surge).toBeGreaterThan(0);
    expect(early.bonus.kind).toBe(0);
  });
  it('starts a drift from a brake stab on the throttle, but not from braking alone', () => {
    const feint = make(), plain = make();
    go(feint, 240, { throttle: 1 }); go(plain, 240, { throttle: 1 });
    go(feint, 10, { throttle: 1, brake: 1, steer: 1 }); go(plain, 10, { brake: 1, steer: 1 });
    expect(feint.cars[0].state.drift).toBe(1); expect(plain.cars[0].state.drift).toBe(0);
  });
});

describe('hitting the side of a tunnel', () => {
  // Thrown at the lining at an angle, then four seconds on the throttle with one set of keys.
  const hit = (id: string, at: number, car: string, side: number, v: number, deg: number, steer: (t: number) => number) => {
    const t = getTrack(id), sim = new RaceSim(t, 1); sim.startTick = 0; const c = sim.addCar(0, car, 0), p = t.pose(at * t.length, side * 5, 0.44), a = (side * deg * Math.PI) / 360, h = Math.sin(a), k = Math.cos(a), r = p.rot;
    c.body.setTranslation(p.pos, true); c.body.setRotation({ x: r.x * k - r.z * h, y: r.y * k + r.w * h, z: r.z * k + r.x * h, w: r.w * k - r.y * h }, true);
    const q = c.body.rotation(); c.body.setLinvel({ x: 2 * (q.x * q.z + q.w * q.y) * v, y: 2 * (q.y * q.z - q.w * q.x) * v, z: (1 - 2 * (q.x * q.x + q.y * q.y)) * v }, true); c.state.hint = -1; c.state.gear = 4; c.progress.s = at * t.length;
    let swings = 0, last = 0, air = 0;
    for (let i = 0; i < 240; i++) { c.input = { ...NEUTRAL, throttle: 1, steer: steer(i) }; sim.step(); const w = c.body.angvel().y, s = Math.abs(w) > 0.5 ? Math.sign(w) : 0; if (s && last && s !== last) swings++; if (s) last = s; if (c.state.air > 0.05) air++; }
    return { swings, air, speed: c.tel.speed };
  };
  it('never leaves the nose swinging left and right', () => {
    for (const car of ['m4', 'p911']) for (const side of [1, -1]) for (const at of [0.41, 0.43]) { const r = hit('coastal', at, car, side, 25, 40, (i) => (i > 25 ? -side : 0)); expect(r.swings).toBeLessThan(12); }
  });
  it('keeps a fast car on its wheels', () => { for (const side of [1, -1]) for (const deg of [8, 20]) { const r = hit('mountain', 0.535, 'amr23', side, 60, deg, () => side); expect(r.air).toBeLessThan(12); expect(r.swings).toBeLessThan(8); expect(r.speed).toBeGreaterThan(20); } });
});

describe('holding a drift', () => {
  // Open ground at 35 m/s, so only the car and the keys matter.
  const slide = () => {
    const sim = make(1, 'monza'), [c] = sim.cars, p = sim.track.pose(200, 0, 0.44), keep = Float32Array.from(sim.track.wall);
    sim.track.wall.fill(900); c.body.setTranslation(p.pos, true); c.body.setRotation(p.rot, true); c.body.setLinvel({ x: p.fwd.x * 35, y: 0, z: p.fwd.z * 35 }, true); c.state.gear = 3; c.state.hint = -1;
    const way = () => { const v = c.body.linvel(); return Math.atan2(v.x, v.z); };
    const turn = (n: number, i: object) => { const a = way(); go(sim, n, { throttle: 1, ...i }); const d = way() - a; return Math.atan2(Math.sin(d), Math.cos(d)); };
    turn(60, { steer: 1, flags: F_HANDBRAKE }); return { c, turn, done: () => sim.track.wall.set(keep) };
  };
  it('keeps the car sideways without stopping it', () => { const { c, turn, done } = slide(); turn(120, { steer: 1, flags: F_HANDBRAKE }); expect(c.tel.slipAngle).toBeGreaterThan(0.5); expect(c.tel.speed).toBeGreaterThan(20); done(); });
  it('steering sets how tight it is, and the button up runs straight', () => {
    const tight = slide(), a = tight.turn(60, { steer: 1, flags: F_HANDBRAKE }); tight.done();
    const wide = slide(), b = wide.turn(60, { flags: F_HANDBRAKE }); expect(wide.c.state.drift).toBe(1); wide.done();
    const up = slide(), d = up.turn(60, {}); expect(up.c.state.drift).toBe(0); expect(Math.abs(up.c.tel.slipAngle)).toBeLessThan(0.1); up.done();
    expect(b).toBeGreaterThan(0.15); expect(b).toBeLessThan(a * 0.65); expect(Math.abs(d)).toBeLessThan(0.06);
  });
  it('swings into a slide the other way on opposite steering', () => { const { c, turn, done } = slide(); turn(60, { steer: -1, flags: F_HANDBRAKE }); expect(c.state.drift).toBe(-1); expect(c.tel.slipAngle).toBeLessThan(-0.3); done(); });
});

describe('spin', () => {
  const full = { ...NEUTRAL, throttle: 1 };
  const heading = (c: RaceSim['cars'][0]) => { const q = c.body.rotation(), v = c.body.linvel(), d = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y)) - Math.atan2(v.x, v.z); return Math.atan2(Math.sin(d), Math.cos(d)); };
  // Car 0 at 40 m/s with car 1 running `gap` metres to its left.
  const pair = (gap: number, rules: Rules = DEFAULT_RULES) => {
    const sim = make(2, 'monza', rules);
    sim.cars.forEach((c, i) => { const p = sim.track.pose(200, i ? gap : 0, 0.44); c.body.setTranslation(p.pos, true); c.body.setRotation(p.rot, true); c.body.setLinvel({ x: p.fwd.x * 40, y: 0, z: p.fwd.z * 40 }, true); c.state.gear = 4; c.state.hint = -1; c.progress.s = 200; });
    go(sim, 10, full); return sim;
  };
  const spin = (sim: RaceSim, ticks = 60) => { for (let t = 0; t < ticks; t++) { sim.cars[0].input = { ...full, flags: t ? 0 : F_SPIN }; sim.cars[1].input = full; sim.step(); } };
  it('turns the car right round, keeps its speed and ends straight', () => {
    const sim = pair(9), [a] = sim.cars, v = a.tel.speed; let turned = 0, last = heading(a);
    for (let t = 0; t < 60; t++) { a.input = { ...full, flags: t ? 0 : F_SPIN }; sim.step(); const h = heading(a), d = h - last; turned += Math.atan2(Math.sin(d), Math.cos(d)); last = h; }
    expect(Math.abs(turned)).toBeCloseTo(Math.PI * 2, 0); expect(Math.abs(last)).toBeLessThan(0.08);
    expect(a.state.spin).toBe(0); expect(a.state.gear).toBeGreaterThan(1); expect(a.tel.speed).toBeGreaterThan(v * 0.9);
  });
  it('fires two seconds of free nitro, not again at once, and not against the brake', () => {
    const run = (spin: boolean, brake = 0) => { const sim = pair(9), [a] = sim.cars, n = a.state.nitro; let on = 0; for (let t = 0; t < 150; t++) { a.input = { ...full, brake: t > 60 ? brake : 0, flags: spin && t % 100 === 0 ? F_SPIN : 0 }; sim.step(); on += a.state.boosting; } return { on, v: a.tel.speed, used: n - a.state.nitro }; };
    const plain = run(false), boosted = run(true);
    expect(boosted.on).toBeGreaterThan(115); expect(boosted.on).toBeLessThan(125); expect(boosted.v).toBeGreaterThan(plain.v + 5); expect(boosted.used).toBeLessThanOrEqual(0);
    expect(run(true, 1).on).toBeLessThan(65);
  });
  it('knocks out a rival alongside, who recovers, and pays nitro', () => {
    const sim = pair(3), [a, b] = sim.cars, n = a.state.nitro; let high = 0;
    for (let t = 0; t < 40; t++) { a.input = { ...full, flags: t ? 0 : F_SPIN }; b.input = full; sim.step(); high = Math.max(high, b.body.translation().y - sim.track.py[b.state.hint]); }
    expect(b.knocked.by).toBe(0); expect(b.state.out).toBe(1); expect(a.state.nitro).toBeGreaterThan(n + 0.15); expect(high).toBeLessThan(1);
    go(sim, 120, full); expect(b.state.spin).toBe(0); expect(Math.abs(heading(b))).toBeLessThan(0.15); expect(a.progress.s).toBeGreaterThan(b.progress.s + 8);
  });
  it('misses a rival out of reach, and any rival with collisions off', () => {
    for (const sim of [pair(5.5), pair(3, { items: true, contact: false })]) { spin(sim); expect(sim.cars[1].knocked.by).toBe(-1); expect(sim.cars[1].state.out).toBe(0); }
  });
  it('cannot knock the same car out twice in a row', () => {
    const sim = pair(3), [, b] = sim.cars; spin(sim, 100); const first = b.knocked.tick; b.state.guard = 2;
    b.body.setTranslation({ ...sim.cars[0].body.translation(), x: sim.cars[0].body.translation().x + 2 }, true); spin(sim, 30); expect(b.knocked.tick).toBe(first);
  });
  it('does nothing when parked', () => { const sim = make(1); sim.cars[0].input = { ...NEUTRAL, flags: F_SPIN }; sim.step(); expect(sim.cars[0].state.spin).toBe(0); });
});

describe('drift scoring', () => {
  it('scores a held slide, banks it when the car straightens, ignores straight driving', () => {
    const sim = make(), c = sim.cars[0], m = new DriftMeter(), run = (n: number, i: object) => { for (let t = 0; t < n; t++) { c.input = { ...NEUTRAL, ...i }; sim.step(); m.update(c, 1 / 60); } };
    run(240, { throttle: 1 }); expect(m.total).toBe(0);
    run(15, { throttle: 1, steer: 1, flags: F_HANDBRAKE }); run(30, { throttle: 1, steer: 1 });
    expect(m.slide).toBeGreaterThan(20); expect(m.banked).toBe(0);
    run(20, { throttle: 1, steer: -1 }); run(60, { throttle: 0.5 });
    expect(m.slide).toBe(0); expect(m.banked).toBeGreaterThan(20);
  });
  it('banks a slide held over the line', () => { const m = new DriftMeter(); m.slide = 340.4; expect(m.bank()).toBe(340); expect(m.total).toBe(340); m.slide = 12; expect(m.bank()).toBe(0); expect(m.total).toBe(340); });
});

describe('series', () => {
  const field = (...rows: [time: number, style: number][]): Entry[] => rows.map(([time, style], i) => ({ place: i + 1, time, style, points: 0, wins: 0, gained: 0 }));
  it('pays finishers in order and a DNF nothing', () => {
    const f = field([60, 0], [61, 0], [0, 0]); award(f, 'race');
    expect(f.map((p) => p.gained)).toEqual([10, 8, 0]); expect(f.map((p) => p.wins)).toEqual([1, 0, 0]);
  });
  it('ranks a drift round on style, and pays anyone who scored', () => {
    const f = driftOrder(field([60, 500], [61, 2400], [0, 900], [62, 0]));
    expect(f.map((p) => p.style)).toEqual([2400, 900, 500, 0]);
    award(f, 'drift'); expect(f.map((p) => p.gained)).toEqual([10, 8, 6, 0]);
  });
  it('keeps a running table across rounds, with movement', () => {
    const [a, b, c] = field([60, 0], [61, 0], [62, 0]), all = [a, b, c];
    award([a, b, c], 'race'); award([c, a, b], 'race'); // table a 18, c 16, b 14
    a.time = 0; award([c, b, a], 'race'); // a does not finish the last round
    expect([a, b, c].map((p) => p.points)).toEqual([10 + 8 + 0, 8 + 6 + 8, 6 + 10 + 10]);
    expect(standings(all)).toEqual([c, b, a]); expect(c.wins).toBe(2); expect(a.wins).toBe(1);
    expect(movement(all, c)).toBe(1); expect(movement(all, b)).toBe(1); expect(movement(all, a)).toBe(-2);
  });
  it('a player who leaves just drops off the table, and a reset clears it', () => {
    const all = field([60, 0], [61, 0], [62, 0]); award(all, 'race'); const left = all.splice(0, 1)[0];
    expect(standings(all).map((p) => p.points)).toEqual([8, 6]); expect(left.points).toBe(10);
    resetSeries(all); expect(all.every((p) => p.points === 0 && p.wins === 0 && p.gained === 0)).toBe(true);
  });
});

describe('networking primitives', () => {
  it('round-trips inputs and rejects malformed packets', () => {
    const i = quantize({ throttle: 0.4, brake: 1, steer: -0.37, flags: F_HANDBRAKE | F_RECOVER | F_ANALOG | F_MANUAL | F_SHIFT_DOWN | F_SPIN }), v = new DataView(new ArrayBuffer(4));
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
    const sim = make(4), drive = (t: number) => ({ throttle: 1, brake: 0, steer: Math.sin(t / 25), flags: (t % 70 < 10 ? F_HANDBRAKE : 0) | (t % 150 === 100 ? F_SPIN : 0) });
    const run = (n: number) => { for (let k = 0; k < n; k++) { for (const c of sim.cars) c.input = quantize(drive(sim.tick)); sim.step(); } };
    run(300); const saved = snap(sim); run(15); const truth = sim.cars.map((c) => ({ ...c.body.translation() }));
    sim.cars.forEach((c, i) => sim.load(c, saved[i])); sim.tick = 300; run(15);
    sim.cars.forEach((c, i) => { const p = c.body.translation(); expect(Math.hypot(p.x - truth[i].x, p.y - truth[i].y, p.z - truth[i].z)).toBeLessThan(0.02); });
  });
});
