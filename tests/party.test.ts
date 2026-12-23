import { beforeAll, describe, expect, it } from 'vitest';
import { AiDriver, RacingLine } from '../src/shared/ai';
import { BODY, CARS, ROOM_TUNE } from '../src/shared/cars';
import { NEUTRAL } from '../src/shared/input';
import { applyRoles, awardParty, gapBetween, gridFor, lapsFor, LIVES, MODE_INFO, Party, pickSides, placing, teamScore, teamWinner, type PartyMode } from '../src/shared/party';
import { partyDrive } from '../src/shared/party-ai';
import { MODES, type Entry } from '../src/shared/series';
import { DEFAULT_RULES, initPhysics, RaceSim, type SimCar } from '../src/shared/sim';
import { getTrack } from '../src/shared/tracks';

beforeAll(() => initPhysics());
const setup = (mode: PartyMode, n: number, span: number, track = 'coastal', turn = 0) => {
  const ids = [...Array(n).keys()], sides = pickSides(mode, ids, turn), boxes = gridFor(mode, ids, sides), sim = new RaceSim(getTrack(track), lapsFor(mode, 1), DEFAULT_RULES);
  for (const i of ids) sim.addCar(i, CARS[i % 6].id, boxes.get(i)!, ROOM_TUNE);
  sim.startTick = 0; let seed = 7;
  return { sim, party: new Party(mode, span, sides, () => (seed = (seed * 16807) % 2147483647) / 2147483647) };
};
/** Puts a car on the road, standing. */
const put = (sim: RaceSim, c: SimCar, s: number, lat = 0) => { const p = sim.track.pose(s, lat, BODY.comHeight); c.body.setTranslation(p.pos, true); c.body.setRotation(p.rot, true); c.body.setLinvel({ x: 0, y: 0, z: 0 }, true); c.state.hint = -1; };
const step = (sim: RaceSim, party: Party, n: number) => { for (let t = 0; t < n; t++) { for (const c of sim.cars) c.input = NEUTRAL; sim.step(); party.step(sim); } };

describe('sides and grids', () => {
  it('moves the badge round so that everyone gets to be a cop', () => {
    const cops = new Set<number>(); for (let t = 0; t < 4; t++) for (const [id, side] of pickSides('cops', [0, 1, 2, 3], t)) if (side === 1) cops.add(id);
    expect(cops.size).toBe(4); expect([...pickSides('cops', [0, 1], 0).values()].sort()).toEqual([1, 2]);
  });
  it('keeps the teams players asked for, fills up the rest evenly and never leaves one side empty', () => {
    const s = pickSides('team', [0, 1, 2, 3], 0, new Map([[0, 2], [3, 2]])); expect([s.get(0), s.get(3), s.get(1), s.get(2)]).toEqual([2, 2, 1, 1]);
    expect(new Set(pickSides('team', [0, 1, 2], 0, new Map([[0, 1], [1, 1], [2, 1]])).values()).size).toBe(2);
  });
  it('gives every car its own grid box, robbers ahead of the cops', () => {
    for (const mode of ['cops', 'bomb', 'knockout', 'team'] as const) for (let n = 2; n <= 8; n++) {
      const ids = [...Array(n).keys()], sides = pickSides(mode, ids, 3), box = gridFor(mode, ids, sides); expect(new Set(box.values()).size).toBe(n);
      if (mode === 'cops') expect(Math.max(...ids.filter((i) => sides.get(i) === 2).map((i) => box.get(i)!))).toBeLessThan(Math.min(...ids.filter((i) => sides.get(i) === 1).map((i) => box.get(i)!)));
    }
  });
});

it('measures the gap between two bodies', () => {
  const { sim } = setup('bomb', 2, 20), [a, b] = sim.cars;
  put(sim, a, 200); put(sim, b, 200, 4); expect(gapBetween(a, b)).toBeCloseTo(4 - a.spec.hull.halfWidth - b.spec.hull.halfWidth, 1);
  put(sim, b, 212); expect(gapBetween(a, b)).toBeGreaterThan(5); put(sim, b, 201); expect(gapBetween(a, b)).toBeLessThan(0);
});

describe('Hot Bomb', () => {
  it('passes on a touch, not straight back, and takes out whoever holds it at zero', () => {
    const { sim, party } = setup('bomb', 3, 5), [a, b, c] = sim.cars; put(sim, a, 100); put(sim, b, 400); put(sim, c, 700);
    step(sim, party, 4 * 60 + 2); const from = sim.cars.find((x) => x.id === party.holder)!; expect(from).toBeDefined();
    const others = sim.cars.filter((x) => x !== from), to = others[0]; step(sim, party, 120);
    const at = from.progress.s; put(sim, to, at, 2.05); from.state.hint = -1; step(sim, party, 3); expect(party.holder).toBe(to.id);
    step(sim, party, 70); expect(party.holder).toBe(to.id); // still side by side: the giver is safe for now
    put(sim, from, 1500); step(sim, party, 5 * 60); expect(party.cars.get(to.id)!.out).toBeGreaterThan(0); expect(to.benched).toBe(true); expect(party.over).toBe(0);
    step(sim, party, 20 * 60); expect(party.over).toBeGreaterThan(0); expect(placing(sim, party).at(-1)).toBe(to); expect(party.cars.get(placing(sim, party)[0].id)!.out).toBe(0);
  });
});

