import { clamp, clamp01, lerp, smoothstep } from '../../shared/math';
import type { Track } from '../../shared/track';
import { fbm, noise, ridged } from './noise';

export const CELL = 5;
/** Terrain heights on a grid. The land is shaped around the road: carved under it, rising or falling beside it. */
export class Heightfield {
  readonly n: number; readonly size: number; readonly x0: number; readonly z0: number;
  readonly h: Float32Array; readonly dist: Float32Array;
  private bridge: Float32Array; private tunnel: Float32Array;
  readonly tunnels: boolean;

  constructor(readonly track: Track) {
    const c = track.count, theme = track.def.theme, coast = theme === 'coast';
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (let i = 0; i < c; i++) {
      minX = Math.min(minX, track.px[i]); maxX = Math.max(maxX, track.px[i]);
      minZ = Math.min(minZ, track.pz[i]); maxZ = Math.max(maxZ, track.pz[i]);
    }
    this.size = Math.ceil((Math.max(maxX - minX, maxZ - minZ) + 700) / CELL) * CELL;
    this.n = this.size / CELL + 1;
    this.x0 = (minX + maxX) / 2 - this.size / 2; this.z0 = (minZ + maxZ) / 2 - this.size / 2;
    this.h = new Float32Array(this.n * this.n); this.dist = new Float32Array(this.n * this.n);
    this.bridge = this.mask('bridge', 14); this.tunnel = this.mask('tunnel', 14);

    this.tunnels = track.def.sections.some((s) => s.kind === 'tunnel') && theme !== 'city';

    const near = new Int32Array(this.n * this.n);
    this.nearest(near);
    for (let zi = 0; zi < this.n; zi++) for (let xi = 0; xi < this.n; xi++) {
      const k = zi * this.n + xi, x = this.x0 + xi * CELL, z = this.z0 + zi * CELL, i = near[k];
      const dx = x - track.px[i], dz = z - track.pz[i];
      const lat = dx * track.lx[i] + dz * track.lz[i], d = Math.hypot(dx, dz), side = Math.sign(lat);
      this.dist[k] = d * side;
      const wall = track.wall[i], roadY = track.py[i] + clamp(lat, -wall - 2, wall + 2) * track.bank[i];
      const out = Math.max(0, d - wall - 2);
      let y = coast ? this.coast(x, z, i, out, side, roadY) : theme === 'city' ? -0.25 : theme === 'circuit' ? this.park(x, z, out, roadY) : this.mountain(x, z, out, roadY, this.level(x, z));
      const B = this.bridge[i], T = this.tunnel[i];
      if (B > 0) {
        const floor = coast ? -9 : track.py[i] - 34 + noise(x / 30, z / 30) * 8;
        const reach = side > 0 ? 1 - smoothstep(70, 190, d) : 1;
        y = lerp(y, floor, smoothstep(0, 1, B) * reach);
      }
      if (theme === 'city') { this.h[k] = out > 0 ? -0.25 : -0.7; continue; }
      if (track.kindAt(i / c) === 'tunnel') {
        // Starts just under the top of the portal and grows inward, so the mouth reads as a hillside, not a sheer wall.
        const hump = track.py[i] + 11 + T * (2 + noise(x / 18, z / 18) * 9 + Math.min(d, 60) * 0.25);
        y = Math.max(y, lerp(hump, y, smoothstep(lerp(17, 25, T), lerp(34, side > 0 ? 160 : 75, T), d)));
      } else {
        const carve = 1 - smoothstep(0, 9, out);
        if (B < 0.5) y = lerp(y, roadY - 0.45 - (out > 0 ? 0 : 0.25), out <= 0 ? 1 : carve);
      }
      this.h[k] = y;
    }
    if (track.paths.length) this.carvePaths(near);
  }

