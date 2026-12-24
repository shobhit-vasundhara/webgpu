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
  /** What the garage tells: these stand in for the real values on that page only. The car drives on the real ones,
   *  unless the owner turns its boost off in the admin panel: then it drives on these too. */
  listed?: Partial<Pick<CarSpec, 'mass' | 'torque' | 'topSpeed' | 'nitroThrust' | 'driveFront' | 'gripFront' | 'gripRear' | 'downforce' | 'drag'>>;
  /** Garage bars, 0..1 */
  stats: { speed: number; acceleration: number; handling: number; drift: number; nitro: number };
  kit: 'gt' | 'street' | 'track';
  /** Folder under public/assets/car ('concept' is the root). Cars dropped into cars-inbox use their own id. */
  model: string;
  /** Exhaust tip [x, y, z, side]: side 1 or -1 for a single pipe on that side, else a pair at ±x. Built-in cars keep theirs in model.ts. */
  exhaust?: [number, number, number, number?];
  /** How fast a key winds the steering in, against the usual (1). A light, high-grip car turns in faster than the
   *  driver expects at the same rate, so it gets a slower one. Keys only: a stick is metered by the hand. */
  steerResponse?: number;
  /** How far full steering turns the car, against the usual (1). Below 1 it asks for less than the tyres could give. */
  steerAngle?: number;
  /** How fast the steering comes back to straight, against the usual (1). */
  steerReturn?: number;
  /** Braking force, against the usual (1). */
  brakes?: number;
  /** Stars needed to unlock, for cars not listed in career.ts. */
  stars?: number;
  /** Attribution for the credits screen. */
  credit?: string;
  /** Factory colour, picked when the car is chosen in the garage. Cars in a printed livery have none: paint does not change them. */
  paint?: string;
  /** Wears a printed livery from its model, so the paint picker is hidden. */
  livery?: boolean;
  /** A motorcycle: one wheel per axle and a rider, leaning into turns. Only its looks differ; it is simulated like any car. */
  bike?: boolean;
  /** Bikes, for show: lean per g of cornering, deepest lean (rad), how fast it tips (per second), wheelie height. */
  lean?: number; leanMax?: number; leanSpeed?: number; wheelie?: number;
  /** Collision footprint in metres, measured from the model. */
  hull: { halfWidth: number; front: number; rear: number };
}

