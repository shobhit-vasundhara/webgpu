import type { TrackDef } from '../track';

// Corner by corner, clockwise from the line: the start straight into a tight first hairpin, a short squirt and a left kink,
// a run of esses, a long right sweeper onto the back straight, a quick left-right chicane, a fast right-hander down the
// east side, a hairpin back west, a flowing southern section with a small chicane, and a last hairpin onto the straight.
const LINE: [number, number][] = [
  [0, 0], [100, 0], [170, 0], [215, -25], [225, -70], [195, -105], [130, -115], [60, -130], [10, -160], [-20, -215],
  [-5, -275], [-45, -320], [-30, -380], [-70, -425], [-60, -490], [-10, -530], [70, -535], [200, -520], [330, -505],
  [390, -490], [410, -470], [440, -470], [475, -450], [520, -400], [530, -330], [505, -270], [470, -200], [450, -130],
  [470, -50], [500, 30], [480, 110], [420, 160], [330, 175], [240, 150], [170, 110], [100, 120], [30, 165], [-60, 175],
  [-150, 150], [-210, 175], [-290, 180], [-370, 150], [-420, 90], [-410, 30], [-360, 0], [-300, 0], [-200, 0], [-100, 0],
];

/** A compact grand prix circuit: 3.5 km, no straight longer than about 330 m, boost pads on every straight. */
export const gp: TrackDef = {
  id: 'gp', name: 'Parco GP', subtitle: 'Twisty 3.5 km grand prix circuit with boost pads',
  theme: 'circuit', laps: 3, halfWidth: 7, shoulder: 6, shoulderSurface: 'concrete', wetness: 0, ramps: 0, padEvery: 1,
  points: LINE.map(([x, z]) => [x, 0, z]), sections: [],
  pit: { from: 0.93, to: 0.036, side: -1 },
  look: {
    sky: { id: 'kloofendal_48d_partly_cloudy_puresky', azimuth: 0.95, gain: 1.0, ground: 0x74746c, haze: 0xcfdeec, hazeAmount: 0.35 },
    sun: 0xfff3e2, sunPower: 4.2, sunHeight: 0.5, env: 1.0, exposure: 0.95, fog: 0xbfd0e0, fogNear: 0, fogDensity: 0.00024, night: false,
    treeGap: 17,
  },
};
