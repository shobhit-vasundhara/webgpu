import { rng } from '../../shared/math';

export const LOOP_RPM = [900, 1800, 3000, 4300, 5700, 7100, 8400];

/** Renders seamless engine loops by summing individual cylinder firings, then running them through exhaust resonances.
 *  Uneven cylinders and jitter keep it from sounding like an oscillator. */
export function renderEngine(ctx: BaseAudioContext, cylinders: number, seed: number): AudioBuffer[] {
  const sr = ctx.sampleRate, r = rng(seed);
  const amp = Array.from({ length: cylinders }, () => 0.82 + r() * 0.36), skew = Array.from({ length: cylinders }, () => (r() - 0.5) * 0.07);
  return LOOP_RPM.map((rpm) => {
    const cycle = (120 / rpm) * sr, cycles = Math.max(4, Math.round((0.55 * sr) / cycle)), n = Math.round(cycle * cycles), x = new Float32Array(n);
    const load = rpm / 8400, decay = sr * (0.0052 - 0.0026 * load), len = Math.min(n, Math.round(decay * 6));
    for (let c = 0; c < cycles; c++) for (let k = 0; k < cylinders; k++) {
      const at = Math.floor((c + (k + skew[k] + (r() - 0.5) * 0.03) / cylinders) * cycle + n) % n, a = amp[k] * (0.92 + r() * 0.16);
      const f1 = 88 + (k % 2) * 9, f2 = 232 + (k % 3) * 14, f3 = 610 + r() * 90;
      for (let i = 0; i < len; i++) {
        const t = i / sr, e = Math.exp(-i / decay), on = Math.min(1, i / 14);
        x[(at + i) % n] += a * on * e * (Math.sin(6.2832 * f1 * t) * 0.9 + Math.sin(6.2832 * f2 * t) * 0.62 + Math.sin(6.2832 * f3 * t) * (0.16 + 0.3 * load) + (r() - 0.5) * (0.3 + 0.35 * load) * Math.exp(-i / (decay * 0.4)));
      }
    }
    // Two passes around the loop let the filter state settle, so the seam is inaudible.
    const out = new Float32Array(n);
    let lp = 0, hp = 0, prev = 0;
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < n; i++) {
      lp += (x[i] - lp) * (0.2 + 0.3 * load); hp = 0.994 * (hp + lp - prev); prev = lp; out[i] = Math.tanh(hp * 0.85);
    }
    let rms = 0; for (const v of out) rms += v * v; rms = Math.sqrt(rms / n);
    const b = ctx.createBuffer(1, n, sr), d = b.getChannelData(0); for (let i = 0; i < n; i++) d[i] = (out[i] / rms) * 0.2;
    return b;
  });
}
