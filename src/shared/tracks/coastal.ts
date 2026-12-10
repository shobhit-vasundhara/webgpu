import type { TrackDef } from '../track';

/** The loop turns left overall: hills on the left of the driver, sea on the right. */
export const coastal: TrackDef = {
  id: 'coastal',
  name: 'Costa Aurelia',
  subtitle: 'Coastal highway at sunset',
  theme: 'coast',
  laps: 2,
  halfWidth: 7.5,
  shoulder: 3,
  shoulderSurface: 'gravel',
  wetness: 0,
  points: [
    [-620, 9, -260], [-640, 9, -40], [-628, 11, 180], [-540, 17, 350], [-380, 24, 420],
    [-250, 27, 520], [-90, 26, 640], [110, 22, 660], [270, 20, 560], [330, 21, 410],
    [440, 23, 300], [620, 22, 250], [720, 18, 110], [690, 15, -60], [560, 16, -150],
    [470, 19, -270], [500, 20, -430], [430, 18, -570], [270, 16, -610], [130, 18, -530],
    [10, 20, -420], [-130, 18, -430], [-230, 14, -550], [-390, 11, -610], [-540, 9, -490],
  ],
  sections: [
    { from: 0.225, to: 0.3, kind: 'bridge' },
    { from: 0.405, to: 0.47, kind: 'tunnel' },
    { from: 0.745, to: 0.815, kind: 'bridge' },
  ],
  // Hidden: a gravel fire road through the hills cuts inside the last big sweep before the line.
  shortcuts: [{ from: 0.84, to: 0.95, via: [[0.895, 140]], halfWidth: 4.5, surface: 'gravel' }],
};
