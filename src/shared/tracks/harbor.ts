import type { TrackDef } from '../track';
import { circuit } from './gen';

// A dockside street circuit. The loop turns left overall and every big corner bulges outward, so no
// two stretches fold back close to each other: the coast terrain lifts hills on the inside and drops
// the sea on the outside for hundreds of metres, and a tight notch would let them collide. Interest
// comes from rhythm instead: quick chicanes on the quays, a hairpin round the pier head, and fast
// sweepers along the sea wall.
// Coast terrain keeps the sea just under the road, so it stays at Costa Aurelia's lowest height or above.
export const harbor: TrackDef = {
  id: 'harbor', name: 'Harbor Quarter', subtitle: 'Dockside sprint at low tide', theme: 'coast',
  laps: 2, halfWidth: 7.5, shoulder: 2.4, shoulderSurface: 'gravel', wetness: 0.3, ramps: 3,
  points: circuit([
    { s: 380 },
    { r: 120, a: 50, y: 2 }, // sea-wall sweeper
    { s: 200 },
    { r: 22, a: -60 }, { r: 22, a: 60 }, // quay chicane
    { s: 260, y: 2 },
    { r: 45, a: 70 }, { s: 30 }, { r: 40, a: 60 }, // double-apex left round the pier head
    { s: 320 },
    { r: 90, a: 40, y: -2 },
    { s: 250 },
    { r: 22, a: -55 }, { r: 22, a: 55 }, // warehouse chicane
    { s: 260 },
    { r: 60, a: 45 }, { r: 140, a: -25 }, { r: 50, a: 60, y: -2 }, // esses along the breakwater
    { s: 300 },
    { r: 38, a: 60 },
    { s: 200 },
], [0, 10, 0], 0),
  sections: [{ from: 0.53, to: 0.57, kind: 'bridge' }],
  // Hidden: a service road through the container yard skips the pier head.
  shortcuts: [{ from: 0.35, to: 0.46, via: [[0.405, 40]], halfWidth: 4.5, surface: 'paved' }],
};
