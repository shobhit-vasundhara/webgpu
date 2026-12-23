// Prepares the licensed real-world cars: one material scheme, separate straight wheels, three levels of detail.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { simplifyPrimitive, weldPrimitive, weld, simplify, join, prune, dedup, meshopt, textureCompress, unpartition, metalRough } from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import draco3d from 'draco3dgltf';
import sharp from 'sharp';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { slim } from './car-slim.mjs';

await Promise.all([MeshoptSimplifier.ready, MeshoptEncoder.ready, MeshoptDecoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder, 'draco3d.decoder': await draco3d.createDecoderModule() });
const MID = (1.485 - 1.31) / 2; // midpoint between the simulated axles

/** `part` returns [group, game material] for a source primitive, or null to leave it out. Groups: body, spin, caliper. */
const CARS = {
  m4: { smooth: true, scale: 1, x: 0, y: 0, part: (node, mat) => {
    if (/P_eng/.test(node)) return null;
    if (/^P_brake/.test(node)) return ['caliper', 'Brake'];
    if (/^P_tyre/.test(node)) return ['spin', 'Tire'];
    if (/^P_disc/.test(node)) return ['spin', 'Disc'];
    if (/^P_wheel/.test(node)) return ['spin', 'Wheel Rim'];
    if (mat === 'Meshespiggrill1Mtl' && !/^P_headlights/.test(node)) return ['body', 'Grille'];
    if (mat === 'Mesheswhite41Mtl' && !/^P_taillights/.test(node)) return ['body', 'Grille'];
    return ['body', { Mesheszx1Mtl: 'Paint 1', Mesheslivery1Mtl: 'Paint 1', Meshesblack161Mtl: 'Paint 2 Black', Meshespillars1Mtl: 'Trim', Mesheswindows1Mtl: 'Glass', Meshesheadlight51Mtl: 'Lens', Meshesredlight1Mtl: 'Brakelight', Meshesled111Mtl: 'Headlight' }[mat]];
  } },
  r35: { smooth: true, scale: 1, x: 0, y: 0, part: (node, mat) => {
    if (mat === 'Plate') return null;
    if (/^DoorStep\.001/.test(node)) return ['body', 'Trim'];
    if (/^Rear Bumper Light|^TailightsGlass_Glass_0/.test(node)) return ['body', 'Brakelight Side'];
    if (/^Brakes_/.test(node)) return /^Material/.test(mat) ? ['caliper', mat === 'Material' ? 'Brake' : 'Brake Dark'] : ['spin', { 'Plastic.001': 'Tire', 'Metal.001': 'Wheel Rim', Metal: 'Disc' }[mat]];
    return ['body', { CarPaint: 'Paint 1', Reflective_Plastic: 'Paint 2 Gloss', Window_Glass: 'Glass Dark', Glass: 'Lens', 'Glass.001': 'Lens', Headlight_Emitter: 'Headlight', Taillight_Emitter: 'Brakelight', Plastic: 'Trim', 'Plastic.001': 'Trim', Window_Shading: 'Trim' }[mat]];
  } },
  p911: { scale: 1, x: 0.015, y: 0.63, part: (node, mat) => {
    if (/^(coat|license)$/.test(mat)) return null;
    if (/^Cylinder/.test(node)) return mat === 'Material.001' ? ['caliper', 'Brake'] : ['spin', { rubber: 'Tire', silver: 'Wheel Silver', plastic: 'Wheel Dark' }[mat]];
    if (mat === 'tex_shiny') return ['body', node.startsWith('Plane.001') ? 'Tail' : 'Decal'];
    return ['body', { paint: 'Paint 1', full_black: 'Trim', plastic: 'Trim Plastic', window: 'Glass Dark', glass: 'Lens', lights: 'Headlight', logo: 'Decal' }[mat]];
  } },
  p930: { scale: 0.92, x: 0, y: 0, skip: (x, y, z) => y > 1.36 || (z > 0.85 && y > 0.98), // aerial
    part: (node, mat) => {
    if (/^(DefaultMaterial|Material\.001|plate|930_stickers)$/.test(mat)) return null;
    if (mat === '930_tire') return ['spin', 'Tire'];
    if (mat === '930_rim') return ['spin', 'Wheel Rim'];
    return ['body', { paint: 'Paint 1', black: 'Trim', glass: 'Glass', '930_lights_refraction': (y) => (y > 0.47 ? 'Headglass' : 'Lens'), '930_lights': (y, z) => (z < 0 ? 'Tail' : y > 0.47 ? 'Headglass' : 'Lamp') }[mat]];
  } },
  // The drift builds. Sources come in assorted units and offsets: scale, x, y and z put them in metres, centred, wheels on the
  // ground (flip turns a model that faces -Z). texture: largest texture side kept, for printed liveries.
  e36: { scale: 0.192, x: 0, y: -0.184, part: (node, mat) => {
    if (/^(Scene|LicencePlate)$/.test(mat)) return null;
    if (mat === 'Tire.001') return ['spin', 'Tire'];
    if (mat === 'MainColor.001') return ['spin', 'Wheel Rim'];
    if (mat === 'SeconadryColor.001') return ['spin', 'Wheel Dark'];
    if (mat === 'Textures.001') return ['spin', 'Disc'];
    return ['body', { CarPaint: 'Paint 1', Cover: 'Trim', Plastic: 'Trim', Mirror: 'Trim', Windows: 'Glass Dark', HeadLights: 'Lens', Light: 'Headlight', RearLights: 'Tail', Exhaust: 'Exhaust' }[mat]];
  } },
  // Custom Uras S14: printed livery on the body texture. Parts not named here keep the source's own look.
  s14: { scale: 1, x: 0, y: -0.01, z: -0.07, part: (node, mat) => {
    if (/^(s14int|s14k_keyhole|s14k_stripped|jvc|seats|obod|center_steer|steer_|s14vray|wire_|plate_s14)|^Material_(19720|29|12321)$|defrost/.test(mat)) return null; // cockpit, plate
    if (mat === 'Material_12341') return ['spin', 'Tire'];
    if (mat === 'Material_7') return ['spin', 'Wheel Rim'];
    if (mat === 'wheel_rotor') return ['spin', 'Disc'];
    if (mat === 'wheel_caliper') return ['caliper', 'Brake'];
    if (/^windows_(glass|blk_glass|glass_inside)$/.test(mat)) return ['body', 'Glass Dark'];
    if (/^headlight(s_glass|_lense)/.test(mat)) return ['body', 'Lens'];
    if (/^(s14_tail_led_glass|s14k_taillights_glass_nm)$/.test(mat)) return ['body', 'Brakelight Side'];
    if (mat === 's14_tail_light_leds_alpha') return ['body', 'Brakelight'];
    return ['body', { car_color_s14: 'Livery', Kakimotich: 'Exhaust' }[mat]];
  } },
  // D1GP Mark II: one texture atlas carries the livery, lights and trim. It is modelled facing -Z, so it is turned round;
  // tyre and rim share a material and are told apart by the atlas colour.
  jzx100: { scale: 0.267, x: 49.347, y: -0.267, z: -5.098, flip: true, tri: true, palette: true, texture: 2048, part: (node, mat, { rgb }) => {
    if (/monster1Mtl$/.test(mat)) return ['spin', (rgb[0] + rgb[1] + rgb[2]) / 3 < 60 ? 'Tire' : 'Wheel Rim'];
    if (/0041Mtl$/.test(mat)) return ['body', 'Glass Dark'];
    if (/00[56]1Mtl$/.test(mat)) return ['body', 'Decal'];
    return ['body', 'Livery'];
  } },
  // Aston Martin AMR23: one baked livery texture over meshes that include the wheels, so wheel triangles are picked by
  // distance from the hubs and tyre from rim by the texture colour.
  amr23: { scale: 1.42, x: 0, y: 0, z: -0.263, tri: true, square: true, palette: true, part: (node, mat, { c, rgb }) => {
    // Hubs fitted to the tread (circle fit, r 0.345-0.36). A loose sphere here once caught bits of the front wing and the
    // wishbones, and put the axle 4 cm off, so the front wheels wobbled as they turned. Inside the rim (|x| < 0.84,
    // r < 0.22) are the upright and arms, which do not rotate.
    const hub = Math.hypot(c[1] - 0.36, c[2] - (c[2] > 0 ? 1.6435 : -1.7)), x = Math.abs(c[0]);
    if (x > 0.53 && hub < 0.368 && (hub > 0.22 || x > 0.84)) return ['spin', (rgb[0] + rgb[1] + rgb[2]) / 3 < 70 && hub > 0.24 ? 'Tire' : 'Wheel Rim'];
    return ['body', 'Livery'];
  } },
  // Lightning McQueen: livery body texture; tyre and rim share a material and are told apart by the texture colour.
  mcqueen: { scale: 1, x: 0, y: 0.01, z: 0, tri: true, palette: true, part: (node, mat, { rgb }) => {
    if (mat === 'Material.016') return ['spin', (rgb[0] + rgb[1] + rgb[2]) / 3 < 60 ? 'Tire' : 'Wheel Rim'];
    if (mat === 'Material.019') return ['body', 'Glass Dark'];
    return ['body', mat === 'Material.024' ? 'Livery' : undefined]; // the eyes keep their own texture
  } },
  // Harlow's Corvette: printed livery on the decal materials; the cockpit stays, as the glass is see-through.
  c8: { scale: 100, x: 0, y: 0.019, z: 0.087, part: (node, mat) => {
    if (mat === 'plate') return null;
    if (/TireBlur/.test(mat)) return ['spin', 'Tire'];
    if (/BrakeDis/.test(mat)) return ['spin', 'Disc'];
    if (mat === 'caliper_color') return ['caliper', 'Brake'];
    if (/^rimFL_|^wheelChevrolet/.test(mat)) return ['spin', mat === 'rimFL_1SG3' ? 'Wheel Dark' : undefined];
    if (mat === 'windows' || mat === 'Int_glass') return ['body', 'Glass Dark'];
    return ['body', { Main_Decal: 'Livery', Second_Decal: 'Livery', Light_glass: 'Lens', red_glas: 'Brakelight Side', orange_glass: 'Lens', NFSphong7SG1: 'Exhaust', NFSphong6SG1: 'Exhaust' }[mat]];
  } },
  // M3 GTR: the printed blue and silver race livery is the body texture.
  m3gtr: { scale: 1, x: 0, y: 0.08, part: (node, mat) => {
    if (/^(interior_2|palanca|volante|tapa_lat)$/.test(mat)) return null;
    if (mat === 'Material.006') return ['spin', 'Tire'];
    if (mat === 'Material.008') return ['spin', 'Wheel Rim'];
    if (mat === 'frenos') return ['spin', 'Disc'];
    if (/^1_car_paint|^Material$/.test(mat)) return ['caliper', 'Brake'];
    if (mat === 'GL_basic_glass') return ['body', /LIGHT/.test(node) ? 'Lens' : 'Glass Dark'];
    return ['body', { 'Material.016': 'Livery', BRAKELIGHT_BRAKELIGHT_LEFT: 'Tail', HEADLIGHTREFLECTOR_HEADLIGHT_LEFT: 'Lamp' }[mat]];
  } },
  svj: { scale: 1, x: 0, y: 0, part: (node, mat) => {
    if (/^int/.test(mat)) return null;
    if (mat === 'WheelTireBump') return ['spin', 'Tire'];
    if (mat === 'WheelMetalBlack' || mat === 'Material.006') return ['spin', 'Wheel Dark'];
    if (mat === 'Material.005' || mat === 'material_0') return ['spin', 'Disc'];
    if (mat === 'Material.004' || mat === 'MetalRedEngine') return ['caliper', 'Brake'];
    return ['body', { CARROSSERIE: 'Paint 1', CARBONE: 'Paint 2 Gloss', GLASS: 'Glass Dark', GlassLights: 'Lens', GlassRedLights: 'Brakelight', LightEmissiveWhite: 'Headlight', HdLightsLens: 'Headlight', MetalExhaustTextured: 'Exhaust' }[mat]];
  } },
  sian: { everted: true, scale: 1, x: 0, y: 0, tri: true, palette: true, part: (node, mat, { c, rgb }) => {
    if (/^(Interior|Misc$|Digital_Dials)/.test(mat) || /Console|Seat|Dashboard|Steering/.test(node)) return null;
    if (/Brake Disc/.test(node)) return ['spin', 'Disc'];
    if (/Wheel/.test(node)) return ['spin', rgb[0] < rgb[2] * 1.5 && Math.hypot(c[1] - (c[2] > 0 ? 0.3 : 0.32), c[2] - (c[2] > 0 ? 1.235 : -1.17)) > 0.2 ? 'Tire' : 'Wheel Rim']; // the rim is the only copper part
    if (/Caliper/.test(node)) return ['caliper', 'Brake'];
    if (mat === 'Glass') return ['body', c[1] > 0.6 && c[2] < 1.4 && c[2] > -1.6 ? 'Glass Dark' : 'Lens'];
    return ['body', { Body_Color: 'Paint 1', Carbon_Fiber: 'Paint 2 Gloss', Dark_Glasses: 'Glass Dark', Red_Glasses: 'Brakelight Side', Left_Taillights: 'Brakelight', Right_Taillights: 'Brakelight', Headlights: 'Headlight', Day_Lights: 'Headlight' }[mat]];
  } },
  agera: { texture: 512, scale: 0.0103, x: 0, y: 0.0024, part: (node, mat) => {
    if (/Tire$/.test(mat)) return ['spin', 'Tire'];
    if (/Rim$/.test(mat)) return ['spin', 'Wheel Rim'];
    if (/Diff$/.test(mat)) return ['spin', 'Disc'];
    if (/Brake(Caliper|Pad)$/.test(mat)) return /Pad/.test(mat) ? ['spin', 'Disc'] : ['caliper', 'Brake'];
    if (mat === 'Mat_HeadlightCover') return ['body', 'Lens'];
    if (mat === 'Mat_RearLight') return ['body', 'Brakelight'];
    if (mat === 'Mat_TaillightDetail') return ['body', 'Tail'];
    return ['body', /Headlight|Vent|Wiper|wiper|Bottom/.test(mat) ? undefined : 'Livery'];
  } },
  gt3rs: { scale: 1, x: 0, y: 0.01, part: (node, mat) => {
    if (/^INT_/.test(mat)) return null;
    if (/^EXT_Tyre/.test(mat)) return ['spin', 'Tire'];
    if (/^EXT_Rim/.test(mat)) return ['spin', 'Wheel Rim'];
    if (/^EXT_Disc/.test(mat)) return ['spin', 'Disc'];
    if (/^Brake_Caliper/.test(mat)) return ['caliper', 'Brake'];
    return ['body', { 'EXT_Carpaint.004': 'Paint 1', 'EXT_Carpaint_Plastic.001': 'Trim', 'EXT_Glass_Windows.001': 'Glass Dark', 'EXT_Glass_Windows_black.001': 'Glass Dark', 'EXT_Glass_light_EXT.001': 'Lens', 'EXT_Glass_Light_INT.001': 'Brakelight', 'EXT_Front_Light.001': 'Headglass', 'EXT_Mechanics_aluminium.001': 'Exhaust' }[mat]];
  } },
  rx7: { scale: 0.389, x: 0, y: -0.689, z: -1.293, tri: true, part: (node, mat, { c }) => {
    if (mat === 'wheel') return ['spin', Math.hypot(c[1] - 0.354, Math.abs(c[2]) - 1.2) > 0.268 ? 'Tire' : 'Wheel Rim'];
    return ['body', { Car_body: 'Paint 1', Black_Parts: 'Trim', Pure_Black: 'Trim', 'Glass/window': 'Glass Dark', Glasswindow: 'Glass Dark', Headlight_textures: (y, z) => (z < 0 ? 'Brakelight Side' : 'Lens') }[mat]];
  } },
  roadster: { scale: 1, x: 0, y: 0.01, part: (node, mat) => {
    if (/^(interior|seats)$/.test(mat)) return null;
    if (/^(Thread|Sidewall)$/.test(mat)) return ['spin', 'Tire'];
    if (mat === 'Brake_Disc') return ['spin', 'Disc'];
    if (mat === 'calipers' || /WheelBrake/.test(node)) return ['caliper', 'Brake'];
    if (/DEF-?Wheel/.test(node)) return ['spin', mat === 'Rims' ? 'Wheel Rim' : 'Wheel Dark'];
    if (/^(Glass_mid|Glass_Tint)/.test(mat)) return ['body', 'Glass Dark'];
    return ['body', { car_main_paint: 'Paint 1', carbon_fibre: 'Paint 2 Gloss', Glass_Clear: 'Lens', Glass_rear_lights_main: 'Brakelight', Glass_rear_lights_DHO: 'Brakelight', headlights_main: 'Headlight', headlights_AHO: 'Headlight' }[mat]];
  } },
  rs5: { scale: 0.00433, x: -0.0117, y: 0.6945, part: (node, mat) => {
    if (/^Wheel/.test(node)) return mat === 'Brake_Calipers' ? ['caliper', 'Brake'] : ['spin', { Tyre: 'Tire', Tyre_Emblem: 'Tire', Brake_Disc: 'Disc', Painted_Metal: 'Wheel Dark', Metal: 'Wheel Rim' }[mat]];
    return ['body', { Car_Body: 'Livery', Paint: 'Paint 1', Glass: 'Lens' }[mat]];
  } },
  // A motorcycle with its rider already seated by tools/build-bike.mjs. bike: one wheel per axle, on the centre line.
  supersport: { bike: true, near: { target: 120000, error: 0.0015 }, scale: 1, x: 0, y: 0, tri: true, square: true, part: (node, mat, { c }) => {
    const [x, y, z] = c, side = Math.abs(x), wheel = z > 0 ? Math.hypot(y - 0.295, z - 0.73) : Math.hypot(y - 0.315, z + 0.745);
    if (mat.startsWith('Rider')) return ['body'];
    if (/^tire/.test(mat)) return ['spin', 'Tire'];
    if (/^brakes/.test(mat)) return ['spin', 'Disc'];
    if (/^paintRed/.test(mat) && wheel < 0.27 && side < 0.11) return ['spin', 'Rim1'];
    if (/^chrome/.test(mat) && wheel < 0.125 && z < 0 && x > 0.09 && x < 0.16) return ['spin', 'Sprocket'];
    if (z < -0.93 && y < 0.87 || z < -0.62 && y > 0.7 && side > 0.12) return null; // number plate and indicators
    if (z > 0.5 && y > 0.9 && side > (/^glass/.test(mat) ? 0.24 : 0.13)) return null; // mirrors
    if (/^(paintRed|carpaint)/.test(mat)) return ['body', 'Paint 1'];
    if (/^glass_red/.test(mat)) return ['body', 'Brakelight'];
    if (/^glass/.test(mat)) return z > 0.6 && y < 0.86 ? ['body', 'Headlight'] : z > 0.45 ? ['body', 'Glass'] : null;
    if (/^(plastic_rough|metal_black|leather)/.test(mat)) return ['body', 'Trim'];
    return ['body'];
  } },
  mcl35: { scale: 1, x: 0, y: 0.56, z: 0.71, square: true, part: (node, mat) => {
    if (mat === 'st_wheel_png') return null;
    if (/^(tread|tyrewall)/.test(mat)) return ['spin', 'Tire'];
    if (mat === 'rim_png') return ['spin', 'Wheel Rim'];
    return ['body', 'Livery'];
  } },
};
/** Turns a point about the vertical axis in place: flip is half a turn, rot counts quarter turns. */
function turn(car, p) {
  const q = (((car.rot ?? 0) + (car.flip ? 2 : 0)) % 4 + 4) % 4, [x, z] = [p[0], p[2]];
  if (q === 1) { p[0] = z; p[2] = -x; } else if (q === 2) { p[0] = -x; p[2] = -z; } else if (q === 3) { p[0] = -z; p[2] = x; }
}
/** Cars added through cars-inbox: tools/import-car.mjs measured them and wrote assets-src/cars/auto/<id>.json. Wheels are
 *  the triangles inside each measured tyre; the largest body material keeps its artwork as the livery. */
