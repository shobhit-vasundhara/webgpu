import { beforeAll, describe, expect, it } from 'vitest';
import { AiDriver, RacingLine } from '../src/shared/ai';
import { carClass, CARS, rating, ROOM_TUNE } from '../src/shared/cars';
import { DRAW, drawCars, roomSpec } from '../src/shared/friend-cars';
import { initPhysics, RaceSim } from '../src/shared/sim';
import { getTrack } from '../src/shared/tracks';
import { tuneFor } from '../src/shared/tuning';

beforeAll(() => initPhysics());

describe('random cars in friend rooms', () => {
  it('deals S and X class only, without the open-wheeler and the bike', () => {
    expect(DRAW.length).toBeGreaterThanOrEqual(9); // eight players, and a fresh car for each
    for (const c of DRAW) { expect(['S', 'X']).toContain(carClass(rating(c))); expect(c.bike).toBeFalsy(); expect(c.id).not.toBe('mcl35'); }
  });
  it('gives a full room eight different cars, none of them the last one', () => {
    let had = Array(8).fill('') as string[]; const seen = new Set<string>();
    for (let n = 0; n < 300; n++) {
      const now = drawCars(had); expect(new Set(now).size).toBe(8); now.forEach((id, i) => { expect(id).not.toBe(had[i]); seen.add(id); }); had = now;
    }
    expect(seen.size).toBe(DRAW.length);
    for (let n = 0; n < 50; n++) expect(had).not.toContain(drawCars([''], had)[0]);
  });
  it('keeps the steering a player likes and drops any extra speed or grip', () => {
    const raw = { steerAngle: 0.8, torque: 2000, topSpeed: 400, gripFront: 2.6, mass: 300 }, t = tuneFor('senna', raw, true);
    expect(JSON.parse(t)).toEqual({ steerAngle: 0.8 }); expect(tuneFor('senna', { torque: 2000 }, true)).toBe('');
    const s = roomSpec('senna', t, true); expect(s.torque).toBe(roomSpec('noire', '', true).torque); expect(s.steerAngle).toBe(0.8);
    expect(roomSpec('senna', '', false)).toBe(CARS.find((c) => c.id === 'senna'));
  });
  it('makes every car in the draw equally quick', () => {
    const line = new RacingLine(getTrack('harbor')), laps = DRAW.map((c) => {
      const sim = new RaceSim(getTrack('harbor'), 1), car = sim.addCar(0, c.id, 0, ROOM_TUNE), ai = new AiDriver(car, line, 1); sim.retune(car, roomSpec(c.id, '', true)); sim.startTick = 0;
      while (!car.progress.finish && sim.tick < 60 * 200) { car.input = ai.drive(sim, 0); sim.step(); }
      const t = sim.tick / 60; sim.dispose(); return t;
    });
    if (process.env.PARTY_LOG) console.log(DRAW.map((c, i) => `${c.id} ${laps[i].toFixed(2)}`).join('\n'));
    expect(Math.max(...laps) / Math.min(...laps)).toBeLessThan(1.01);
  }, 60_000);
});