  /** Shortcuts get the same treatment as the road, and count as road for anything placed by distance. */
  private carvePaths(near: Int32Array) {
    const { track, n } = this, city = track.def.theme === 'city';
    for (const p of track.paths) {
      let a = 1e9, b = -1e9, c = 1e9, d = -1e9;
      for (let i = 0; i < p.count; i++) { a = Math.min(a, p.px[i]); b = Math.max(b, p.px[i]); c = Math.min(c, p.pz[i]); d = Math.max(d, p.pz[i]); }
      const reach = 60, x0 = Math.max(0, Math.floor((a - reach - this.x0) / CELL)), x1 = Math.min(n - 1, Math.ceil((b + reach - this.x0) / CELL));
      const z0 = Math.max(0, Math.floor((c - reach - this.z0) / CELL)), z1 = Math.min(n - 1, Math.ceil((d + reach - this.z0) / CELL));
      for (let zi = z0; zi <= z1; zi++) for (let xi = x0; xi <= x1; xi++) {
        const k = zi * n + xi, x = this.x0 + xi * CELL, z = this.z0 + zi * CELL;
        let j = 0, best = Infinity;
        for (let i = 0; i < p.count; i++) { const q = (p.px[i] - x) ** 2 + (p.pz[i] - z) ** 2; if (q < best) { best = q; j = i; } }
        const dist = Math.sqrt(best);
        if (dist < Math.abs(this.dist[k])) this.dist[k] = dist * (Math.sign(this.dist[k]) || 1);
        if (city) { if (dist < p.wall[j] + 2) this.h[k] = -0.7; continue; }
        // Leave the main road's own cut alone where the two meet.
        const m = near[k], mainOut = Math.hypot(x - track.px[m], z - track.pz[m]) - track.wall[m] - 2;
        if (mainOut <= 0) continue;
        // Wide, gentle banks: a narrow cut would leave the shortcut in a dark canyon.
        const out = Math.max(0, dist - p.wall[j] - 2), w = out <= 0 ? 1 : 1 - smoothstep(0, 32, out);
        if (w > 0) this.h[k] = lerp(this.h[k], p.py[j] - 0.45 - (out > 0 ? 0 : 0.25), w * Math.min(1, mainOut / 4));
      }
    }
  }

  private mask(kind: string, feather: number) {
    const { track } = this, c = track.count, m = new Float32Array(c);
    for (let i = 0; i < c; i++) m[i] = track.kindAt(i / c) === kind ? 1 : 0;
    if (!feather) return m;
    // Feathers inward only, so solid ground still carries both abutments.
    const o = m.slice();
    for (let i = 0; i < c; i++) if (m[i]) {
      let e = feather;
      for (let k = 1; k <= feather; k++) if (!m[(i + k) % c] || !m[(i - k + c) % c]) { e = k - 1; break; }
      o[i] = e / feather;
    }
    return o;
  }

  private nearest(out: Int32Array) {
    const { track, n } = this, coarse = 6, bins: number[] = [];
    for (let i = 0; i < track.count; i += coarse) bins.push(i);
    for (let zi = 0; zi < n; zi++) for (let xi = 0; xi < n; xi++) {
      const x = this.x0 + xi * CELL, z = this.z0 + zi * CELL;
      let b = 0, bd = Infinity;
      for (const i of bins) { const d = (track.px[i] - x) ** 2 + (track.pz[i] - z) ** 2; if (d < bd) { bd = d; b = i; } }
      let f = b;
      for (let k = -coarse; k <= coarse; k++) {
        const i = (b + k + track.count) % track.count, d = (track.px[i] - x) ** 2 + (track.pz[i] - z) ** 2;
        if (d < bd) { bd = d; f = i; }
      }
      out[zi * n + xi] = f;
    }
  }

  private coast(x: number, z: number, i: number, out: number, side: number, roadY: number) {
    // Dredged water beyond the harbour's quays; the quay itself is built in village.ts and hides the edge.
    if (side <= 0 && this.track.def.id === 'harbor') return out < 14 ? roadY - 2 : -14;
    if (side <= 0) {
      const width = 26 + 110 * Math.pow(fbm(i / 45, 3.3, 2), 2.2);
      const t = out / width, rock = (ridged(x / 38, z / 38, 4) - 0.35) * 11 * smoothstep(0.02, 0.35, t) * (1 - smoothstep(0.9, 1.6, t));
      const y = lerp(roadY - 0.6, -2.5, Math.pow(smoothstep(0, 1.15, t), 0.8)) + rock;
      return lerp(y, -14, smoothstep(1.1, 3.2, t));
    }
    const cut = fbm(i / 30, 8.1, 2);
    const bank = smoothstep(0, 10 + 22 * (1 - cut), out) * (3 + 19 * smoothstep(0.38, 0.75, cut));
    const rise = smoothstep(10, 420, out);
    return roadY + bank + (fbm(x / 60, z / 60) - 0.4) * 10 * clamp01(out / 25)
      + rise * (45 + 190 * ridged(x / 520 + 3.1, z / 520 + 7.4)) + ridged(x / 130, z / 130, 4) * 26 * smoothstep(20, 120, out);
  }

