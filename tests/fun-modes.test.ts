import { beforeAll, describe, expect, it } from 'vitest';
import { AiDriver, RacingLine } from '../src/shared/ai';
import { BODY, CARS, ROOM_TUNE } from '../src/shared/cars';
import { cleanGhost, ghostOf, GHOST_STEP, POSE_BYTES } from '../src/shared/ghost';
import { F_NITRO, NEUTRAL } from '../src/shared/input';
import { GUESS_POINTS, MISSION_POINTS, MissionBook, missionScore, missionText, type Mission, type Reveal } from '../src/shared/missions';
import { LANES, PaintMap } from '../src/shared/paint';
import { awardMission, gridFor, lapsFor, Party, pickSides, placing, type PartyMode } from '../src/shared/party';
import { partyDrive } from '../src/shared/party-ai';
import type { Entry } from '../src/shared/series';
import { DEFAULT_RULES, initPhysics, RaceSim, STATE_FLOATS, type SimCar } from '../src/shared/sim';
import { packTraps, TRAP_ARM, TRAP_LIFE, trapSpot, unpackTraps, type Trap } from '../src/shared/traps';
import { getTrack } from '../src/shared/tracks';

beforeAll(() => initPhysics());
const setup = (mode: PartyMode, n: number, span = 20, laps = 1) => {
  const ids = [...Array(n).keys()], sides = pickSides(mode, ids, 0), boxes = gridFor(mode, ids, sides), sim = new RaceSim(getTrack('coastal'), lapsFor(mode, laps), DEFAULT_RULES);
  for (const i of ids) sim.addCar(i, CARS[i % 6].id, boxes.get(i)!, ROOM_TUNE);
  sim.startTick = 0; let seed = 11; return { sim, party: new Party(mode, span, sides, () => (seed = (seed * 16807) % 2147483647) / 2147483647) };
};
const put = (sim: RaceSim, c: SimCar, s: number, lat = 0, v = 0) => { const p = sim.track.pose(s, lat, BODY.comHeight); c.body.setTranslation(p.pos, true); c.body.setRotation(p.rot, true); c.body.setLinvel({ x: p.fwd.x * v, y: p.fwd.y * v, z: p.fwd.z * v }, true); c.state.hint = sim.track.locate(p.pos.x, p.pos.z); c.progress.s = s; };

describe('traps', () => {
  const drop = (kind: 0 | 1 | 2) => {
    const { sim, party } = setup('knockout', 3); put(sim, sim.cars[0], 500, 1, 30); put(sim, sim.cars[1], 300); put(sim, sim.cars[2], 200); sim.step(); party.step(sim);
    party.cars.get(2)!.out = 1; party.step(sim); expect(party.drop(sim, 1, kind, 0)).toBe(false); expect(party.drop(sim, 2, kind, 2)).toBe(false); expect(party.drop(sim, 2, kind, 0)).toBe(true); expect(party.drop(sim, 2, kind, 0)).toBe(false);
    const t = party.traps[0]; expect(t.s - sim.cars[0].progress.s).toBeGreaterThan(40);
    // Not armed yet: a car already there drives through.
    put(sim, sim.cars[0], t.s - 4, t.lat, 30); for (let i = 0; i < 12; i++) { sim.step(); party.step(sim); } expect(t.hit).toBe(0); sim.tick += TRAP_ARM; put(sim, sim.cars[0], t.s - 8, t.lat, 30);
    let v = 0; for (let i = 0; i < 40; i++) { sim.cars[0].input = { ...NEUTRAL, throttle: 0.6 }; sim.step(); party.step(sim); if (t.hit) { v = sim.cars[0].tel.speed; break; } }
    return { sim, party, t, v, me: sim.cars[0] };
  };
  it('are for players who are out, ahead of a car still in, with a rest between two', () => { drop(1); });
  it('oil spins a car round, cones and boards slow it once and are gone', () => {
    const a = drop(0); expect(a.me.state.out).toBe(1); expect(a.party.cars.get(2)!.tags).toBe(1);
    const b = drop(1), w = Math.hypot(b.me.body.linvel().x, b.me.body.linvel().z); expect(w).toBeLessThan(27); expect(w).toBeGreaterThan(18);
    put(b.sim, b.sim.cars[1], b.t.s - 6, b.t.lat, 30); for (let i = 0; i < 30; i++) { b.sim.step(); b.party.step(b.sim); } expect(b.t.who).toBe(0); // the second car drives through where the cones were
  });
  it('do the same when the ticks are played again', () => {
    const a = drop(1), saved = new Float32Array(STATE_FLOATS), { sim, t, me } = a; put(sim, me, t.s - 8, t.lat, 30); t.hit = 0; const tick = sim.tick; sim.save(me, saved);
    const run = () => { for (let i = 0; i < 30; i++) { me.input = NEUTRAL; sim.step(); } const v = me.body.linvel(); return [t.hit, Math.hypot(v.x, v.z)]; };
    const one = run(); sim.tick = tick; sim.load(me, saved); me.progress.s = t.s - 8; const two = run(); expect(two[0]).toBe(one[0]); expect(two[1]).toBeCloseTo(one[1], 1);
  });
  it('travel to the clients and expire', () => {
    const { party, sim, t } = drop(2), list: Trap[] = []; unpackTraps(packTraps(party.traps), list, sim.tick); expect(list[0]).toMatchObject({ id: t.id, kind: 2, by: 2, hit: t.hit });
    unpackTraps('', list, sim.tick); expect(list.length).toBe(0); sim.tick += TRAP_LIFE + 90; for (let i = 0; i < 31; i++) { sim.step(); party.step(sim); } expect(party.traps.length).toBe(0);
  });
  it('never land on a kicker', () => { const { sim } = setup('knockout', 2), r = sim.track.items.find((i) => i.kind === 'ramp')!; put(sim, sim.cars[0], r.s - 60, 0, 40); sim.cars[0].tel.speed = 40; const { s } = trapSpot(sim.track, sim.cars[0]); expect(s > r.s + 14 || s < r.s - 4).toBe(true); });
});