function autoCar(a) {
  const glass = new Set(a.glass), drop = new Set(a.drop), exhaust = new Set(a.exhaust);
  // axles: the hubs sit on the measured axles. Taking them from the middle of the cut-out tyre put them off centre
  // whenever a fender or a wishbone came along, and the wheel then wobbled round the wrong point.
  return { scale: a.scale, rot: a.rot, x: a.x, y: a.y, z: a.z, tri: true, palette: true, square: true, axles: a.wheels, part: (node, mat, { c, rgb, v, fit }) => {
    if (drop.has(mat)) return null;
    for (const w of a.wheels) {
      // A piece that crosses the tyre's edge (one mesh for the whole car) is sorted triangle by triangle: middle inside
      // the tyre and no corner far outside it.
      const near = (p) => Math.hypot(p[1] - w.y, p[2] - w.z) < w.r * (w.exact ? 1.02 : 1.2) && p[0] > w.x0 - 0.03 && p[0] < w.x1 + 0.03;
      const d = Math.hypot(c[1] - w.y, c[2] - w.z), mine = fit === undefined || fit === -1 ? d < w.r * 1.03 && c[0] > w.x0 && c[0] < w.x1 && v.every(near) : a.wheels[fit] === w;
      if (mine) return ['spin', d > w.r * 0.86 || (d > w.r * 0.6 && rgb[0] + rgb[1] + rgb[2] < 270) ? 'Tire' : undefined];
    }
    for (const l of a.lamps ?? []) if (l.mat === mat && c[2] > (l.from ?? -9) && c[2] < (l.to ?? 9) && c[1] < (l.below ?? 9)) return ['body', l.as];
    if (glass.has(mat)) return ['body', 'Glass Dark'];
    if (exhaust.has(mat)) return ['body', 'Exhaust'];
    return ['body', mat === a.paint ? (a.paintable ? 'Paint 1' : 'Livery') : undefined];
  } };
}
for (const f of await readdir('assets-src/cars/auto').catch(() => [])) if (f.endsWith('.json')) CARS[f.slice(0, -5)] ??= autoCar(JSON.parse(await readFile(`assets-src/cars/auto/${f}`, 'utf8')));
/** Reads a material's colour texture (core or spec-gloss diffuse) for sampling by texture coordinate. */
const decoded = new Map();
async function pixels(mat) {
  const t = mat.getBaseColorTexture() ?? mat.getExtension('KHR_materials_pbrSpecularGlossiness')?.getDiffuseTexture();
  if (!t) return null;
  if (!decoded.has(t)) {
    const { data, info } = await sharp(Buffer.from(t.getImage())).raw().toBuffer({ resolveWithObject: true });
    decoded.set(t, (u, v) => { const x = Math.min(info.width - 1, Math.floor((u - Math.floor(u)) * info.width)), y = Math.min(info.height - 1, Math.floor((v - Math.floor(v)) * info.height)), i = (y * info.width + x) * info.channels; return [data[i], data[i + 1], data[i + 2]]; });
  }
  return decoded.get(t);
}
/** Normals averaged across faces that meet at less than about 45 degrees. */
function crease(doc, prim) {
  const P = prim.getAttribute('POSITION').getArray(), I = prim.getIndices().getArray(), face = [], at = new Map();
  for (let t = 0; t < I.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => P.slice(I[t + k] * 3, I[t + k] * 3 + 3)), e = [0, 1, 2].map((k) => b[k] - a[k]), f = [0, 1, 2].map((k) => c[k] - a[k]);
    const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]]; face.push({ n, l: Math.hypot(...n) || 1e-12 });
    for (let k = 0; k < 3; k++) { const l = at.get(I[t + k]); if (l) l.push(t / 3); else at.set(I[t + k], [t / 3]); }
  }
  const pos = new Float32Array(I.length * 3), nor = new Float32Array(I.length * 3);
  for (let i = 0; i < I.length; i++) {
    const me = face[(i / 3) | 0], s = [0, 0, 0];
    for (const j of at.get(I[i])) { const o = face[j]; if ((me.n[0] * o.n[0] + me.n[1] * o.n[1] + me.n[2] * o.n[2]) / (me.l * o.l) > 0.7) for (let k = 0; k < 3; k++) s[k] += o.n[k]; }
    const l = Math.hypot(...s) || 1; for (let k = 0; k < 3; k++) { pos[i * 3 + k] = P[I[i] * 3 + k]; nor[i * 3 + k] = s[k] / l; }
  }
  const buffer = doc.getRoot().listBuffers()[0], acc = (t, a) => doc.createAccessor().setType(t).setArray(a).setBuffer(buffer);
  prim.setIndices(acc('SCALAR', Uint32Array.from(I, (_, i) => i))).setAttribute('POSITION', acc('VEC3', pos)).setAttribute('NORMAL', acc('VEC3', nor));
  weldPrimitive(prim);
}
/** Vertex colours from the nearest sampled point of the original surface that faces the same way. */
function stain(doc, prim, ink, shift) {
  const CELL = 0.06, grid = new Map(), key = (a, b, c) => a * 73856093 ^ b * 19349663 ^ c * 83492791, P = prim.getAttribute('POSITION'), N = prim.getAttribute('NORMAL'), out = new Uint8Array(P.getCount() * 4), p = [], n = [];
  for (const s of ink) { const k = key(...s.p.map((x, a) => Math.floor((x + (a === 2 ? shift : 0)) / CELL))), l = grid.get(k); if (l) l.push(s); else grid.set(k, [s]); }
  for (let i = 0; i < P.getCount(); i++) {
    P.getElement(i, p); N.getElement(i, n); const g = p.map((x) => Math.floor(x / CELL)); let best = Infinity, c = [0.03, 0.03, 0.032];
    for (let r = 1; r <= 3 && best === Infinity; r++) for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) for (let d = -r; d <= r; d++) for (const s of grid.get(key(g[0] + a, g[1] + b, g[2] + d)) ?? []) {
      const e = (s.p[0] - p[0]) ** 2 + (s.p[1] - p[1]) ** 2 + (s.p[2] + shift - p[2]) ** 2 + (1 - (s.n[0] * n[0] + s.n[1] * n[1] + s.n[2] * n[2])) * 0.002; if (e < best) { best = e; c = s.c; }
    }
    for (let k = 0; k < 3; k++) out[i * 4 + k] = Math.round(Math.min(1, c[k]) * 255); out[i * 4 + 3] = 255;
  }
  prim.setAttribute('COLOR_0', doc.createAccessor().setType('VEC4').setNormalized(true).setArray(out).setBuffer(doc.getRoot().listBuffers()[0]));
}
/** Some sources spend hundreds of thousands of triangles on tread. */
function thinTyres(root) {
  let saved = 0;
  for (const m of root.listMeshes()) for (const p of m.listPrimitives()) if (/^Tire/.test(p.getMaterial().getName())) { const n = p.getIndices().getCount() / 3; if (n > 12000) { simplifyPrimitive(p, { simplifier: MeshoptSimplifier, ratio: 5000 / n, error: 0.01 }); saved += n - p.getIndices().getCount() / 3; } }
  return saved;
}
/** The M4 and R35 files store normals in 8 bits, which shows as ripples in glossy paint. Recompute them from the surface,
 *  weighted by area, wherever the result agrees with the author's shading. */