describe('Cops and Robbers', () => {
  it('busts a robber on the third bump, with a rest between two', () => {
    const { sim, party } = setup('cops', 3, 60), cop = sim.cars.find((c) => party.cars.get(c.id)!.team === 1)!, [r, other] = sim.cars.filter((c) => c !== cop); put(sim, other, 1200);
    const bump = () => { put(sim, r, 300); put(sim, cop, 300, 2.0); step(sim, party, 2); };
    bump(); expect(party.cars.get(r.id)!.lives).toBe(LIVES - 1); bump(); expect(party.cars.get(r.id)!.lives).toBe(LIVES - 1);
    step(sim, party, 310); bump(); step(sim, party, 310); bump(); const p = party.cars.get(r.id)!;
    expect(p.team).toBe(1); expect(p.out).toBeGreaterThan(0); expect(party.cars.get(cop.id)!.tags).toBe(1); expect(party.over).toBe(0); expect(r.benched).toBe(false);
  });
  it('is won by a robber still free at the end, who is placed first', () => {
    const { sim, party } = setup('cops', 3, 5); sim.cars.forEach((c, i) => put(sim, c, 200 + i * 300)); step(sim, party, 5 * 60 + 2);
    expect(party.won).toBe(2); expect(party.cars.get(placing(sim, party)[0].id)!.team).toBe(2);
  });
});

it('Knockout removes the last car each time the clock runs out', () => {
  const { sim, party } = setup('knockout', 3, 4); sim.cars.forEach((c, i) => { put(sim, c, 100 + i * 100); c.progress.lap = 1; c.progress.next = 1; });
  step(sim, party, 12 * 60 + 2); expect(party.cars.get(0)!.out).toBeGreaterThan(0); expect(party.over).toBe(0);
  step(sim, party, 4 * 60 + 2); expect(party.cars.get(1)!.out).toBeGreaterThan(0); expect(party.over).toBeGreaterThan(0); expect(placing(sim, party).map((c) => c.id)).toEqual([2, 1, 0]);
});

describe('team points', () => {
  it('adds up the finishers and breaks a tie on the first car home', () => {
    expect(teamScore([1, 2, 2, 1])).toEqual([15, 14]); expect(teamScore([1, 2, 2, 1], (i) => i < 2)).toEqual([10, 8]);
    expect(teamWinner([1, 2], [5, 5])).toBe(1); expect(teamWinner([1, 2], [5, 6])).toBe(2);
  });
  it('counts only as many cars as the smaller team has', () => { expect(teamScore([1, 2, 2])).toEqual([10, 8]); });
  it('pays the winning side extra in the series', () => {
    const f: Entry[] = [1, 2].map((place) => ({ place, time: 60, style: 0, points: 0, wins: 0, gained: 0 })); awardParty(f, () => true, (_, i) => i === 1, true);
    expect(f.map((p) => [p.gained, p.wins])).toEqual([[10, 0], [11, 1]]);
  });
});

it('a plain race or drift never touches the party hooks', () => {
  expect(MODES.slice(0, 2)).toEqual(['race', 'drift']); expect(lapsFor('race', 3)).toBe(3); expect(MODE_INFO.race.timed).toBeUndefined();
  const sim = new RaceSim(getTrack('coastal'), 1), c = sim.addCar(0, CARS[0].id, 0); expect(c.drives).toBe(c.spec); expect(c.benched).toBe(false); expect(c.level).toBe(0);
});

describe('bots play each mode to an end', () => {
  const play = (mode: PartyMode, n: number, span: number, track: string, turn: number) => {
    const { sim, party } = setup(mode, n, span, track, turn), line = new RacingLine(sim.track), ai = sim.cars.map((c, i) => new AiDriver(c, line, 0.9 - (i % 4) * 0.06, ((i % 3) - 1) * 0.9));
    let passes = 0, was = -1, t = 0; const log: string[] = [];
    while (!party.over && t++ < 60 * 400) {
      for (const a of ai) a.car.input = partyDrive(sim, party, a, 0); sim.step(); party.step(sim);
      if (party.holder !== was) { if (was >= 0 && party.holder >= 0) passes++; was = party.holder; }
      for (const c of sim.cars) if (!Number.isFinite(c.body.translation().x)) throw new Error('lost a car');
    }
    log.push(`${mode} n=${n} ${track}: ${Math.round(sim.tick / 60)} s, won ${party.won}, passes ${passes}, bumps ${[...party.cars.values()].map((p) => (p.out ? 'out' : p.lives)).join(' ')}, tags ${[...party.cars.values()].map((p) => p.tags).join('')}`);
    if (process.env.PARTY_LOG) console.log(log.join('\n'));
    return { sim, party, passes };
  };
  const long = 120_000;
  it('bomb', () => { const r = play('bomb', 4, 20, 'coastal', 0); expect(r.party.over).toBeGreaterThan(0); expect([...r.party.cars.values()].filter((p) => !p.out)).toHaveLength(1); expect(r.passes).toBeGreaterThan(0); }, long);
  it('knockout', () => { const r = play('knockout', 4, 20, 'coastal', 0); expect([...r.party.cars.values()].filter((p) => !p.out)).toHaveLength(1); }, long);
  it('cops', () => { const r = play('cops', 6, 120, 'coastal', 1); expect([1, 2]).toContain(r.party.won); }, long);
  if (process.env.PARTY_LOG) for (const track of ['city', 'mountain', 'monza']) for (const [m, n, s] of [['bomb', 5, 20], ['cops', 6, 120], ['cops', 3, 120], ['bomb', 3, 20]] as const) it(`${m} ${n} ${track}`, () => { play(m, n, s, track, 2); }, long);
});
it('puts the roles on the cars', () => {
  const { sim, party } = setup('bomb', 3, 20); party.holder = 1; applyRoles(sim, party); expect(sim.cars.map((c) => c.hunter)).toEqual([false, true, false]);
  expect(sim.cars[1].level).toBeGreaterThan(sim.cars[0].level); expect(sim.cars[0].drives.cap).toBeCloseTo(sim.cars[2].drives.cap);
});
