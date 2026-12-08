export interface CarSpec {
  id: string;
  name: string;
  tagline: string;
  mass: number;
  torque: number; // Nm, peak
  gears: number[];
  finalDrive: number;
  drag: number;
  downforce: number;
  gripFront: number;
  gripRear: number;
  driveFront: number; // share of torque at the front axle
  nitroThrust: number; // m/s^2
  topSpeed: number; // km/h, governed, before upgrades
  driftAngle: number; // rad, at full lock
  /** Garage bars, 0..1 */
  stats: { speed: number; acceleration: number; handling: number; drift: number; nitro: number };
  kit: 'gt' | 'street' | 'track';
  model: 'concept' | 'm4' | 'p911' | 'p930' | 'r35';
  /** Collision footprint in metres, measured from the model. */
  hull: { halfWidth: number; front: number; rear: number };
}
const CONCEPT = { model: 'concept' as const, hull: { halfWidth: 1.12, front: 2.4, rear: 1.94 } };

const deg = Math.PI / 180;
export const CARS: CarSpec[] = [
  {
    id: 'm4', name: 'BMW M4 Competition', tagline: 'Rear-biased coupe. Grips hard, slides on request', kit: 'street', model: 'm4', hull: { halfWidth: 0.96, front: 2.38, rear: 2.41 },
    mass: 1420, torque: 815, gears: [3.1, 2.2, 1.66, 1.32, 1.08, 0.9, 0.76], finalDrive: 3.5,
    drag: 0.6, downforce: 2, gripFront: 1.74, gripRear: 1.84, driveFront: 0.3,
    topSpeed: 207, nitroThrust: 7.1, driftAngle: 40 * deg,
    stats: { speed: 0.8, acceleration: 0.83, handling: 0.8, drift: 0.8, nitro: 0.76 },
  },
  {
    id: 'p911', name: 'Porsche 911 Carrera 4S', tagline: 'All-wheel drive. Calm, quick and precise', kit: 'street', model: 'p911', hull: { halfWidth: 0.93, front: 2.31, rear: 2.08 },
    mass: 1360, torque: 770, gears: [3.15, 2.25, 1.7, 1.35, 1.1, 0.92, 0.78], finalDrive: 3.5,
    drag: 0.59, downforce: 2.3, gripFront: 1.78, gripRear: 1.92, driveFront: 0.4,
    topSpeed: 210, nitroThrust: 6.8, driftAngle: 35 * deg,
    stats: { speed: 0.82, acceleration: 0.84, handling: 0.9, drift: 0.56, nitro: 0.72 },
  },
  {
    id: 'p930', name: 'Porsche 930 Turbo', tagline: '1975 rear-drive classic. Sideways is normal', kit: 'street', model: 'p930', hull: { halfWidth: 0.98, front: 2.2, rear: 2.2 },
    mass: 1300, torque: 780, gears: [2.95, 2.1, 1.6, 1.27, 1.03, 0.86, 0.72], finalDrive: 3.5,
    drag: 0.6, downforce: 1.7, gripFront: 1.72, gripRear: 1.77, driveFront: 0.1,
    topSpeed: 218, nitroThrust: 7.7, driftAngle: 44 * deg,
    stats: { speed: 0.9, acceleration: 0.8, handling: 0.66, drift: 0.95, nitro: 0.86 },
  },
  {
    id: 'r35', name: 'Nissan GT-R R35', tagline: 'Twin-turbo all-wheel drive. Launches like nothing else', kit: 'street', model: 'r35', hull: { halfWidth: 0.97, front: 2.43, rear: 2.26 },
    mass: 1480, torque: 925, gears: [3.15, 2.22, 1.67, 1.32, 1.07, 0.89, 0.75], finalDrive: 3.5,
    drag: 0.58, downforce: 2.3, gripFront: 1.78, gripRear: 1.9, driveFront: 0.45,
    topSpeed: 222, nitroThrust: 7.4, driftAngle: 36 * deg,
    stats: { speed: 0.93, acceleration: 0.95, handling: 0.84, drift: 0.6, nitro: 0.8 },
  },
  {
    id: 'vantara', name: 'Vantara S', tagline: 'Balanced all-wheel-drive grand tourer', kit: 'street', ...CONCEPT,
    mass: 1400, torque: 800, gears: [3.1, 2.2, 1.66, 1.32, 1.08, 0.9, 0.76], finalDrive: 3.5,
    drag: 0.6, downforce: 1.9, gripFront: 1.72, gripRear: 1.84, driveFront: 0.4,
    topSpeed: 205, nitroThrust: 7, driftAngle: 38 * deg,
    stats: { speed: 0.78, acceleration: 0.82, handling: 0.8, drift: 0.7, nitro: 0.75 },
  },
  {
    id: 'kestrel', name: 'Kestrel GT-R', tagline: 'Track aero. Brakes late, corners flat', kit: 'track', ...CONCEPT,
    mass: 1280, torque: 720, gears: [3.2, 2.3, 1.74, 1.38, 1.14, 0.96, 0.82], finalDrive: 3.5,
    drag: 0.64, downforce: 3.1, gripFront: 1.84, gripRear: 1.96, driveFront: 0.3,
    topSpeed: 212, nitroThrust: 6.4, driftAngle: 34 * deg,
    stats: { speed: 0.7, acceleration: 0.78, handling: 0.97, drift: 0.5, nitro: 0.66 },
  },
  {
    id: 'ronin', name: 'Ronin V10', tagline: 'Rear-drive. Long slides, huge top end', kit: 'gt', ...CONCEPT,
    mass: 1460, torque: 900, gears: [2.9, 2.06, 1.56, 1.24, 1.0, 0.83, 0.69], finalDrive: 3.5,
    drag: 0.57, downforce: 1.6, gripFront: 1.7, gripRear: 1.74, driveFront: 0.12,
    topSpeed: 226, nitroThrust: 8, driftAngle: 44 * deg,
    stats: { speed: 0.96, acceleration: 0.74, handling: 0.62, drift: 0.96, nitro: 0.9 },
  },
];
export const getCar = (id: string) => CARS.find((c) => c.id === id) ?? CARS[0];

