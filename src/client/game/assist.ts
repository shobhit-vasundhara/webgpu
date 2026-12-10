import { RacingLine } from '../../shared/ai';
import { F_ANALOG, F_HANDBRAKE, type DriverInput } from '../../shared/input';
import { clamp, clamp01, rotate, vec } from '../../shared/math';
import type { SimCar } from '../../shared/sim';
import type { Track } from '../../shared/track';

/** full = Easy, brake = Normal, off = Pro. */
export type AssistLevel = 'off' | 'brake' | 'full';
const lines = new WeakMap<Track, RacingLine>();

/**
 * Driving help, applied to the player's inputs before they are sent. The simulation never knows about it, so client and
 * server stay identical, and assisted cars obey the same physics as everyone else.
 *
 * Steering is read as "move over there" rather than as a wheel angle: the car aims at a point on the road ahead, offset to
 * the side being pressed. It therefore cannot over-rotate, and it stays off the barriers. Drifts are left to the driver.
 */
export function assist(level: AssistLevel, input: DriverInput, car: SimCar, track: Track): DriverInput {
  // On a shortcut the main road's line means nothing: the driver steers.
  if (level === 'off' || car.state.hint < 0 || car.tel.road >= 0) return input;
  let line = lines.get(track); if (!line) lines.set(track, (line = new RacingLine(track)));
  const i = car.state.hint, n = track.count, v = car.tel.speed, out = { ...input }, sliding = car.state.drift !== 0 || (input.flags & F_HANDBRAKE) !== 0;
  if (sliding || v < 5) return out;
  const over = v - Math.min(line.speed[(i + 2) % n], line.speed[(i + 6) % n]) * (level === 'full' ? 0.96 : 1.02);
  if (over > 0) { out.throttle = Math.min(out.throttle, clamp01(1 - over * 0.3)); out.brake = Math.max(out.brake, clamp01((over - 1) * 0.2)); }

  const look = 7 + v * 0.36, j = (i + Math.round(look / track.step)) % n, lim = track.def.halfWidth - 1.3, lat = car.tel.lateral, p = car.body.translation(), q = car.body.rotation(), f = rotate(q, vec(0, 0, 1)), l = rotate(q, vec(1, 0, 0));
  const held = Math.abs(input.steer) > 0.08, aim = clamp(held ? lat + input.steer * (3.5 + v * 0.07) : lat + (level === 'full' ? (line.offset[j] - lat) * 0.25 : 0), -lim, lim);
  const x = track.px[j] + track.lx[j] * aim - p.x, z = track.pz[j] + track.lz[j] * aim - p.z, angle = Math.atan2(x * l.x + z * l.z, x * f.x + z * f.z);
  const lock = Math.min(0.58, Math.atan((2.8 * 29) / Math.max(v * v, 20)) + 0.1), steer = clamp((Math.atan((2.8 * 2 * Math.sin(angle)) / look) / lock) * 1.25, -1, 1);
  // Facing far from the road direction (after a crash, or turning round): the player has full control.
  if (f.x * track.tx[i] + f.z * track.tz[i] < 0.5) return out;
  out.steer = level === 'full' || held ? steer : steer * 0.6;
  // The aim controller recomputes every tick; it was tuned against the keyboard's steering ramp, so keep that ramp.
  out.flags &= ~F_ANALOG;
  return out;
}
