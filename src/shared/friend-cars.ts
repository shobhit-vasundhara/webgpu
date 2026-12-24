import { CARS, carClass, getCar, rating, type CarSpec } from './cars';
import { withTune } from './tuning';

/** Friend rooms with random cars: the server hands out the cars and nobody can pick one. Only S and X class cars are in
 *  the draw. The open-wheeler and the bike stay out: next to road cars they are a different sport. */
export const DRAW: CarSpec[] = CARS.filter((c) => 'SX'.includes(carClass(rating(c))) && !c.bike && c.id !== 'mcl35');

/** Drawn cars differ in looks, sound and size only. They all drive on these numbers, those of a mid-field hypercar:
 *  on their own numbers the quickest car in the draw is more than 5% faster per lap than the slowest. */
const EVEN = Object.freeze({
  mass: 1380, torque: 1000, gears: [3.2, 2.3, 1.75, 1.38, 1.12, 0.92], finalDrive: 3.5, drag: 0.6, downforce: 3.3,
  gripFront: 1.78, gripRear: 1.8, driveFront: 0.3, topSpeed: 290, nitroThrust: 7.4, driftAngle: 0.7,
  steerResponse: 1, steerAngle: 1, steerReturn: 1, brakes: 1,
});

/** What a car in a room drives on. The server and every client must build it the same way, or prediction drifts apart. */
export const roomSpec = (car: string, tune: string, random: boolean): CarSpec => withTune(random ? { ...getCar(car), ...EVEN } : getCar(car), tune);

/** A car for each player: no two alike, and never the one a player had last. `last` holds those, '' for none. */
export function drawCars(last: string[], taken: Iterable<string> = [], random = Math.random): string[] {
  const used = new Set(taken), left = DRAW.map((c) => c.id).filter((id) => !used.has(id));
  for (let i = left.length - 1; i > 0; i--) { const k = Math.floor(random() * (i + 1)); [left[i], left[k]] = [left[k], left[i]]; }
  return last.map((was) => { const at = left.findIndex((id) => id !== was); return left.splice(Math.max(0, at), 1)[0] ?? DRAW[0].id; });
}
