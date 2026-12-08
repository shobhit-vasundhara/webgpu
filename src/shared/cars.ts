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
  nitroTop: number; // m/s
  driftAngle: number; // rad, at full lock
  /** Garage bars, 0..1 */
  stats: { speed: number; acceleration: number; handling: number; drift: number; nitro: number };
  kit: 'gt' | 'street' | 'track';
}

const deg = Math.PI / 180;
export const CARS: CarSpec[] = [
  {
    id: 'vantara', name: 'Vantara S', tagline: 'Balanced all-wheel-drive grand tourer', kit: 'street',
    mass: 1400, torque: 800, gears: [3.1, 2.2, 1.66, 1.32, 1.08, 0.9, 0.76], finalDrive: 3.5,
    drag: 0.6, downforce: 1.9, gripFront: 1.72, gripRear: 1.84, driveFront: 0.4,
    nitroThrust: 7, nitroTop: 104, driftAngle: 38 * deg,
    stats: { speed: 0.78, acceleration: 0.82, handling: 0.8, drift: 0.7, nitro: 0.75 },
  },
  {
    id: 'kestrel', name: 'Kestrel GT-R', tagline: 'Track aero. Brakes late, corners flat', kit: 'track',
    mass: 1280, torque: 720, gears: [3.2, 2.3, 1.74, 1.38, 1.14, 0.96, 0.82], finalDrive: 3.5,
    drag: 0.64, downforce: 3.1, gripFront: 1.84, gripRear: 1.96, driveFront: 0.3,
    nitroThrust: 6.4, nitroTop: 100, driftAngle: 34 * deg,
    stats: { speed: 0.7, acceleration: 0.78, handling: 0.97, drift: 0.5, nitro: 0.66 },
  },
  {
    id: 'ronin', name: 'Ronin V10', tagline: 'Rear-drive. Long slides, huge top end', kit: 'gt',
    mass: 1460, torque: 900, gears: [2.9, 2.06, 1.56, 1.24, 1.0, 0.83, 0.69], finalDrive: 3.5,
    drag: 0.57, downforce: 1.6, gripFront: 1.7, gripRear: 1.74, driveFront: 0.12,
    nitroThrust: 8, nitroTop: 109, driftAngle: 44 * deg,
    stats: { speed: 0.96, acceleration: 0.74, handling: 0.62, drift: 0.96, nitro: 0.9 },
  },
];
export const getCar = (id: string) => CARS.find((c) => c.id === id) ?? CARS[0];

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
