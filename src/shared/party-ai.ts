import type { AiDriver } from './ai';
import { F_NITRO, F_RECOVER, type DriverInput } from './input';
import { clamp, rotate, vec } from './math';
import type { PartyState } from './party';
import type { RaceSim, SimCar } from './sim';

/** How a bot plays a party mode: it drives the racing line as always, and near another car it hunts or dodges. */
export function partyDrive(sim: RaceSim, s: PartyState, ai: AiDriver, pace: number): DriverInput {
  const me = ai.car;
  if (s.mode === 'team' || s.mode === 'knockout' || s.over) return ai.drive(sim, pace);
  const mine = s.cars.get(me.id), L = sim.track.length, hunts = me.hunter;
  if (!mine || me.benched) return ai.drive(sim, sim.distance(me));
  const along = (c: SimCar) => { let d = c.progress.s - me.progress.s; if (d > L / 2) d -= L; else if (d < -L / 2) d += L; return d; };
  const others = sim.cars.filter((c) => c !== me && c.active && !c.benched && (hunts ? !c.hunter : c.hunter));
  const base = ai.drive(sim, sim.distance(me) + (hunts ? 900 : 200)); if (!others.length) return base;
  // Something behind is worth less than the same distance ahead: turning a car round takes time.
  const near = others.reduce((a, b) => { const k = (c: SimCar) => { const d = along(c); return d < 0 ? -d * 1.8 : d; }; return k(b) < k(a) ? b : a; }), d = along(near);
  const p = me.body.translation(), q = near.body.translation(), v = near.body.linvel(), f = rotate(me.body.rotation(), vec(0, 0, 1)), l = rotate(me.body.rotation(), vec(1, 0, 0));
  if (!hunts) {
    // Someone right behind: move off their line, more so for a better driver.
    if (d < 0 && d > -26) { const side = (q.x - p.x) * l.x + (q.z - p.z) * l.z; return { ...base, steer: clamp(base.steer - Math.sign(side || 1) * 0.16 * ai.skill, -1, 1), throttle: Math.max(base.throttle, 0.8), flags: base.flags | (me.state.nitro > 0.3 && Math.abs(base.steer) < 0.3 ? F_NITRO : 0) }; }
    return base;
  }
  if (d < -4) return d > -160 ? { ...base, throttle: me.tel.speed > 14 ? 0 : 0.4, brake: me.tel.speed > 22 ? 0.7 : 0, flags: base.flags & F_RECOVER } : base; // let them come round
  const push = me.state.nitro > 0.12 && Math.abs(base.steer) < 0.25 && base.brake < 0.1 ? F_NITRO : 0;
  if (d > 38) return { ...base, flags: base.flags | push };
  const lead = 0.12 + d * 0.012, x = q.x + v.x * lead - p.x, z = q.z + v.z * lead - p.z, angle = Math.atan2(x * l.x + z * l.z, x * f.x + z * f.z);
  return { throttle: base.brake > 0.5 ? 0.2 : 1, brake: base.brake > 0.5 ? base.brake * 0.7 : 0, steer: clamp(angle * 2.4 * (0.6 + 0.4 * ai.skill), -1, 1), flags: (base.flags & F_RECOVER) | (Math.abs(angle) < 0.2 ? push : 0) };
}
