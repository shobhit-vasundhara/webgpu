import type { CarSpec } from './cars';

/** What the admin panel can change, each with a plain-words explanation for people who don't play racing games. */
export interface Knob {
  key: string; label: string; info: string; min: number; max: number; step: number;
  /** In force when a vehicle doesn't say otherwise. */
  base?: number;
  /** Kept in radians, shown in degrees. */
  degrees?: boolean;
  /** Kept as a share of the normal amount, shown as a percentage. */
  percent?: boolean;
  unit?: string; bike?: boolean;
}
const knob = (key: string, label: string, min: number, max: number, step: number, more: Partial<Knob>, info: string): Knob => ({ key, label, info, min, max, step, ...more });
const rad = Math.PI / 180, share = { base: 1, percent: true };

export const ABOUT: Record<string, string> = {
  Steering: 'How it reacts when you press left or right. Feels too jumpy? Start here.',
  Grip: 'How well it holds the road, slides and stops.',
  Speed: 'How fast it goes and how quickly it gets there.',
  Bike: 'How the bike moves its body. Looks only: it does not change the driving.',
  Camera: 'Where you watch from. It does not change the driving.',
};
export const CAR_KNOBS: Record<string, Knob[]> = {
  Steering: [
    knob('steerAngle', 'Steering amount', 0.2, 1.3, 0.01, share, 'How much it turns when you press left or right. Lower is calmer, higher turns sharper.'),
    knob('steerResponse', 'Turn-in speed', 0.15, 2, 0.01, share, 'How quickly it starts to turn after you press a key. Lower is smoother, higher is instant.'),
    knob('steerReturn', 'Straighten-up speed', 0.2, 2, 0.01, share, 'How quickly it goes straight again after you let go of the key.'),
  ],
  Grip: [
    knob('gripFront', 'Front grip', 0.8, 2.6, 0.01, {}, 'How hard the front tyres hold the road. Too low and it runs wide, straight on in a corner.'),
    knob('gripRear', 'Rear grip', 0.8, 2.6, 0.01, {}, 'How hard the back tyres hold the road. Too low and the back slides out.'),
    knob('downforce', 'Downforce', 0, 8, 0.1, {}, 'Air pushing it onto the road. Higher holds better in fast corners. Little effect when slow.'),
    knob('brakes', 'Brake strength', 0.3, 2, 0.01, share, 'How hard it stops. Higher stops in a shorter distance.'),
    knob('driftAngle', 'Drift angle', 5 * rad, 65 * rad, rad, { degrees: true, unit: '°' }, 'How far sideways it goes when you slide through a corner with the drift button.'),
    knob('mass', 'Weight', 300, 2500, 10, { unit: ' kg' }, 'Heavier is harder for others to push away, but slower to pick up speed.'),
  ],
  Speed: [
    knob('topSpeed', 'Top speed', 100, 400, 1, { unit: ' km/h' }, 'The fastest it can go without nitro. Engine upgrades add a little more.'),
    knob('torque', 'Engine power', 200, 2000, 10, { unit: ' Nm' }, 'How strongly it pulls away and speeds up.'),
    knob('nitroThrust', 'Nitro push', 0, 20, 0.1, {}, 'How hard the nitro button shoves you forward.'),
    knob('drag', 'Air drag', 0.2, 1.4, 0.01, {}, 'Air holding it back. Higher makes it slower at high speed.'),
    knob('driveFront', 'Power to front wheels', 0, 0.7, 0.01, { percent: true }, 'How much of the engine drives the front wheels. 0% pushes from the back and slides more easily. Higher is steadier.'),
  ],
  Bike: [
    knob('lean', 'Lean amount', 0, 1.2, 0.01, { base: 0.55, bike: true }, 'How much the bike tips over in a corner.'),
    knob('leanMax', 'Deepest lean', 10 * rad, 65 * rad, rad, { base: 50 * rad, degrees: true, unit: '°', bike: true }, 'The furthest it may tip. 0° is upright, 90° would be lying flat.'),
    knob('leanSpeed', 'Lean speed', 1, 15, 0.1, { base: 5, bike: true }, 'How quickly it tips over and comes back up.'),
    knob('wheelie', 'Wheelie height', 0, 2, 0.01, { ...share, bike: true }, 'How high the front wheel lifts when you speed up hard. 0% keeps it on the ground.'),
  ],
};
export const CAMERA_KNOBS: Knob[] = [
  knob('distance', 'Distance', 0.5, 2, 0.01, share, 'How far behind you the camera stays.'),
  knob('height', 'Height', 0.5, 2, 0.01, share, 'How high above the road the camera sits.'),
  knob('fov', 'Wider view', -20, 30, 1, { base: 0, unit: '°' }, 'Higher shows more of the road and feels faster. Lower zooms in.'),
  knob('follow', 'Follow speed', 0.3, 2, 0.01, share, 'How quickly the camera turns with you. Lower is smoother and lazier.'),
];

export type Values = Record<string, number>;
export interface Tuning { cars: Record<string, Values>; camera: Values }
const pick = (knobs: Knob[], raw: unknown): Values => {
  const out: Values = {}, from = (raw ?? {}) as Values;
  for (const k of knobs) { const v = from[k.key]; if (typeof v === 'number' && Number.isFinite(v)) out[k.key] = Math.min(k.max, Math.max(k.min, v)); }
  return out;
};
/** Keeps only known settings, inside their ranges, whatever was stored. */
export function cleanTuning(raw: unknown): Tuning {
  const t = (raw ?? {}) as Partial<Tuning>, all = Object.values(CAR_KNOBS).flat(), cars: Tuning['cars'] = {};
  for (const [id, v] of Object.entries(t.cars ?? {})) { const c = pick(all, v); if (/^[a-z0-9-]+$/i.test(id) && Object.keys(c).length) cars[id] = c; }
  return { cars, camera: pick(CAMERA_KNOBS, t.camera) };
}

/** One player's own handling changes for one vehicle, checked and clamped, as the text a room stores. Empty for none.
 *  `feel` keeps only how the steering reacts, for rooms where every car must be equally quick. */
export function tuneFor(car: string, raw: unknown, feel = false): string {
  const c = cleanTuning({ cars: { [car]: raw } }).cars[car], kept = c && feel ? pick(CAR_KNOBS.Steering, c) : c;
  return kept && Object.keys(kept).length ? JSON.stringify(kept) : '';
}
/** A vehicle's spec with a player's stored changes on top. The server and every client build it the same way. */
export function withTune(spec: CarSpec, json: string): CarSpec {
  if (!json) return spec;
  try { return { ...spec, ...cleanTuning({ cars: { [spec.id]: JSON.parse(json) } }).cars[spec.id] }; } catch { return spec; }
}
