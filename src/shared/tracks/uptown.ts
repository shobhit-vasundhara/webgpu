import type { TrackDef } from '../track';
import { cornerLoop } from './gen';

/** Street corners as x, z, radius. Straights and arcs are generated between them. */
const CORNERS: [number, number, number][] = [
  [-360, 320, 46], [-120, 320, 34], [-120, 150, 30], [140, 150, 44],
  [140, 340, 38], [400, 340, 50], [400, 60, 40], [220, 60, 24],
  [220, -140, 24], [400, -140, 36], [400, -380, 48], [60, -380, 40],
  [60, -180, 28], [-180, -180, 32], [-180, -340, 34], [-400, -340, 46],
  [-400, -60, 38], [-240, -60, 22], [-240, 120, 26], [-360, 120, 32],
];
export const uptown: TrackDef = {
  id: 'uptown', name: 'Uptown Grid', subtitle: 'Midtown blocks after the rain', theme: 'city',
  laps: 2, halfWidth: 8, shoulder: 1.6, shoulderSurface: 'concrete', wetness: 0.7, points: cornerLoop(CORNERS, [-360, 220]),
  sections: [],
  // Hidden: a service alley cuts the corner off the northern block. 85 m out, not 130: with slip-road ends
  // the deeper detour forced a 14 m hairpin on the way back.
  shortcuts: [{ from: 0.68, to: 0.75, via: [[0.715, -85]], halfWidth: 4, surface: 'paved' }],
  // Same buildings and road kit as Neon District, by daylight instead of midnight, so the two city
  // tracks don't read as the same place: an already-shipped sky asset, no new download.
  look: {
    sky: { id: 'table_mountain_2_puresky', azimuth: 1.5, gain: 0.85, ground: 0x3a3630, haze: 0xcdd6e3, hazeAmount: 0.3 },
    sun: 0xfff2d8, sunPower: 3.4, sunHeight: 0.42, env: 1.05, exposure: 0.95,
    fog: 0xaab2bd, fogNear: 0, fogDensity: 0.00075, night: false,
  },
};