import AUTO from './cars-auto.json';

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
    id: 'm3gtr', livery: true, name: 'BMW M3 GTR', tagline: 'Street-race legend in blue and silver', kit: 'street', model: 'm3gtr', hull: { halfWidth: 0.93, front: 2.29, rear: 2.27 },
    mass: 1300, torque: 800, gears: [3.4, 2.36, 1.75, 1.36, 1.08, 0.88], finalDrive: 3.5,
    drag: 0.6, downforce: 2.1, gripFront: 1.78, gripRear: 1.83, driveFront: 0,
    topSpeed: 222, nitroThrust: 7.6, driftAngle: 44 * deg,
    stats: { speed: 0.88, acceleration: 0.87, handling: 0.84, drift: 0.9, nitro: 0.85 },
  },
  {
    id: 'e36', paint: 'rose', name: 'BMW E36 M3 B58', tagline: 'Single-turbo B58 swap. Long, smoky slides', kit: 'street', model: 'e36', hull: { halfWidth: 0.86, front: 2.2, rear: 2.22 },
    mass: 1240, torque: 745, gears: [3.4, 2.36, 1.75, 1.36, 1.08, 0.88], finalDrive: 3.5,
    drag: 0.6, downforce: 1.6, gripFront: 1.75, gripRear: 1.72, driveFront: 0,
    topSpeed: 212, nitroThrust: 7.4, driftAngle: 48 * deg,
    stats: { speed: 0.84, acceleration: 0.85, handling: 0.7, drift: 0.97, nitro: 0.8 },
  },
  {
    id: 'gt3rs', paint: 'solar', name: 'Porsche 911 GT3 RS', tagline: 'Big wing, sharp nose, happiest in corners', kit: 'street', model: 'gt3rs', hull: { halfWidth: 0.99, front: 2.36, rear: 2.19 },
    mass: 1360, torque: 790, gears: [3.1, 2.2, 1.66, 1.32, 1.08, 0.9, 0.76], finalDrive: 3.5,
    drag: 0.6, downforce: 2.8, gripFront: 1.83, gripRear: 1.93, driveFront: 0,
    topSpeed: 226, nitroThrust: 7, driftAngle: 36 * deg,
    stats: { speed: 0.86, acceleration: 0.87, handling: 0.96, drift: 0.62, nitro: 0.74 },
  },
  {
    id: 'rx7', paint: 'skin-sunset', name: 'Mazda RX-7 FD', tagline: 'Light rotary coupe. Balanced and easy to slide', kit: 'street', model: 'rx7', hull: { halfWidth: 1.01, front: 2.15, rear: 2.13 },
    mass: 1230, torque: 740, gears: [3.4, 2.36, 1.75, 1.36, 1.08, 0.88], finalDrive: 3.5,
    drag: 0.59, downforce: 1.7, gripFront: 1.75, gripRear: 1.73, driveFront: 0,
    topSpeed: 214, nitroThrust: 7.4, driftAngle: 48 * deg,
    stats: { speed: 0.84, acceleration: 0.85, handling: 0.76, drift: 0.97, nitro: 0.8 },
  },
  {
    id: 'rs5', paint: 'skin-lemans', name: 'Audi RS5', tagline: 'All-wheel-drive coupe. Planted in any corner', kit: 'street', model: 'rs5', hull: { halfWidth: 1.02, front: 2.40, rear: 2.33 },
    mass: 1500, torque: 900, gears: [3.1, 2.2, 1.66, 1.32, 1.08, 0.9, 0.76], finalDrive: 3.5,
    drag: 0.59, downforce: 2.2, gripFront: 1.78, gripRear: 1.9, driveFront: 0.42,
    topSpeed: 220, nitroThrust: 7.2, driftAngle: 36 * deg,
    stats: { speed: 0.88, acceleration: 0.91, handling: 0.86, drift: 0.58, nitro: 0.78 },
  },
  {
    id: 'roadster', paint: 'pearl', name: 'Tesla Roadster', tagline: 'Instant torque, no waiting', kit: 'street', model: 'roadster', hull: { halfWidth: 0.93, front: 2.40, rear: 2.23 },
    mass: 1560, torque: 1010, gears: [3.1, 2.2, 1.66, 1.32, 1.08, 0.9, 0.76], finalDrive: 3.5,
    drag: 0.55, downforce: 2.3, gripFront: 1.82, gripRear: 1.92, driveFront: 0.42,
    topSpeed: 252, nitroThrust: 7.4, driftAngle: 35 * deg,
    stats: { speed: 0.95, acceleration: 0.99, handling: 0.87, drift: 0.55, nitro: 0.8 },
  },
  {
    id: 'sian', paint: 'acid', name: 'Lamborghini Sián', tagline: 'Hybrid V12 wedge. All drama', kit: 'street', model: 'sian', hull: { halfWidth: 1.02, front: 2.40, rear: 2.05 },
    mass: 1480, torque: 970, gears: [3.1, 2.2, 1.66, 1.32, 1.08, 0.9, 0.76], finalDrive: 3.5,
    drag: 0.58, downforce: 2.5, gripFront: 1.84, gripRear: 1.92, driveFront: 0.35,
    topSpeed: 262, nitroThrust: 7.8, driftAngle: 37 * deg,
    stats: { speed: 0.97, acceleration: 0.95, handling: 0.88, drift: 0.64, nitro: 0.86 },
  },
  {
    id: 'svj', paint: 'violet', name: 'Lamborghini Aventador SVJ', tagline: 'Wide, loud and glued down', kit: 'street', model: 'svj', hull: { halfWidth: 1.12, front: 2.63, rear: 2.22 },
    mass: 1500, torque: 960, gears: [3.1, 2.2, 1.66, 1.32, 1.08, 0.9, 0.76], finalDrive: 3.5,
    drag: 0.58, downforce: 2.7, gripFront: 1.85, gripRear: 1.93, driveFront: 0.35,
    topSpeed: 260, nitroThrust: 7.7, driftAngle: 36 * deg,
    stats: { speed: 0.96, acceleration: 0.94, handling: 0.91, drift: 0.62, nitro: 0.85 },
  },
  {
    id: 'agera', livery: true, name: 'Koenigsegg Agera RS', tagline: 'Rear-drive hypercar. Made for the long straight', kit: 'street', model: 'agera', hull: { halfWidth: 1.08, front: 2.32, rear: 1.96 },
    mass: 1390, torque: 980, gears: [3.1, 2.2, 1.66, 1.32, 1.08, 0.9, 0.76], finalDrive: 3.5,
    drag: 0.55, downforce: 2.6, gripFront: 1.85, gripRear: 2, driveFront: 0,
    topSpeed: 274, nitroThrust: 7.9, driftAngle: 38 * deg,
    stats: { speed: 0.99, acceleration: 0.96, handling: 0.88, drift: 0.68, nitro: 0.9 },
  },
  {
    id: 'mcl35', livery: true, name: 'McLaren MCL35M', tagline: 'Papaya open-wheeler. Glued to the road, savage on the straights', kit: 'street', model: 'mcl35', hull: { halfWidth: 1.02, front: 3.16, rear: 2.52 },
    mass: 798, torque: 860, gears: [3.1, 2.35, 1.86, 1.52, 1.28, 1.1, 0.96, 0.85], finalDrive: 3.4,
    // Mechanical grip close to a road racer's; the wings add the rest with speed, as on the real car. It used to grip
    // at 2.6 g at walking pace, so a key tap darted the nose in at any speed.
    drag: 0.75, downforce: 7, gripFront: 1.78, gripRear: 1.86, driveFront: 0, steerResponse: 0.85,
    topSpeed: 290, nitroThrust: 7.5, driftAngle: 18 * deg,
    stats: { speed: 1, acceleration: 1, handling: 1, drift: 0.3, nitro: 0.8 },
  },
  {
    id: 'supersport', bike: true, paint: 'carmine', name: 'Ducati SuperSport S', tagline: 'Two wheels. Leans hard, lifts its nose, slips through any gap', kit: 'street', model: 'supersport', hull: { halfWidth: 0.5, front: 1.12, rear: 1 },
    // Heavier than the real machine with its rider, so that a brush with a car is a shove and not a launch.
    mass: 640, torque: 560, gears: [3.1, 2.35, 1.86, 1.52, 1.28, 1.1], finalDrive: 3.4,
    drag: 0.42, downforce: 1.2, gripFront: 1.82, gripRear: 1.93, driveFront: 0,
    // A light bike darts about on a car's steering: it turns less for the same key, and winds in and out more gently.
    steerAngle: 0.85, steerResponse: 0.85, steerReturn: 0.9,
    topSpeed: 248, nitroThrust: 8, driftAngle: 32 * deg, exhaust: [0.16, 0.36, -0.46, -1],
    stats: { speed: 0.93, acceleration: 0.98, handling: 0.92, drift: 0.5, nitro: 0.9 },
    credit: 'Motorcycle: "Motorcycle [Ducati Super Sports]" by Noah; rider: "Racer Girl" by Peter_D. Both from Sketchfab, CC BY 4.0, modified.',
  },
  // Retired. Their models are still in public/assets/car: uncomment one to bring it back.
  // {
  //   id: 'p911', name: 'Porsche 911 Carrera 4S', tagline: 'All-wheel drive. Calm, quick and precise', kit: 'street', model: 'p911', hull: { halfWidth: 0.93, front: 2.31, rear: 2.08 },
  //   mass: 1360, torque: 770, gears: [3.15, 2.25, 1.7, 1.35, 1.1, 0.92, 0.78], finalDrive: 3.5,
  //   drag: 0.59, downforce: 2.3, gripFront: 1.78, gripRear: 1.92, driveFront: 0.4,
  //   topSpeed: 210, nitroThrust: 6.8, driftAngle: 35 * deg,
  //   stats: { speed: 0.82, acceleration: 0.84, handling: 0.9, drift: 0.56, nitro: 0.72 },
  // },
  // {
  //   id: 'p930', name: 'Porsche 930 Turbo', tagline: '1975 rear-drive classic. Sideways is normal', kit: 'street', model: 'p930', hull: { halfWidth: 0.98, front: 2.2, rear: 2.2 },
  //   mass: 1300, torque: 780, gears: [2.95, 2.1, 1.6, 1.27, 1.03, 0.86, 0.72], finalDrive: 3.5,
  //   drag: 0.6, downforce: 1.7, gripFront: 1.72, gripRear: 1.77, driveFront: 0.1,
  //   topSpeed: 218, nitroThrust: 7.7, driftAngle: 44 * deg,
  //   stats: { speed: 0.9, acceleration: 0.8, handling: 0.66, drift: 0.95, nitro: 0.86 },
  // },
  // {
  //   id: 'r35', name: 'Nissan GT-R R35', tagline: 'Twin-turbo all-wheel drive. Launches like nothing else', kit: 'street', model: 'r35', hull: { halfWidth: 0.97, front: 2.43, rear: 2.26 },
  //   mass: 1480, torque: 925, gears: [3.15, 2.22, 1.67, 1.32, 1.07, 0.89, 0.75], finalDrive: 3.5,
  //   drag: 0.58, downforce: 2.3, gripFront: 1.78, gripRear: 1.9, driveFront: 0.45,
  //   topSpeed: 222, nitroThrust: 7.4, driftAngle: 36 * deg,
  //   stats: { speed: 0.93, acceleration: 0.95, handling: 0.84, drift: 0.6, nitro: 0.8 },
  // },
  // {
  //   id: 's14', livery: true, name: 'Nissan 240SX S14 LS3', tagline: 'V8 swap. Torque on tap at any angle', kit: 'street', model: 's14', hull: { halfWidth: 0.97, front: 2.38, rear: 2.2 },
  //   mass: 1240, torque: 790, gears: [3.4, 2.36, 1.75, 1.36, 1.08, 0.88], finalDrive: 3.5,
  //   drag: 0.61, downforce: 1.6, gripFront: 1.74, gripRear: 1.7, driveFront: 0,
  //   topSpeed: 215, nitroThrust: 7.2, driftAngle: 50 * deg,
  //   stats: { speed: 0.87, acceleration: 0.9, handling: 0.66, drift: 1, nitro: 0.78 },
  // },
  // {
  //   id: 'jzx100', livery: true, name: 'Toyota Mark II JZX100', tagline: 'Four-door 2JZ drift saloon in full competition livery', kit: 'street', model: 'jzx100', hull: { halfWidth: 0.97, front: 2.48, rear: 2.59 },
  //   mass: 1433, torque: 880, gears: [3.4, 2.36, 1.75, 1.36, 1.08, 0.88], finalDrive: 3.5,
  //   drag: 0.6, downforce: 1.7, gripFront: 1.74, gripRear: 1.75, driveFront: 0,
  //   topSpeed: 214, nitroThrust: 7.3, driftAngle: 47 * deg,
  //   stats: { speed: 0.86, acceleration: 0.86, handling: 0.68, drift: 0.93, nitro: 0.8 },
  // },
  // {
  //   id: 'amr23', livery: true, name: 'Aston Martin AMR23', tagline: 'Open-wheel V6 hybrid. Glued to the road, savage on the straights', kit: 'street', model: 'amr23', hull: { halfWidth: 0.99, front: 2.95, rear: 2.28 },
  //   mass: 798, torque: 860, gears: [3.1, 2.35, 1.86, 1.52, 1.28, 1.1, 0.96, 0.85], finalDrive: 3.4,
  //   // Mechanical grip close to a road racer's; the wings add the rest with speed, as on the real car. It used to grip
  //   // at 2.6 g at walking pace, so a key tap darted the nose in at any speed.
  //   drag: 0.75, downforce: 7, gripFront: 1.78, gripRear: 1.86, driveFront: 0, steerResponse: 0.72,
  //   topSpeed: 290, nitroThrust: 7.5, driftAngle: 18 * deg,
  //   stats: { speed: 1, acceleration: 1, handling: 1, drift: 0.3, nitro: 0.8 },
  // },
  // {
  //   id: 'mcqueen', livery: true, name: 'Lightning McQueen', tagline: 'Number 95 stock car. Ka-chow', kit: 'street', model: 'mcqueen', hull: { halfWidth: 1.15, front: 2.33, rear: 2.33 },
  //   mass: 1500, torque: 900, gears: [2.9, 2.1, 1.6, 1.28, 1.05], finalDrive: 3.5,
  //   drag: 0.6, downforce: 2.1, gripFront: 1.8, gripRear: 1.82, driveFront: 0,
  //   topSpeed: 250, nitroThrust: 8, driftAngle: 40 * deg,
  //   stats: { speed: 0.95, acceleration: 0.88, handling: 0.82, drift: 0.75, nitro: 0.9 },
  // },
  // {
  //   id: 'c8', livery: true, name: 'Chevrolet Corvette C8 Widebody', tagline: 'Mid-engined V8 street racer in a hand-drawn wrap', kit: 'street', model: 'c8', hull: { halfWidth: 1.05, front: 2.7, rear: 2.44 },
  //   mass: 1530, torque: 950, gears: [2.9, 2.08, 1.6, 1.3, 1.08, 0.88, 0.7], finalDrive: 3.4,
  //   drag: 0.58, downforce: 2.4, gripFront: 1.86, gripRear: 1.9, driveFront: 0,
  //   topSpeed: 268, nitroThrust: 7.6, driftAngle: 42 * deg,
  //   stats: { speed: 0.97, acceleration: 0.93, handling: 0.86, drift: 0.78, nitro: 0.82 },
  // },
];
// Cars added by dropping a model into cars-inbox (tools/import-car.mjs writes this file).
CARS.push(...(AUTO as CarSpec[]));
export const getCar = (id: string) => CARS.find((c) => c.id === id) ?? CARS[0];

