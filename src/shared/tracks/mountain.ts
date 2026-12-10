import type { TrackDef } from '../track';

/** Valley straight, switchback climb, ridge, and a fast descent. */
export const mountain: TrackDef = {
  id: 'mountain', name: 'Falken Pass', subtitle: 'Alpine switchbacks, clear morning', theme: 'mountain',
  laps: 2, halfWidth: 6.8, shoulder: 2, shoulderSurface: 'gravel', wetness: 0,
  points: [
    [610, 12, -330], [625, 13, -160], [612, 18, 20], [560, 26, 220], [430, 37, 380], [240, 49, 440], [60, 60, 400], [-45, 69, 290],
    [10, 77, 165], [160, 85, 125], [295, 94, 70], [330, 101, -50], [235, 108, -135], [80, 112, -135], [-90, 112, -85], [-230, 107, 20],
    [-340, 100, 165], [-480, 92, 230], [-605, 81, 140], [-625, 70, -40], [-540, 60, -190], [-400, 52, -265], [-330, 44, -375], [-410, 36, -500],
    [-375, 28, -640], [-200, 22, -690], [0, 18, -610], [130, 15, -490], [300, 13, -480], [460, 12, -590], [585, 12, -500],
  ],
  sections: [{ from: 0.2, to: 0.245, kind: 'bridge' }, { from: 0.515, to: 0.565, kind: 'tunnel' }],
  // Hidden: a farm track runs straight past the outside of the northern kink.
  shortcuts: [{ from: 0.71, to: 0.78, via: [[0.745, -90]], halfWidth: 4.2, surface: 'dirt' }],
};
