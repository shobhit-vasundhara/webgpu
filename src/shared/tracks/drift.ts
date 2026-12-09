import type { TrackDef } from '../track';
import { cornerLoop } from './gen';

// Alternates big sweepers (committing to a long, held slide) with tight hairpins (a sharp kick-turn),
// at radii already proven on Uptown Grid (22-50) and Harbor Quarter (55-90) - no new, untested geometry.
const CORNERS: [number, number, number][] = [
  [-500, 300, 85], [-150, 420, 70], [250, 380, 28], [480, 180, 90],
  [480, -200, 40], [150, -380, 24], [-250, -340, 75], [-480, -80, 55],
];
const ELEVATION = 20;
export const drift: TrackDef = {
  id: 'drift', name: 'Hairpin Ridge', subtitle: 'Mountain touge, built for the slide', theme: 'mountain',
  // Extra-wide track and shoulder, gravel not concrete: a drift line runs wide through the exit and a
  // missed one should cost speed, not the run, the way a touge road's runoff does.
  laps: 3, halfWidth: 8.5, shoulder: 3.5, shoulderSurface: 'gravel', wetness: 0,
  points: cornerLoop(CORNERS, [-500, 80]).map(([x, , z]) => [x, ELEVATION, z]),
  sections: [],
};