describe('drift painting', () => {
  it('lays a line, floods the road in a drift, takes paint over, and adds up', () => {
    const { sim } = setup('paint', 2), map = new PaintMap(sim.track), [a, b] = sim.cars; put(sim, a, 600); a.tel.speed = 30; a.tel.lateral = 0.4; a.tel.road = -1; map.roll(a);
    const line = map.counts[1]; expect(line).toBeGreaterThan(0); a.state.drift = 1; map.roll(a); expect(map.counts[1]).toBeGreaterThanOrEqual(line + 2);
    put(sim, b, 600); b.tel.speed = 30; b.tel.lateral = 0.4; b.state.drift = 1; b.tel.road = -1; map.roll(b); expect(map.counts[1]).toBe(0); expect([...map.counts].reduce((x, y) => x + y)).toBe(map.rows * LANES);
    const copy = new PaintMap(sim.track); copy.apply(map.take()!); expect([...copy.cells]).toEqual([...map.cells]); expect(map.take()).toBeUndefined(); const late = new PaintMap(sim.track); late.apply(map.take(true)!); expect([...late.cells]).toEqual([...map.cells]);
  });
  it('bots play a whole minute, stay on the road and the largest share wins', () => {
    const { sim, party } = setup('paint', 4, 60), line = new RacingLine(sim.track), bots = sim.cars.map((c) => new AiDriver(c, line, 0.8)); let slow = 0, slides = 0;
    while (!party.over && sim.tick < 70 * 60) { for (const b of bots) b.car.input = partyDrive(sim, party, b, 0); sim.step(); party.step(sim); for (const c of sim.cars) { if (sim.tick > 400 && c.tel.speed < 8) slow++; if (c.state.drift) slides++; } }
    const order = placing(sim, party).map((c) => party.cars.get(c.id)!.score), share = order.map((n) => +(n / party.paint!.size * 100).toFixed(1)); console.log('shares %', share, 'slow s', (slow / 60).toFixed(1), 'drift s', (slides / 60).toFixed(1));
    expect(party.over).toBeGreaterThan(0); expect(order).toEqual([...order].sort((a, b) => b - a)); expect(order[3]).toBeGreaterThan(0); expect(slow / 60).toBeLessThan(20);
  });
});