function smooth(v) {
  const key = (p) => `${Math.round(p[0] * 2e4)},${Math.round(p[1] * 2e4)},${Math.round(p[2] * 2e4)}`, keys = v.map((q) => key(q.pos)), at = new Map(), face = [];
  for (let t = 0; t < v.length; t += 3) {
    const [a, b, c] = [v[t].pos, v[t + 1].pos, v[t + 2].pos], e = b.map((x, k) => x - a[k]), f = c.map((x, k) => x - a[k]), n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
    face.push({ n, l: Math.hypot(...n) || 1e-12 }); for (let k = 0; k < 3; k++) { const l = at.get(keys[t + k]); if (l) l.push(t / 3); else at.set(keys[t + k], [t / 3]); }
  }
  v.forEach((q, i) => {
    const s = [0, 0, 0]; for (const j of at.get(keys[i])) { const o = face[j]; if ((o.n[0] * q.nor[0] + o.n[1] * q.nor[1] + o.n[2] * q.nor[2]) / o.l > 0.8) for (let k = 0; k < 3; k++) s[k] += o.n[k]; }
    const l = Math.hypot(...s); if (l > 1e-14 && (s[0] * q.nor[0] + s[1] * q.nor[1] + s[2] * q.nor[2]) / l > 0.985) q.nor = s.map((x) => x / l);
  });
}
const LODS = [{ name: 'lod0', target: 190000, error: 0.00025 }, { name: 'lod1', target: 26000, error: 0.006, far: true }, { name: 'lod2', target: 9000, error: 0.03, far: true }];