  /** Road elevation spread smoothly over the land, so neighbouring switchbacks join without steps. */
  private level(x: number, z: number) {
    const { track } = this; let s = 0, w = 0;
    for (let i = 0; i < track.count; i += 9) { const d = (track.px[i] - x) ** 2 + (track.pz[i] - z) ** 2 + 60, k = 1 / (d * d); s += track.py[i] * k; w += k; }
    return s / w;
  }

  /** Royal parkland: flat lawns and woods, a metre or two of swell, the ground a little below the run-off. */
  private park(x: number, z: number, out: number, roadY: number) {
    const swell = (fbm(x / 260 + 3, z / 260 + 7, 3) - 0.5) * 7 + (fbm(x / 40, z / 40, 2) - 0.5) * 0.8;
    return roadY - 0.3 + swell * smoothstep(4, 90, out) + smoothstep(250, 600, out) * 6 * fbm(x / 500, z / 500, 2);
  }

  private mountain(x: number, z: number, out: number, roadY: number, level: number) {
    const near = smoothstep(0, 40, out), far = smoothstep(60, 520, out);
    // Cuttings and drops alternate along the road.
    const bias = (fbm(x / 120 + 5, z / 120 + 9, 2) - 0.47) * 120;
    const local = lerp(roadY, level, near) + bias * smoothstep(0, 60, out) * (0.7 + 0.6 * fbm(x / 30, z / 30, 3)) + (ridged(x / 46, z / 46, 4) - 0.3) * 12 * clamp01(out / 14);
    return local + far * (30 + 420 * Math.pow(ridged(x / 640 + 1.7, z / 640 + 4.2), 1.2));
  }

  private boreCache?: number[];
  private get bore() {
    if (this.boreCache) return this.boreCache;
    const { track } = this, n = track.count, tunnel = (i: number) => track.kindAt(((i + n) % n) / n) === 'tunnel', out: number[] = [];
    for (let i = 0; i < n; i++) if (tunnel(i) || tunnel(i + 4) || tunnel(i - 4)) out.push(i);
    return (this.boreCache = out);
  }
  /** Inside a tunnel's bore, portals included: terrain here would hang across the road. */
  inBore(x: number, y: number, z: number) {
    const { track } = this;
    // Only tunnel samples are searched: this is asked tens of thousands of times while the terrain is built.
    let i = -1, best = Infinity;
    for (const k of this.bore) { const d = (x - track.px[k]) ** 2 + (z - track.pz[k]) ** 2; if (d < best) { best = d; i = k; } }
    if (i < 0 || Math.abs((x - track.px[i]) * track.tx[i] + (z - track.pz[i]) * track.tz[i]) > track.step) return false;
    const lat = Math.abs((x - track.px[i]) * track.lx[i] + (z - track.pz[i]) * track.lz[i]), up = y - track.py[i];
    return lat < track.wall[i] + 1.2 && up > -0.35 && up < 10;
  }

  at(x: number, z: number) {
    const fx = clamp((x - this.x0) / CELL, 0, this.n - 1.001), fz = clamp((z - this.z0) / CELL, 0, this.n - 1.001);
    const xi = Math.floor(fx), zi = Math.floor(fz), u = fx - xi, v = fz - zi, k = zi * this.n + xi;
    return lerp(lerp(this.h[k], this.h[k + 1], u), lerp(this.h[k + this.n], this.h[k + this.n + 1], u), v);
  }
  slope(x: number, z: number) {
    const gx = (this.at(x + 3, z) - this.at(x - 3, z)) / 6, gz = (this.at(x, z + 3) - this.at(x, z - 3)) / 6;
    return 1 / Math.hypot(gx, 1, gz); // 1 flat .. 0 vertical
  }
  roadDistance(x: number, z: number) {
    const xi = Math.round(clamp((x - this.x0) / CELL, 0, this.n - 1)), zi = Math.round(clamp((z - this.z0) / CELL, 0, this.n - 1));
    return this.dist[zi * this.n + xi];
  }
}
