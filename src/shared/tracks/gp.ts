import type { TrackDef } from '../track';

// Corner by corner, clockwise from the line: the start straight into a tight first hairpin, a short squirt and a left kink,
// a run of esses, a long right sweeper onto the back straight, a quick left-right chicane, a fast right-hander down the
// east side, a hairpin back west, a flowing southern section with a small chicane, and a last hairpin onto the straight.
// Every corner opened out to a 50 m radius or more (a car at full lock and racing speed still makes it), each point
// moved at most 8 m from the first plan. The first plan had 26 m chicanes that nobody could take without a wall.
const LINE: [number, number][] = [
  [0, 0], [24, 0], [48, 0], [72, 0], [96, 0], [120, 1], [144, 2], [168, 0], [190, -8], [207, -23], [218, -42], [220, -63],
  [213, -84], [198, -100], [177, -110], [153, -113], [129, -115], [106, -119], [82, -123], [59, -130], [37, -140],
  [17, -153], [1, -171], [-12, -191], [-18, -214], [-15, -237], [-11, -259], [-15, -279], [-26, -298], [-36, -317],
  [-39, -338], [-37, -360], [-39, -381], [-48, -400], [-63, -418], [-70, -439], [-70, -463], [-62, -485], [-48, -505],
  [-30, -520], [-8, -530], [15, -535], [39, -536], [63, -535], [87, -534], [111, -532], [135, -529], [158, -525],
  [182, -522], [206, -519], [230, -517], [254, -514], [278, -512], [301, -509], [325, -506], [349, -502], [372, -496],
  [393, -486], [412, -474], [434, -469], [456, -462], [476, -449], [494, -433], [510, -416], [522, -395], [529, -372],
  [531, -348], [529, -324], [521, -302], [510, -280], [499, -259], [488, -237], [477, -216], [468, -194], [459, -172],
  [452, -149], [450, -125], [454, -101], [461, -78], [468, -56], [477, -33], [487, -11], [496, 11], [500, 34], [498, 58],
  [493, 82], [484, 104], [470, 123], [453, 140], [433, 153], [411, 164], [388, 170], [365, 174], [341, 175], [317, 174],
  [293, 169], [270, 162], [248, 153], [226, 143], [207, 129], [186, 116], [164, 109], [140, 110], [116, 115], [94, 123],
  [74, 136], [55, 151], [34, 163], [12, 170], [-12, 174], [-36, 176], [-60, 175], [-83, 170], [-106, 161], [-128, 153],
  [-152, 151], [-174, 158], [-195, 170], [-218, 177], [-242, 180], [-266, 182], [-290, 180], [-313, 175], [-336, 168],
  [-358, 158], [-378, 144], [-395, 128], [-411, 110], [-420, 88], [-421, 64], [-416, 41], [-402, 21], [-382, 8],
  [-360, 0], [-336, -2], [-312, 0], [-288, 0], [-264, 0], [-240, 0], [-216, 0], [-192, 0], [-168, 0], [-144, 0],
  [-120, 0], [-96, 0], [-72, 0], [-48, 0], [-24, 0],
];

/** A compact grand prix circuit: 3.5 km, no straight longer than about 330 m, boost pads on every straight. */
export const gp: TrackDef = {
  id: 'gp', name: 'Parco GP', subtitle: 'Twisty 3.5 km grand prix circuit with boost pads',
  theme: 'circuit', laps: 3, halfWidth: 8, shoulder: 7, shoulderSurface: 'concrete', wetness: 0, ramps: 0, padEvery: 1,
  points: LINE.map(([x, z]) => [x, 0, z]), sections: [],
  pit: { from: 0.93, to: 0.036, side: -1 },
  look: {
    sky: { id: 'kloofendal_48d_partly_cloudy_puresky', azimuth: 0.95, gain: 1.0, ground: 0x74746c, haze: 0xcfdeec, hazeAmount: 0.35 },
    sun: 0xfff3e2, sunPower: 4.2, sunHeight: 0.5, env: 1.0, exposure: 0.95, fog: 0xbfd0e0, fogNear: 0, fogDensity: 0.00024, night: false,
    treeGap: 17,
  },
};
