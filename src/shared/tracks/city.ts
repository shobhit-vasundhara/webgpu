import type { TrackDef } from '../track';
import { cornerLoop } from './gen';

/** Street corners as x, z, radius. Straights and arcs are generated between them. */
const CORNERS: [number, number, number][] = [
  [-400, 300, 48], [-150, 300, 42], [-150, 110, 40], [120, 110, 46], [120, 380, 44], [420, 380, 58],
  [420, -60, 42], [220, -60, 40], [220, -330, 46], [-60, -330, 34], [-60, -450, 34], [-400, -450, 52],
];
export const city: TrackDef = {
  id: 'city', name: 'Neon District', subtitle: 'Wet downtown streets at midnight', theme: 'city',
  laps: 2, halfWidth: 8, shoulder: 1.6, shoulderSurface: 'concrete', wetness: 0.85, points: cornerLoop(CORNERS, [-400, -160]),
  sections: [{ from: 0.63, to: 0.675, kind: 'tunnel' }],
};
