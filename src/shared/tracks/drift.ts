import type { TrackDef } from '../track';
import { circuit } from './gen';

// A mountain touge built for the slide. Corners come in linked chains, so one drift flicks straight
// into the next (the transitions are where points are won), broken up by two hairpins that need a
// proper handbrake kick and a long left that rewards holding one angle all the way round.
// Wide road and gravel run-off: an ambitious line runs wide, and a miss costs speed, not the run.
export const drift: TrackDef = {
  id: 'drift', name: 'Hairpin Ridge', subtitle: 'Mountain touge, built for the slide', theme: 'mountain',
  laps: 3, halfWidth: 8.5, shoulder: 3.5, shoulderSurface: 'gravel', wetness: 0, ramps: 2,
  points: circuit([
    { s: 200 },
    { r: 60, a: 75, y: 2 }, { r: 55, a: -70, y: 2 }, // opening flick: left into right
    { s: 90, y: 6 },
    { r: 26, a: 165, y: 4 }, // first hairpin
    { s: 130, y: 10 },
    { r: 45, a: -85, y: 3 }, { r: 45, a: 85, y: 3 }, { r: 45, a: -60, y: 2 }, // the snake
    { s: 110 },
    { r: 70, a: 120, y: -6 }, // long left, one held angle
    { s: 330, y: -14 },
    { r: 24, a: -170, y: -4 }, // second hairpin
    { s: 120, y: -8 },
    { r: 50, a: 90, y: -2 }, { s: 40 }, { r: 38, a: 110, y: -2 }, // tightening left pair
    { s: 260 },
    { r: 80, a: 100 },
    { s: 150 },
  ], [0, 30, 0], 0),
  sections: [],
  // Same mountains, sun a little higher and trees set back, so the road is not striped with shade.
  look: { sunHeight: 0.6, env: 1.05, exposure: 0.8, treeGap: 11 },
  // Hidden: a gravel cut across the inside of the long left, for anyone who would rather save time than slide.
  shortcuts: [{ from: 0.38, to: 0.49, via: [[0.435, 80]], halfWidth: 4.5, surface: 'gravel' }],
};