/** Performance index, 100..999, from the garage bars: the one number that says where a car sits in the field. */
export function rating(c: CarSpec) {
  const s = c.stats, score = 0.35 * s.speed + 0.3 * s.acceleration + 0.25 * s.handling + 0.1 * s.nitro;
  // Spread so the slowest street car sits near 420 and the open-wheeler near the top.
  return Math.round(Math.min(999, Math.max(100, 420 + (score - 0.804) * 3240)));
}
export const carClass = (r: number) => (r >= 900 ? 'X' : r >= 780 ? 'S' : r >= 640 ? 'A' : r >= 500 ? 'B' : r >= 350 ? 'C' : 'D');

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

export type Skin = 'stripes' | 'fade' | 'slash' | 'split' | 'sponsor';
export interface Paint { id: string; name: string; color: number; skin?: Skin; second?: number }
export const PAINTS: Paint[] = [
  // The first is what a new player starts with: the partner's blue and navy with its logo (client/car/sponsor-art.ts).
  { id: 'skin-asosensor', name: 'ASO Sensor', color: 0x0ea5e9, skin: 'sponsor', second: 0x06243c },
  { id: 'carmine', name: 'Carmine', color: 0x9a0606 }, { id: 'solar', name: 'Solar', color: 0xe05a00 },
  { id: 'azure', name: 'Azure', color: 0x0a3fa8 }, { id: 'verdant', name: 'Verdant', color: 0x07512f },
  { id: 'pearl', name: 'Pearl', color: 0xc9ccd1 }, { id: 'graphite', name: 'Graphite', color: 0x24272b },
  { id: 'acid', name: 'Acid', color: 0x9fc400 }, { id: 'violet', name: 'Violet', color: 0x3d0f78 },
  // Factory colours of the drift builds.
  { id: 'rose', name: 'Rosé Metallic', color: 0x96001b }, { id: 'sfd-purple', name: 'Midnight Purple', color: 0x190030 },
  { id: 'impact-yellow', name: 'Impact Yellow Pearl', color: 0xc57400 }, { id: 'impact-blue', name: 'Impact Blue', color: 0x1240c0 },
  { id: 'jet-black', name: 'Jet Black Metallic', color: 0x161616 },
  // Two-colour skins: a pattern in the second colour over the first.
  { id: 'skin-lemans', name: 'Le Mans Stripes', color: 0x0a2f8c, skin: 'stripes', second: 0xe8e8e4 }, { id: 'skin-viper', name: 'Crimson Stripes', color: 0xc9ccd1, skin: 'stripes', second: 0x9a0606 },
  { id: 'skin-sunset', name: 'Sunset Fade', color: 0xe04800, skin: 'fade', second: 0x3a0a66 }, { id: 'skin-arctic', name: 'Arctic Fade', color: 0xd5dde2, skin: 'fade', second: 0x0648b8 },
  { id: 'skin-volt', name: 'Volt Slash', color: 0x17191c, skin: 'slash', second: 0x9fd400 }, { id: 'skin-ember', name: 'Ember Slash', color: 0x17191c, skin: 'slash', second: 0xe03a00 },
  { id: 'skin-motorsport', name: 'Motorsport', color: 0xd5d8da, skin: 'slash', second: 0x0c3fa8 }, { id: 'skin-duotone', name: 'Papaya Duotone', color: 0xee5a00, skin: 'split', second: 0x121416 },
  { id: 'skin-mint', name: 'Mint Duotone', color: 0x4fb89a, skin: 'split', second: 0x101a2c },
];

/** Dimensions measured from the car model; model origin is on the ground. */
export const BODY = {
  comHeight: 0.44, comZ: 0.06,
  halfWidth: 1.12, front: 2.4, rear: 1.94, halfHeight: 0.36,
  wheelRadius: 0.385, wheelX: 0.98, frontZ: 1.485, rearZ: -1.31,
};
