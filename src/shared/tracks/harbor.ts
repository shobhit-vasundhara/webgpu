import type { TrackDef } from '../track';
import { cornerLoop } from './gen';

// A loose, open loop: every corner bulges outward, so no two stretches of road ever fold back
// close to each other. The coast terrain banks hills up on one side and drops the sea on the other
// for as far as 400-odd metres from the road - a tight notch would let those two reach across the
// gap and collide, flooding the hillside or beaching the road. Keeping it convex avoids that outright.
const CORNERS: [number, number, number][] = [
  [-700, 300, 90], [-200, 420, 55], [300, 340, 70], [700, 150, 90],
  [700, -200, 70], [250, -380, 55], [-300, -340, 60], [-700, -80, 90],
];
// Coast terrain keeps the sea just under the road; a dead-flat road sits right at the open ocean's
// own water level almost everywhere, not only at the bridge, and the two fight over the same pixels.
// Coastal Aurelia never has this problem because it is never lower than 9: matching that keeps clear.
const ELEVATION = 9;
export const harbor: TrackDef = {
  id: 'harbor', name: 'Harbor Quarter', subtitle: 'Dockside sprint at low tide', theme: 'coast',
  laps: 2, halfWidth: 7.5, shoulder: 2.4, shoulderSurface: 'gravel', wetness: 0.3,
  points: cornerLoop(CORNERS, [-700, 110]).map(([x, , z]) => [x, ELEVATION, z]),
  sections: [{ from: 0.48, to: 0.52, kind: 'bridge' }],
};
