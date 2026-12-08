export const F_HANDBRAKE = 1, F_NITRO = 2, F_RECOVER = 4;

/** One tick of driver input. Quantised, so client and server simulate the same numbers. */
export interface DriverInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (right) .. 1 (left)
  flags: number;
}
export const NEUTRAL: DriverInput = Object.freeze({ throttle: 0, brake: 0, steer: 0, flags: 0 });
export const INPUT_BYTES = 4;

export function quantize(i: DriverInput): DriverInput {
  return {
    throttle: Math.round(i.throttle * 255) / 255,
    brake: Math.round(i.brake * 255) / 255,
    steer: Math.round(i.steer * 127) / 127,
    flags: i.flags & 7,
  };
}
export function writeInput(v: DataView, o: number, i: DriverInput) {
  v.setUint8(o, Math.round(i.throttle * 255));
  v.setUint8(o + 1, Math.round(i.brake * 255));
  v.setInt8(o + 2, Math.round(i.steer * 127));
  v.setUint8(o + 3, i.flags);
}
export function readInput(v: DataView, o: number): DriverInput {
  return {
    throttle: v.getUint8(o) / 255,
    brake: v.getUint8(o + 1) / 255,
    steer: Math.max(-127, v.getInt8(o + 2)) / 127,
    flags: v.getUint8(o + 3) & 7,
  };
}