export type UpgradeKind = 'engine' | 'grip' | 'nitro';
export type Upgrades = Record<UpgradeKind, number>;
export const MAX_UPGRADE = 5, STOCK: Upgrades = Object.freeze({ engine: 0, grip: 0, nitro: 0 });
/** Everyone drives the same tune in friends' rooms, so the best driver wins. */
export const ROOM_TUNE: Upgrades = Object.freeze({ engine: 2, grip: 2, nitro: 2 });
/** What the simulation drives: a car with its upgrades applied. Speeds in m/s. */
export interface TunedSpec extends CarSpec { cap: number; nitroCap: number; nitroBurn: number }
export function tune(spec: CarSpec, up: Upgrades): TunedSpec {
  const lv = (n: number) => Math.max(0, Math.min(MAX_UPGRADE, Math.floor(n) || 0)), e = lv(up.engine), g = lv(up.grip), n = lv(up.nitro);
  const cap = (spec.topSpeed + e * 11) / 3.6, nitroCap = cap + (28 + n * 4) / 3.6;
  // Gearing follows the governor, so seventh gear is always worth reaching; torque is scaled to keep thrust the same.
  const finalDrive = (8200 * 0.97 * 0.385) / (9.549 * nitroCap * spec.gears.at(-1)!);
  return { ...spec, cap, nitroCap, nitroBurn: 3.4 + n * 0.35, finalDrive, torque: ((spec.torque * spec.finalDrive) / finalDrive) * (1.08 + e * 0.05), gripFront: spec.gripFront * (1.2 + g * 0.03), gripRear: spec.gripRear * (1.24 + g * 0.03), nitroThrust: spec.nitroThrust * (1 + n * 0.06) };
}

export const PAINTS = [
  { id: 'carmine', name: 'Carmine', color: 0x9a0606 }, { id: 'solar', name: 'Solar', color: 0xe05a00 },
  { id: 'azure', name: 'Azure', color: 0x0a3fa8 }, { id: 'verdant', name: 'Verdant', color: 0x07512f },
  { id: 'pearl', name: 'Pearl', color: 0xc9ccd1 }, { id: 'graphite', name: 'Graphite', color: 0x24272b },
  { id: 'acid', name: 'Acid', color: 0x9fc400 }, { id: 'violet', name: 'Violet', color: 0x3d0f78 },
];

/** Dimensions measured from the car model; model origin is on the ground. */
export const BODY = {
  comHeight: 0.44, comZ: 0.06,
  halfWidth: 1.12, front: 2.4, rear: 1.94, halfHeight: 0.36,
  wheelRadius: 0.385, wheelX: 0.98, frontZ: 1.485, rearZ: -1.31,
};
