import type { TrackDef } from '../track';
import { circuit } from './gen';

// A grand-prix style circuit: every kind of corner once, so each one asks something different.
// Long main straight into a heavy-braking hairpin, a climbing run of esses, a flat-out crest
// sweeper, the back straight into a slow chicane, a double-apex right, and a fast kink that sets
// up the final corner onto the straight. Wide gravel run-off: a mistake costs time, not the race.
export const valley: TrackDef = {
  id: 'valley', name: 'Rossa Valley GP', subtitle: 'Grand prix circuit in the hills', theme: 'mountain',
  laps: 3, halfWidth: 7.5, shoulder: 5, shoulderSurface: 'gravel', wetness: 0, ramps: 0,
  points: circuit([
    { s: 400 },
    { r: 22, a: -100 }, // T1: heavy braking at the end of the straight
    { s: 170 }, { r: 220, a: 14 }, { r: 220, a: -14 }, { s: 150, y: 4 }, // flat-out kink: brave, not braking
    { r: 60, a: 55, y: 5 }, { r: 52, a: -75, y: 6 }, { r: 62, a: 50, y: 6 }, // climbing esses
    { s: 140, y: 10 },
    { r: 28, a: -145, y: 2 }, // hilltop hairpin
    { s: 420, y: -14 },
    { r: 120, a: 70, y: -2 }, { r: 80, a: -85 }, // fast left-right over the crest
    { s: 150, y: -4 },
    { r: 42, a: 90 }, { s: 170, y: -4 }, { r: 30, a: -90 }, // a left-right jog out toward the valley
    { s: 260 },
    { r: 18, a: -65 }, { r: 18, a: 65 }, // chicane at the end of the back straight
    { s: 120 },
    { r: 46, a: -70 }, { s: 22 }, { r: 42, a: -50 }, // double-apex right
    { s: 160, y: -4 },
    { r: 95, a: 40 }, // flat-out kink
    { r: 34, a: -50 }, // final corner onto the straight
    { s: 220 },
], [0, 24, 0], 0),
  sections: [],
  look: {
    // High midday sun and a bright sky fill: shadows stay short and shaded corners stay readable.
    sky: { id: 'table_mountain_2_puresky', azimuth: 2.2, gain: 1.05, ground: 0x4a4438, haze: 0xcfdbe6, hazeAmount: 0.3 },
    sun: 0xfff3e0, sunPower: 3.5, sunHeight: 0.8, env: 1.35, exposure: 0.92, fog: 0xb8c8d6, fogNear: 0, fogDensity: 0.0003, night: false,
    // A circuit has open run-off, not forest to the kerb.
    treeGap: 24,
  },
};