for (const [id, car] of Object.entries(CARS)) if (!process.argv[2] || process.argv[2] === id) for (const lod of LODS) {
  if (car.near && !lod.far) Object.assign(lod, car.near); // a source dense in small parts
  if (process.argv[3] === 'far' && !lod.far) continue; // rebuild only the distant models
  const doc = await io.read(`assets-src/cars/${id}.glb`), root = doc.getRoot(), scene = root.listScenes()[0], chunks = new Map();
  if (root.listExtensionsUsed().some((e) => /SpecularGlossiness/.test(e.extensionName))) await doc.transform(metalRough()); // three.js no longer reads spec-gloss materials
  for (const e of root.listExtensionsUsed()) if (/draco/.test(e.extensionName)) e.dispose();
  // Every triangle goes into a bucket by destination part and material, in car space.
  for (const n of root.listNodes()) for (const p of n.getMesh()?.listPrimitives() ?? []) {
    if (p.getMode() !== 4) continue; // lines and points (sketch edges): read as triangles they shred the body
    const src = p.getMaterial(), node = n.getName() || n.getParentNode()?.getName() || '', whole = car.tri ? [] : car.part(node, src.getName()); if (!whole) continue;
    const tex = car.palette ? await pixels(src) : null, base = src.getBaseColorFactor().slice(0, 3).map((x) => x * 255);
    const m = n.getWorldMatrix(), P = p.getAttribute('POSITION'), N = p.getAttribute('NORMAL'), U = p.getAttribute('TEXCOORD_0'), I = p.getIndices(), e = [];
    const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
    const v = (i) => {
      P.getElement(i, e); const pos = [0, 1, 2].map((k) => (m[k] * e[0] + m[4 + k] * e[1] + m[8 + k] * e[2] + m[12 + k]) * car.scale); turn(car, pos); pos[0] += car.x; pos[1] += car.y; pos[2] += car.z ?? 0;
      if (!N) return { pos, nor: null, uv: U ? U.getElement(i, []) : [0, 0] }; // no normals in the source: filled in flat below
      N.getElement(i, e); const nor = [0, 1, 2].map((k) => m[k] * e[0] + m[4 + k] * e[1] + m[8 + k] * e[2]), l = Math.hypot(...nor) || 1; turn(car, nor);
      return { pos, nor: nor.map((x) => x / l), uv: U ? U.getElement(i, []) : [0, 0] };
    };
    const count = I ? I.getCount() : P.getCount();
    // axles: which measured tyre each connected piece of this mesh fits inside (-1: none). A tyre, rim or brake disc is
    // usually a piece of its own and spins whole, sidewall bulge and all; an arm or panel reaching out of the tyre stays.
    let fits = null;
    if (car.axles) {
      const n = P.getCount(), at = Array.from({ length: n }, (_, i) => v(i).pos), up = Int32Array.from({ length: n }, (_, i) => i), weld = new Map();
      const find = (a) => { while (up[a] !== a) a = up[a] = up[up[a]]; return a; }, join = (a, b) => { a = find(a); b = find(b); if (a !== b) up[b] = a; };
      at.forEach((q, i) => { const k = q.map((x) => Math.round(x * 2000)).join(','), j = weld.get(k); if (j === undefined) weld.set(k, i); else join(j, i); });
      for (let i = 0; i + 2 < count; i += 3) { const a = I ? I.getScalar(i) : i; join(a, I ? I.getScalar(i + 1) : i + 1); join(a, I ? I.getScalar(i + 2) : i + 2); }
      const room = (q, w) => Math.hypot(q[1] - w.y, q[2] - w.z) < w.r * 1.04 && q[0] > w.x0 - 0.06 && q[0] < w.x1 + 0.06, home = new Map();
      at.forEach((q, i) => { const r = find(i), cur = home.get(r); if (cur === -1) return; const w = cur === undefined ? car.axles.findIndex((w) => room(q, w)) : room(q, car.axles[cur]) ? cur : -1; home.set(r, w); });
      fits = (i) => home.get(find(i));
    }
    for (let i = 0; i < count; i += 3) {
      const t = [0, 1, 2].map((k) => v(I ? I.getScalar(i + k) : i + k)); if (det < 0) t.reverse();
      if (!t[0].nor) { const [A, B, C] = t.map((q) => q.pos), u = [0, 1, 2].map((k) => B[k] - A[k]), w = [0, 1, 2].map((k) => C[k] - A[k]), c = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...c) || 1; const o = [0, 1, 2].map((k) => (A[k] + B[k] + C[k]) / 3 - [0, 0.6, 0][k]);
        // Such sources often mix the winding too: turn every face to look away from the middle of the car.
        if (c[0] * o[0] + c[1] * o[1] * 2 + c[2] * o[2] * 0.4 < 0) { c[0] = -c[0]; c[1] = -c[1]; c[2] = -c[2]; t.reverse(); }
        for (const q of t) q.nor = c.map((x) => x / l); }
      const x = (t[0].pos[0] + t[1].pos[0] + t[2].pos[0]) / 3, z = (t[0].pos[2] + t[1].pos[2] + t[2].pos[2]) / 3;
      if (car.skip && t.some((q) => car.skip(...q.pos))) continue;
      // tri: the source's parts don't follow its materials, so each triangle is sorted by where it sits and what colour it is.
      let to = whole, rgb = base;
      if (car.tri) {
        if (tex) rgb = tex((t[0].uv[0] + t[1].uv[0] + t[2].uv[0]) / 3, (t[0].uv[1] + t[1].uv[1] + t[2].uv[1]) / 3);
        to = car.part(node, src.getName(), { c: [0, 1, 2].map((k) => (t[0].pos[k] + t[1].pos[k] + t[2].pos[k]) / 3), rgb, v: t.map((q) => q.pos), fit: fits?.(I ? I.getScalar(i) : i) }); if (!to) continue;
      }
      const name = typeof to[1] === 'function' ? to[1]((t[0].pos[1] + t[1].pos[1] + t[2].pos[1]) / 3, z) : to[1] ?? src.getName();
      if (car.everted && name === 'Tire') { t.reverse(); for (const q of t) q.nor = q.nor.map((x) => -x); } // the source's tyres face inward
      const group = to[0] === 'body' ? 'Body' : `Wheel${z > 0 ? 'Front' : 'Rear'}${x > 0 || car.bike ? 'L' : 'R'}_${to[0]}`, key = `${group}|${name}|${root.listMaterials().indexOf(src)}`;
      let c = chunks.get(key); if (!c) chunks.set(key, (c = { group, name, src, v: [], rgb: [0, 0, 0], n: 0 })); c.v.push(...t);
      for (let k = 0; k < 3; k++) c.rgb[k] += rgb[k]; c.n++;
    }
  }
  if (car.smooth && !lod.far) for (const c of chunks.values()) if (c.name !== 'Tire') smooth(c.v);
  // Wheel centres from the tyres. A steered display pose is undone: a tyre is thinnest along its axle.
  const hubs = {};
  for (const c of chunks.values()) if (c.name === 'Tire') {
    const lo = [9, 9, 9], hi = [-9, -9, -9]; for (const { pos } of c.v) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], pos[k]); hi[k] = Math.max(hi[k], pos[k]); }
    const at = lo.map((a, k) => (a + hi[k]) / 2); let xx = 0, zz = 0, xz = 0;
    for (const { pos } of c.v) { const x = pos[0] - at[0], z = pos[2] - at[2]; xx += x * x; zz += z * z; xz += x * z; }
    let yaw = 0.5 * Math.atan2(2 * xz, zz - xx); // angle of the thin axis away from X
    if (Math.abs(yaw) < 0.02 || car.square) yaw = 0; // square: tyres too wide for the thin axis to tell their turn
    hubs[c.group.split('_')[0]] = { at, yaw, r: (hi[1] - lo[1]) / 2 };
  }
  if (car.bike) for (const k of ['Front', 'Rear']) hubs[`Wheel${k}R`] = hubs[`Wheel${k}L`];
  if (car.axles) for (const w of car.axles) { const k = `Wheel${w.end > 0 ? 'Front' : 'Rear'}${w.side > 0 ? 'L' : 'R'}`; if (hubs[k]) Object.assign(hubs[k], { at: [(w.x0 + w.x1) / 2, w.y, w.z], yaw: 0 }); }
  // A printed livery has no plain colour to fall back on far away, so its artwork is sampled here and painted onto the
  // simplified body's vertices below. Without it every liveried car turned dark grey past 16 m.
  const ink = [];
  if (lod.far && [...chunks.values()].some((c) => /^(Livery|Rider)/.test(c.name))) for (const c of chunks.values()) if (c.group === 'Body' && !/^(Lens|Decal|Brake|Glass)/.test(c.name)) {
    const tex = await pixels(c.src), f = c.src.getBaseColorFactor();
    for (let i = 0; i < c.v.length; i += 3) {
      const t = [c.v[i], c.v[i + 1], c.v[i + 2]], at = (a, b, d) => { const w = [a, b, d], u = [0, 1].map((k) => t[0].uv[k] * a + t[1].uv[k] * b + t[2].uv[k] * d), q = tex ? tex(u[0], u[1]).map((x) => (x / 255) ** 2.2) : [1, 1, 1]; ink.push({ p: [0, 1, 2].map((k) => t.reduce((s, e, j) => s + e.pos[k] * w[j], 0)), n: t[0].nor, c: q.map((x, k) => x * f[k]) }); };
      at(1 / 3, 1 / 3, 1 / 3); at(0.8, 0.1, 0.1); at(0.1, 0.8, 0.1); at(0.1, 0.1, 0.8);
    }
  }
  const mean = (k) => (hubs[`Wheel${k}L`].at[2] + hubs[`Wheel${k}R`].at[2]) / 2, shift = MID - (mean('Front') + mean('Rear')) / 2;
  for (const k of ['Front', 'Rear']) { const l = hubs[`Wheel${k}L`], r = hubs[`Wheel${k}R`], x = (l.at[0] - r.at[0]) / 2, y = (l.at[1] + r.at[1]) / 2, z = mean(k); l.home = [x, y, z]; r.home = [-x, y, z]; }
  // Some sources stand with a tyre a centimetre or two off the floor, or in it: set each one down on the road.
  if (car.axles) for (const w of car.axles) { const h = hubs[`Wheel${w.end > 0 ? 'Front' : 'Rear'}${w.side > 0 ? 'L' : 'R'}`]; if (w.exact && h && Math.abs(w.y - w.r) < 0.04) h.home[1] = w.r; }
  if (!lod.far) console.log(id, 'shift', shift.toFixed(3), Object.entries(hubs).map(([k, h]) => `${k} ${h.at.map((x) => x.toFixed(3))} r${h.r.toFixed(3)} yaw ${(h.yaw * 57.3).toFixed(1)}`).join(' | '));
  for (const n of root.listNodes()) n.dispose();
  for (const m of root.listMeshes()) m.dispose();
  const groups = {}, mats = {}, buffer = root.listBuffers()[0];
  for (const c of chunks.values()) {
    const hub = hubs[c.group.split('_')[0]], f = c.src.getBaseColorFactor(), own = c.name === c.src.getName() || c.name === 'Trim';
    // Plain dark plastics under many names become one material: each would be a draw of its own.
    const dull = own && !c.src.getBaseColorTexture() && !c.src.getNormalTexture() && c.src.getAlphaMode() !== 'BLEND' && Math.max(f[0], f[1], f[2]) < 0.07 && (c.src.getMetallicFactor() < 0.6 || c.name === 'Trim') && !c.src.getEmissiveTexture();
    if (dull) c.name = 'Trim'; const k = dull ? 'Trim' : `${c.name}|${root.listMaterials().indexOf(c.src)}`;
    // Only the first texture coordinates are kept, so textures read through others are dropped.
    // flat: a palette-textured source becomes plain colours, each part the average of what it covered.
    const mat = (mats[k] ??= car.flat ? doc.createMaterial(c.name).setBaseColorFactor([...c.rgb.map((x) => (x / c.n / 255) ** 2.2), 1]).setRoughnessFactor(/Chrome|Rim|Exhaust/.test(c.name) ? 0.25 : 0.55).setMetallicFactor(/Chrome|Rim|Exhaust|Disc/.test(c.name) ? 0.9 : 0) : (() => { const x = c.src.clone().setName(c.name); if (c.name === 'Livery') x.setNormalTexture(null).setMetallicRoughnessTexture(null).setOcclusionTexture(null); if (c.name === 'Tire') x.setBaseColorTexture(null).setNormalTexture(null).setMetallicRoughnessTexture(null); if (c.name.startsWith('Paint') || c.name.startsWith('Glass')) x.setBaseColorTexture(null).setMetallicRoughnessTexture(null).setNormalTexture(null); for (const t of ['BaseColor', 'Normal', 'MetallicRoughness', 'Occlusion', 'Emissive']) if (x[`get${t}TextureInfo`]()?.getTexCoord()) x[`set${t}Texture`](null); return x; })());
    const pos = new Float32Array(c.v.length * 3), nor = new Float32Array(c.v.length * 3), uv = new Float32Array(c.v.length * 2);
    c.v.forEach((q, i) => {
      let p = q.pos, n = q.nor;
      if (hub) {
        p = p.map((x, a) => x - hub.at[a]); const s = Math.sin(hub.yaw), o = Math.cos(hub.yaw), turn = (a) => [a[0] * o - a[2] * s, a[1], a[0] * s + a[2] * o];
        p = turn(p); n = turn(n);
      } else p = [p[0], p[1], p[2] + shift];
      pos.set(p, i * 3); nor.set(n, i * 3); uv.set(q.uv, i * 2);
    });
    const acc = (t, a) => doc.createAccessor().setType(t).setArray(a).setBuffer(buffer), g = (groups[c.group] ??= doc.createNode(c.group).setTranslation(hub ? [hub.home[0], hub.home[1], hub.home[2] + shift] : [0, 0, 0]));
    const prim = doc.createPrimitive().setAttribute('POSITION', acc('VEC3', pos)).setAttribute('NORMAL', acc('VEC3', nor)).setMaterial(mat); if (mat.getBaseColorTexture() || mat.getNormalTexture() || mat.getMetallicRoughnessTexture() || mat.getEmissiveTexture()) prim.setAttribute('TEXCOORD_0', acc('VEC2', uv));
    g.addChild(doc.createNode(c.name).setMesh(doc.createMesh(c.name).addPrimitive(prim)));
  }
  Object.values(groups).forEach((g) => scene.addChild(g));
  if (lod.far) {
    for (const n of root.listNodes()) if (/^(Lens|Decal|Brake)$/.test(n.getName()) || /_caliper$/.test(n.getName())) n.dispose();
    slim(doc);
    for (const t of root.listTextures()) t.dispose(); // far materials are plain colours; this also drops textures left behind on unused material extensions
    // Hard edges split the surface and block simplification, so shading normals are rebuilt afterwards.
    for (const m of root.listMeshes()) for (const p of m.listPrimitives()) p.setAttribute('NORMAL', null);
  }
  const total = [...chunks.values()].reduce((a, c) => a + c.v.length / 3, 0);
  await doc.transform(prune(), dedup({ keepUniqueNames: true }), weld());
  const rest = total - thinTyres(root);
  const ratio = Math.min(1, lod.target / rest);
  if (lod.far) await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio, error: lod.error, lockBorder: false }));
  // Up close, painted panels keep every triangle: reflections show the slightest change. Only over-dense ones are thinned.
  else for (const m of root.listMeshes()) for (const p of m.listPrimitives()) { const paint = /^(Paint|Glass)/.test(p.getMaterial().getName()), n = p.getIndices().getCount() / 3; if (!paint || n > 90000) simplifyPrimitive(p, { simplifier: MeshoptSimplifier, ratio: paint ? 90000 / n : ratio, error: paint ? 0.00005 : lod.error }); }
  if (lod.far) for (const m of root.listMeshes()) for (const p of m.listPrimitives()) crease(doc, p);
  if (ink.length) for (const m of root.listMeshes()) for (const p of m.listPrimitives()) if (p.getMaterial().getName() === 'Dark') stain(doc, p, ink, shift);
  await doc.transform(join({ keepNamed: false, keepMeshes: false }), prune({ keepAttributes: !!ink.length }));
  await doc.transform(textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [car.texture ?? 1024, car.texture ?? 1024], quality: 88 }), unpartition(), meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizeNormal: 14 }));
  if (car.flat) for (const e of root.listExtensionsUsed()) if (/SpecularGlossiness/.test(e.extensionName)) e.dispose(); // sampled above, no longer used
  await mkdir(`public/assets/car/${id}`, { recursive: true }); await io.write(`public/assets/car/${id}/${lod.name}.glb`, doc);
  let tris = 0, draws = 0; for (const n of root.listNodes()) for (const p of n.getMesh()?.listPrimitives() ?? []) { tris += p.getIndices().getCount() / 3; draws++; }
  console.log(id, lod.name, 'from', total | 0, 'to', tris | 0, 'triangles,', draws, 'draws');
}