describe('secret missions', () => {
  it('everyone gets one, all different, with the real one among the three to guess from', () => {
    for (let k = 0; k < 40; k++) {
      const { sim } = setup('mission', 5), book = new MissionBook(sim, [0, 1, 2, 3, 4]), kinds = [...book.given.values()].map((m) => m.kind); expect(new Set(kinds).size).toBe(5);
      const opts = book.options(2); expect(opts.length).toBe(4); for (const [id, list] of opts) { expect(id).not.toBe(2); expect(new Set(list.map((m) => m.kind)).size).toBe(3); expect(list.some((m) => m.kind === book.given.get(id)!.kind)).toBe(true); }
      for (const m of book.given.values()) expect(missionText(m, () => 'Somebody')).toMatch(/^[A-Z]/);
    }
  });
  it('counts bumps, nitro and places the way the words say', () => {
    const { sim } = setup('mission', 3), book = new MissionBook(sim, [0, 1, 2]), give = (id: number, m: Mission) => book.given.set(id, m), [a, b, c] = sim.cars;
    give(0, { kind: 'bump', need: 3, target: -1 }); give(1, { kind: 'dry', need: 1, target: -1 }); give(2, { kind: 'clean', need: 1, target: -1 }); put(sim, c, 200);
    for (let n = 0; n < 3; n++) { put(sim, a, 700, 0); put(sim, b, 700, 1.7); book.step(sim); book.step(sim); expect(book.have(sim, 0)).toBe(n + 1); put(sim, b, 700, 5.5); book.step(sim); }
    expect(book.ok(sim, 0)).toBe(true); expect(book.ok(sim, 2)).toBe(true); expect(book.done(sim, 2)).toBe(false); expect(book.ok(sim, 1)).toBe(true); b.state.boosting = 1; book.step(sim); expect(book.ok(sim, 1)).toBe(false);
    a.progress.finish = 100; b.progress.finish = 120; c.progress.finish = 130; give(2, { kind: 'behind', need: 1, target: 1 }); give(1, { kind: 'place', need: 2, target: -1 }); expect(book.done(sim, 2)).toBe(true); expect(book.done(sim, 1)).toBe(true); give(1, { kind: 'place', need: 3, target: -1 }); expect(book.done(sim, 1)).toBe(false);
  });
  it('a mission and good guesses can beat the winner of the race', () => {
    const p = (time: number): Entry => ({ place: 0, time, style: 0, points: 0, wins: 0, gained: 0 }), list = [p(60), p(61), p(0)], r = (ok: boolean, right: number): Reveal => ({ slot: 0, mission: { kind: 'dry', need: 1, target: -1 }, ok, road: 1, right }), of = new Map([[list[0], r(false, 0)], [list[1], r(true, 1)], [list[2], r(false, 2)]]);
    const order = awardMission(list, (x) => of.get(x), missionScore); expect(order[0]).toBe(list[1]); expect(list.map((x) => x.gained)).toEqual([10, 8 + MISSION_POINTS + GUESS_POINTS, 2 * GUESS_POINTS]); expect(list[1].wins).toBe(1);
  });
  it('bots race to the end with missions on', () => {
    const { sim, party } = setup('mission', 4), line = new RacingLine(sim.track), bots = sim.cars.map((c, i) => new AiDriver(c, line, 0.9 - i * 0.05, (i % 3) - 1)); party.deal(sim);
    while (sim.cars.some((c) => !c.progress.finish) && sim.tick < 200 * 60) { const pace = sim.distance(sim.cars[0]); for (const b of bots) b.car.input = partyDrive(sim, party, b, pace); sim.step(); party.step(sim); }
    expect(sim.cars.every((c) => c.progress.finish > 0)).toBe(true); console.log([...party.book!.given].map(([id, m]) => `${missionText(m, (x) => `#${x}`)}: ${party.book!.have(sim, id)} ${party.book!.done(sim, id)}`));
  });
});

describe('ghosts', () => {
  const lap = (time = 60) => ({ name: 'Claude Bot', car: CARS[0].id, paint: 'x', track: 'coastal', time, data: Buffer.alloc((Math.floor(time / GHOST_STEP) + 1) * POSE_BYTES).toString('base64') });
  it('accepts a real recording only', async () => {
    const { PAINTS } = await import('../src/shared/cars'), good = { ...lap(), paint: PAINTS[0].id }; expect(cleanGhost(good)?.time).toBe(60); expect(cleanGhost({ ...good, beat: 'abcd2345' })?.beat).toBe('abcd2345'); expect(cleanGhost({ ...good, beat: '../x' })?.beat).toBeUndefined();
    for (const bad of [null, 'x', {}, { ...good, track: '__proto__' }, { ...good, car: 'none' }, { ...good, time: 30 }, { ...good, time: 3 }, { ...good, data: '<script>' }, { ...good, name: '<>' }]) expect(cleanGhost(bad)).toBeUndefined();
  });
  it('finds the link in a chat line', () => { expect(ghostOf('Beat my lap: http://10.0.0.1:5173/?ghost=abcd2345')?.id).toBe('abcd2345'); expect(ghostOf('http://x/?ghost=abcd23456')).toBeUndefined(); expect(ghostOf('ghost=abcd2345')).toBeUndefined(); });
});

it('a race carries none of it', () => { const sim = new RaceSim(getTrack('coastal'), 1); expect(sim.traps.length).toBe(0); sim.addCar(0, CARS[0].id, 0); sim.cars[0].input = { ...NEUTRAL, throttle: 1, flags: F_NITRO }; for (let i = 0; i < 60; i++) sim.step(); expect(sim.cars[0].level).toBe(0); });
