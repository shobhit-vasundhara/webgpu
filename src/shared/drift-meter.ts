import type { SimCar } from './sim';

/** Slip angle (radians) past which a held drift scores. */
const MIN_ANGLE = 0.12;
/** A slide must bank more than this to count; anything less is a wobble, not a drift. */
const MIN_POINTS = 20;

/**
 * Drift scoring, shared so the race server judges an online drift battle by the same rule the HUD shows the player.
 * Reads the simulation only.
 */
export class DriftMeter {
  /** Points of finished slides. */
  banked = 0;
  /** Points of the slide in progress. */
  slide = 0;
  private held = 0;
  get total() { return this.banked + this.slide; }

  /** Call once per step while the car races. Returns the points of a slide that just ended, or 0. */
  update(car: SimCar, dt: number): number {
    const { state: st, tel } = car;
    if (st.drift && Math.abs(tel.slipAngle) > MIN_ANGLE) {
      this.held += dt;
      // A committed, sustained slide is worth far more per second than a lot of short taps: real drift
      // scoring (and real drift skill) rewards holding the angle, not just touching it.
      const combo = 1 + Math.min(3, this.held * 0.15);
      this.slide += Math.abs(tel.slipAngle) * Math.abs(tel.speed) * dt * 4.2 * combo;
      return 0;
    }
    return !st.drift && this.slide ? this.bank() : 0;
  }

  /** Ends the slide in progress, at the end of a drift or at the finish line. */
  bank(): number {
    const p = Math.round(this.slide); this.slide = 0; this.held = 0;
    if (p <= MIN_POINTS) return 0;
    this.banked += p; return p;
  }
}
