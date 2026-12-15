import type { TrackDef } from '../track';
import { MONZA_LINE } from './monza-line';

const points: [number, number, number][] = [];
for (let i = 0; i < MONZA_LINE.length; i += 2) points.push([MONZA_LINE[i], 0, MONZA_LINE[i + 1]]);

// The Monza grand prix circuit, traced from its real centre line: 5.79 km, flat and unbanked, run clockwise.
// Start straight, the Rettifilo chicane, Curva Biassono, the Roggia chicane, the two Lesmos, the run under the old
// banking to Ascari, the back straight and the Parabolica. 14 m of track, kerbs at every corner, mown grass and gravel
// traps, paved run-off at the chicanes, Armco with catch fencing, no pickups: a race on it is decided by braking points and slipstream.
export const monza: TrackDef = {
  id: 'monza', name: 'Monza Parco GP', subtitle: 'The real 5.79 km Italian grand prix layout',
  theme: 'circuit', laps: 3, halfWidth: 7, shoulder: 6, shoulderSurface: 'concrete', wetness: 0, ramps: 0, items: false,
  points, sections: [],
  pit: { from: 0.907, to: 0.036, side: -1 },
  look: {
    sky: { id: 'kloofendal_48d_partly_cloudy_puresky', azimuth: 0.95, gain: 1.0, ground: 0x74746c, haze: 0xcfdeec, hazeAmount: 0.35 },
    sun: 0xfff3e2, sunPower: 4.2, sunHeight: 0.5, env: 1.0, exposure: 0.95, fog: 0xbfd0e0, fogNear: 0, fogDensity: 0.00024, night: false,
    treeGap: 17,
  },
};
