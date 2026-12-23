import * as THREE from 'three/webgpu';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { reflector } from 'three/tsl';
import { rng } from '../../shared/math';
import type { Track, TrackTheme } from '../../shared/track';
import type { Assets } from '../render/assets';
import { extras } from '../render/extras';
import { FadeShadowNode } from '../render/fade-shadow';
import type { Quality } from '../render/quality';
import { createSky, type SkyOptions } from '../render/sky';
import { Heightfield } from './heightfield';
import { fbm, ridged } from './noise';
import { adSpots, buildAds } from './ads';
import { buildBalloons } from './balloon';
import { buildCity } from './city';
import { buildCircuit, circuitKeepOut } from './circuit';
import { ItemsView } from './items';
import { mergeStatic, Reach, splitInstances } from './merge';
import { buildOcean } from './ocean';
import { plantMesh, type PlantSpot } from './plants';
import { buildPaths, buildRoad, skyVisibility } from './road';
import { boxUv, buildStructures, instances } from './structures';
import { buildTerrain } from './terrain';
import { buildVillage, plots, villageKeepOut, type Plot } from './village';

interface Look {
  sky: SkyOptions; sun: number; sunPower: number; sunHeight: number; env: number; exposure: number;
  fog: number; fogNear: number; fogDensity: number; night: boolean;
  ground: string; rock: string; low: string; groundTint: number; rockTint: number; lowLine: number; lowBlend: number;
  asphalt: string; asphaltTint: number; shoulder: string; shoulderTint: number; centreLine: number;
  trees: [name: string, share: number, min: number, max: number][]; bushes: [string, number, number][]; treeTint: number;
  treeGap?: number;
}
export const LOOKS: Record<TrackTheme, Look> = {
  // Grand prix parkland: mown grass, broadleaf woods, a paved run-off and grey asphalt with no centre line.
  circuit: {
    sky: { id: 'kloofendal_48d_partly_cloudy_puresky', azimuth: 0.95, gain: 1.0, ground: 0x74746c, haze: 0xcfdeec, hazeAmount: 0.35 },
    sun: 0xfff3e2, sunPower: 4.2, sunHeight: 0.5, env: 1.0, exposure: 0.82, fog: 0xbfd0e0, fogNear: 0, fogDensity: 0.00024, night: false,
    ground: 'leafy_grass', rock: 'rock_face_03', low: 'leafy_grass', groundTint: 0x9cc482, rockTint: 0xb9bcc2, lowLine: -50, lowBlend: 1,
    asphalt: 'asphalt_04', asphaltTint: 0xaaaaaa, shoulder: 'asphalt_04', shoulderTint: 0xa6a6a4, centreLine: -1,
    // Tall park trees at their true size, with smaller ones between. The short garden trees look blocky scaled up.
    trees: [['broad_a', 0.86, 0.72, 1.1], ['broad_b', 0.14, 1.7, 2.3]],
    bushes: [['bush_a', 0.7, 1.4], ['bush_b', 0.7, 1.3]], treeTint: 0xeef2d6, treeGap: 17,
  },
  coast: {
    sky: { id: 'qwantani_sunset_puresky', azimuth: 2.75, gain: 0.62, ground: 0x25221f, haze: 0xe88a50, hazeAmount: 0.34 },
    sun: 0xffb777, sunPower: 3.7, sunHeight: 0.3, env: 1.35, exposure: 0.9, fog: 0xd08a5f, fogNear: 0, fogDensity: 0.00042, night: false,
    ground: 'aerial_grass_rock', rock: 'rock_face_03', low: 'coast_sand_rocks_02', groundTint: 0xd8d0a8, rockTint: 0xffffff, lowLine: 2.5, lowBlend: 4,
    asphalt: 'asphalt_04', asphaltTint: 0xa4a4a4, shoulder: 'gravel_floor_02', shoulderTint: 0xc7ae93, centreLine: 0xd8a526,
    trees: [['broad_c', 0.5, 1.2, 2.1], ['broad_b', 0.35, 1.3, 2.2], ['broad_a', 0.15, 0.45, 0.75]],
    bushes: [['bush_a', 0.7, 1.5], ['bush_b', 0.7, 1.4]], treeTint: 0xffffff,
  },
  city: {
    sky: { id: 'qwantani_night_puresky', azimuth: 0.9, gain: 0.06, ground: 0x0a0908, haze: 0x3d3a58, hazeAmount: 0.85, hazeTop: 0.6 },
    sun: 0xa8bcff, sunPower: 1.1, sunHeight: 0.6, env: 2.6, exposure: 1.25, fog: 0x2f3150, fogNear: 0, fogDensity: 0.0012, night: true,
    ground: 'asphalt_04', rock: 'concrete_wall_008', low: 'asphalt_04', groundTint: 0x55585e, rockTint: 0x888888, lowLine: -50, lowBlend: 1,
    asphalt: 'asphalt_04', asphaltTint: 0x8a8a8a, shoulder: 'concrete_wall_008', shoulderTint: 0x8c8c90, centreLine: 0xc8c4ba,
    trees: [], bushes: [], treeTint: 0xffffff,
  },
  mountain: {
    sky: { id: 'kloofendal_48d_partly_cloudy_puresky', azimuth: 0.7, gain: 0.95, ground: 0x33352f, haze: 0xb9cfe4, hazeAmount: 0.4 },
    sun: 0xfff1dc, sunPower: 3.9, sunHeight: 0.5, env: 0.85, exposure: 0.72, fog: 0xa9c0d8, fogNear: 0, fogDensity: 0.00036, night: false,
    ground: 'leafy_grass', rock: 'rock_face_03', low: 'snow_02', groundTint: 0xb3bd8c, rockTint: 0xb9bcc2, lowLine: 205, lowBlend: 45,
    asphalt: 'asphalt_04', asphaltTint: 0x9c9c9c, shoulder: 'gravel_floor_02', shoulderTint: 0xb5aea4, centreLine: 0xe8e4da,
    trees: [['fir_a', 0.5, 1.1, 2.3], ['fir_b', 0.5, 1.1, 2.4]], bushes: [['fir_b', 0.2, 0.5], ['bush_b', 0.5, 1.1]], treeTint: 0xc9d6bd,
  },
};

/** Camera layer seen by the city's road reflection. Only what is tall enough to show in a wet street joins it:
 *  sky, buildings, street furniture, cars and the lights. The road, terrain and effects stay out, which roughly
 *  halves the cost of the mirrored pass (it was a second full scene render). */
export const REFLECT_LAYER = 3;
export const reflected = (o: THREE.Object3D) => o.traverse((x) => { if (!x.userData.unmirrored && ((x as THREE.Mesh).isMesh || (x as THREE.Light).isLight)) x.layers.enable(REFLECT_LAYER); });

/** startLights: the grand prix start lights, 0 to 5 lit; a no-op on tracks without them. */
export interface World { startLights(n: number): void; reflects: boolean; scene: THREE.Scene; track: Track; hf: Heightfield; look: Look; sky: Float32Array; items: ItemsView; sun: THREE.DirectionalLight; /** `focus` is the car being looked at. */ update(camera: THREE.Camera, focus?: THREE.Vector3): void; dispose(): void }

const breathe = () => new Promise<void>((r) => setTimeout(r));

export async function buildWorld(track: Track, renderer: THREE.WebGPURenderer, assets: Assets, q: Quality): Promise<World> {
  const look = { ...LOOKS[track.def.theme], ...track.def.look }, scene = new THREE.Scene();
  const [sky, ground, rock, low, asphalt, shoulder, concrete] = await Promise.all([
    createSky(renderer, assets, look.sky), assets.pbr(look.ground), assets.pbr(look.rock), assets.pbr(look.low),
    assets.pbr(look.asphalt), assets.pbr(look.shoulder), assets.pbr('concrete_wall_008'),
  ]);
  await breathe();
  const hf = new Heightfield(track), vis = skyVisibility(track);
  await breathe();
  scene.add(sky.mesh); if (q.lite) sky.mesh.renderOrder = 2; // last, so only the sky in view is worked out
  scene.environment = sky.env; scene.environmentIntensity = look.env;
  if (q.lite) scene.environmentNode = sky.soft(); // scenery only: cars still mirror the real sky (CarModel.mirror)
  scene.fog = new THREE.FogExp2(look.fog, look.fogDensity);

  const dir = sky.sunDir.clone(); dir.y = Math.max(dir.y, look.sunHeight); dir.normalize();
  const sun = new THREE.DirectionalLight(look.sun, look.sunPower);
  sun.position.copy(dir).multiplyScalar(300); scene.add(sun, sun.target);
  sun.castShadow = q.cascades > 0;
  sun.shadow.mapSize.set(q.shadowSize, q.shadowSize);
  sun.shadow.camera.near = 1; sun.shadow.camera.far = 900;
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04; sun.shadow.radius = q.shadowSize >= 2048 ? 3 : 2;
  // Shade, not black: the sky still lights what the sun cannot reach. At full strength a shadowed road went near black,
  // and the car's own shadow read as a hole in the road.
  sun.shadow.intensity = look.night ? 0.62 : 0.76;
  let csm: CSMShadowNode | undefined;
  if (q.cascades > 1) {
    csm = new CSMShadowNode(sun, { cascades: q.cascades, maxFar: q.shadowFar, mode: 'practical', lightMargin: 160 });
    csm.fade = true; // the last cascade thins out toward shadowFar instead of ending on a line
    (sun.shadow as any).shadowNode = csm;
  } else if (q.cascades === 1) {
    Object.assign(sun.shadow.camera, { left: -q.shadowFar / 2, right: q.shadowFar / 2, top: q.shadowFar / 2, bottom: -q.shadowFar / 2 });
    (sun.shadow as any).shadowNode = new FadeShadowNode(sun);
  }
  // Light space, for snapping the single map to whole texels as it follows the camera.
  const fromLight = new THREE.Matrix4().lookAt(new THREE.Vector3(), dir.clone().negate(), new THREE.Vector3(0, 1, 0)), toLight = fromLight.clone().invert();

  const land = buildTerrain(hf, { ground, rock, low, groundTint: look.groundTint, rockTint: look.rockTint, lowLine: look.lowLine, lowBlend: look.lowBlend, snow: track.def.theme === 'mountain', dry: track.def.theme === 'circuit' }); land.name = 'land'; scene.add(land);
  await breathe();
  let reflection: any;
  if (track.def.theme === 'city' && q.reflections) {
    // One mirrored render of the street; ripples and distance soften it in the road shader.
    reflection = reflector({ resolutionScale: q.reflections, bounces: false, generateMipmaps: true });
    reflection.target.rotateX(-Math.PI / 2); scene.add(reflection.target);
    const base = reflection.reflector, mirror = base.getVirtualCamera.bind(base);
    base.getVirtualCamera = (camera: THREE.Camera) => { const v = mirror(camera); v.layers.set(REFLECT_LAYER); return v; };
    reflected(sky.mesh); reflected(sun);
  }
  const circuit = track.def.theme === 'circuit', verge = circuit ? { grass: ground, gravel: await assets.pbr('gravel_floor_02'), grassTint: look.groundTint } : undefined;
  const roadLook = { verge, reflection, asphalt, shoulder, tint: look.asphaltTint, shoulderTint: look.shoulderTint, centreLine: look.centreLine, circuit, night: look.night, halfWidth: track.def.halfWidth };
  const road = buildRoad(track, vis, roadLook); road.name = 'road'; scene.add(road);
  if (track.paths.length) scene.add(buildPaths(track, roadLook));
  const items = new ItemsView(track, look.night); scene.add(items.group);
  const structures = buildStructures(track, vis, hf, concrete, look.night); scene.add(structures); if (q.lite) splitInstances(structures, 300);
  await breathe();
  if (reflection) reflected(structures);
  if (track.def.theme === 'city') { const city = buildCity(track, hf, look.night); if (reflection) reflected(city); scene.add(city);
    const spots: PlantSpot[] = city.userData.trees; if (spots.length) { const trees = await plantMesh(assets, 'broad_a', spots, look.night ? 0x8f9a86 : 0xd8e0c8, dir); trees.traverse((o) => { o.castShadow = false; }); trees.userData.reach = 420; scene.add(trees); } }
  if (circuit) scene.add(buildCircuit(track, vis, concrete, hf));
  if (track.def.theme === 'coast') { const sea = buildOcean(hf, dir, new THREE.Color(look.sun)); sea.name = 'sea'; scene.add(sea);
    if (q.lite) { sea.material.envMap = sky.env; sea.material.envMapIntensity = look.env; sea.renderOrder = 1; } // water is nothing but its reflection; drawn after the land that hides most of it
    scene.add(islands(rock)); }
  // Sponsor boards are scenery only: no collision, so they cannot change how a race plays.
  try { const ads = buildAds(track, hf, look.night); if (reflection) reflected(ads); scene.add(ads); } catch (e) { console.warn('sponsor boards skipped', e); }
  try { scene.add(buildBalloons(track, hf, look.night)); } catch (e) { console.warn('balloons skipped', e); }
  const village = plots(track, hf); if (village.length) scene.add(buildVillage(track, village));
  if (look.trees.length) await scatter(scene, track, hf, look, assets, q, dir, village);

  for (const g of scene.children) if ((g as THREE.Group).isGroup && g !== items.group) mergeStatic(g, q.area);
  sky.mesh.name = 'sky'; items.group.name = 'items'; structures.name = 'structures';
  // Nothing in the scenery moves by itself, so its matrices are worked out once and not every frame.
  scene.updateMatrixWorld(true);
  for (const g of scene.children) if (g !== items.group && g !== sun && g !== sun.target && g !== reflection?.target) g.traverse((o) => { o.matrixAutoUpdate = false; o.matrixWorldAutoUpdate = false; });
  const reach = new Reach(scene, q.view);
  const keep = extras.on && (circuit ? circuitKeepOut(track, hf) : villageKeepOut(track, village));
  const extra = extras.on?.scene({ scene, track, hf, quality: q, night: look.night, city: track.def.theme === 'city', sunDir: dir, sunColor: look.sun, fog: look.fog, fogDensity: look.fogDensity, mirrored: !!reflection,
    ground, groundTint: look.groundTint, lowLine: look.lowLine, lowBlend: look.lowBlend, snow: track.def.theme === 'mountain', taken: (x, z) => !!keep?.(x, z, hf.roadDistance(x, z)) });

  return {
    reflects: !!reflection, scene, track, hf, look, sky: vis, items, sun,
    startLights(k) { if (structures.userData.lights) structures.userData.lights.value = k; },
    update(camera, focus) {
      reach.update(camera.position, 1); extra?.update(camera, focus);
      if (csm) {
        // Every shadow map is another pass over the scenery. The nearest one, with the player's car, is drawn every
        // frame; the farther ones take turns, which nobody can see at that distance.
        // Every cascade is drawn every frame. Letting the far ones take turns saved a pass, but CSM moves every cascade's
        // camera each frame: a map left un-drawn was then read through a camera it was not drawn from, so its shadows
        // jumped by the distance driven and back again, a shimmer along the cascade seams at speed.
        return;
      }
      // Single map: follow the camera, snapped to whole texels in the light's own frame, so shadow edges hold still
      // instead of crawling as the car moves (snapping in world axes does not line up with the map's texels).
      const f = new THREE.Vector3(); camera.getWorldDirection(f).multiplyScalar(q.shadowFar * 0.29).add(camera.position);
      const t = q.shadowFar / q.shadowSize; f.applyMatrix4(toLight); f.set(Math.round(f.x / t) * t, Math.round(f.y / t) * t, f.z).applyMatrix4(fromLight);
      sun.target.position.copy(f); sun.position.copy(f).addScaledVector(dir, 300);
    },
    dispose() {
      extra?.dispose(); sky.dispose(); reflection?.dispose();
      // CSM keeps one shadow node and map per cascade and does not free them itself.
      for (const n of (csm as any)?._shadowNodes ?? []) { n.shadow?.dispose(); n.dispose(); }
      csm?.dispose(); sun.dispose();
      scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); for (const x of [m.material].flat()) x.dispose(); } });
      scene.clear();
    },
  };
}

async function scatter(scene: THREE.Scene, track: Track, hf: Heightfield, look: Look, assets: Assets, q: Quality, sun: THREE.Vector3, village: Plot[]) {
  const r = rng(77), spots = new Map<string, PlantSpot[]>(), rocks: THREE.Matrix4[] = [];
  const put = (n: string, s: PlantSpot) => { const l = spots.get(n); if (l) l.push(s); else spots.set(n, [s]); };
  const coast = track.def.theme === 'coast', tunnel = (i: number) => track.kindAt(i / track.count) === 'tunnel';
  const tries = Math.round(track.count * (coast ? 26 : 44) * q.plants);
  // Keep sponsor boards in view: no trees or bushes right around them.
  const boards = adSpots(track, hf).map(({ x, z }) => [x, z]);
  const blocked = track.def.theme === 'circuit' ? circuitKeepOut(track, hf) : undefined;
  const built = villageKeepOut(track, village);
  for (let k = 0; k < tries; k++) {
    const i = Math.floor(r() * track.count), side = r() < 0.72 ? 1 : -1, near = r();
    const d = track.wall[i] + 2.4 + Math.pow(near, 2.4) * 230, lat = side * d;
    const x = track.px[i] + track.lx[i] * lat + (r() - 0.5) * 3, z = track.pz[i] + track.lz[i] * lat + (r() - 0.5) * 3;
    const pick = r(), size = r(), seed = r();
    const rd = Math.abs(hf.roadDistance(x, z));
    if (rd < track.wall[i] + 2 || (tunnel(i) && rd < 26)) continue;
    if (blocked?.(x, z) || built(x, z, hf.roadDistance(x, z))) continue;
    if (boards.some(([bx, bz]) => (bx - x) ** 2 + (bz - z) ** 2 < 14 * 14)) continue;
    const y = hf.at(x, z), sl = hf.slope(x, z);
    if (coast && y < 3) { if (y > -1.5 && pick < 0.5) rocks.push(rockAt(x, y, z, 0.6 + size * size * 3.4, r)); continue; }
    // Keep the sea in view: trees on that side only grow in occasional groves.
    const open = coast && hf.roadDistance(x, z) < 0 && fbm(i / 26, 4.4, 2) < 0.62;
    if (open && (rd < 14 || pick > 0.35)) continue;
    if (sl < 0.62) { if (pick < 0.12) rocks.push(rockAt(x, y, z, 0.5 + size * 2, r)); continue; }
    if (!coast && y > 215 + size * 40) continue; // tree line
    const gap = look.treeGap ?? 5, tree = !open && rd > track.wall[i] + gap && pick > (rd < gap + 35 ? 0.62 : 0.3);
    if (tree) {
      let u = r(); const t = look.trees.find(([, s]) => (u -= s) <= 0) ?? look.trees[0];
      put(t[0], { x, y: y - 0.25, z, scale: t[2] + (t[3] - t[2]) * size, seed });
    } else if (rd < 75 && track.def.theme !== 'circuit') { // the park is mown: loose bushes there looked like litter
      const b = look.bushes[Math.floor(r() * look.bushes.length)];
      put(b[0], { x, y: y - 0.12, z, scale: (b[1] + (b[2] - b[1]) * size) * (rd < 18 ? 0.7 : 1), seed });
    }
  }
  scene.add(...(await Promise.all([...spots].map(([n, s]) => plantMesh(assets, n, s, look.treeTint, sun, track.def.theme === 'circuit' && n === 'broad_a' ? [1.25, 1.9, 0.85] : undefined)))));
  const { scene: boulder } = await assets.model('/assets/props/namaqualand_boulder_05.glb');
  boulder.updateMatrixWorld(true);
  boulder.traverse((o) => {
    const m = o as THREE.Mesh; if (!m.isMesh) return;
    const src = m.material as THREE.MeshStandardMaterial;
    const im = instances(m.geometry, new THREE.MeshStandardNodeMaterial({ map: src.map, normalMap: src.normalMap, roughness: 0.92, color: coast ? 0xb9a692 : 0x9a9a9a }), rocks.map((x) => x.clone().multiply(m.matrixWorld)));
    im.frustumCulled = false; im.castShadow = false; scene.add(im);
  });
}
const rockAt = (x: number, y: number, z: number, s: number, r: () => number) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * 0.8, r() * 6.28, r() * 0.8)), new THREE.Vector3(s, s * (0.7 + r() * 0.8), s));

/** Distant headlands on the horizon, softened by the fog. */
function islands(rock: { diff: THREE.Texture }) {
  const g = new THREE.Group(), r = rng(5), mat = new THREE.MeshStandardNodeMaterial({ color: 0x8d8a72, map: rock.diff, roughness: 1 });
  for (let k = 0; k < 9; k++) {
    const a = (k / 9) * 6.28 + r() * 0.4, d = 2300 + r() * 1300, w = 420 + r() * 620, h = 90 + r() * 230;
    const geo = new THREE.PlaneGeometry(w * 2, w, 60, 26).rotateX(-Math.PI / 2), p = geo.getAttribute('position');
    const o = r() * 100;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i) / w, z = (p.getZ(i) / w) * 2, e = Math.max(0, 1 - x * x - z * z);
      p.setY(i, -8 + h * Math.pow(e, 0.7) * (0.35 + 0.95 * ridged(x * 2.4 + o, z * 1.6 + o)));
    }
    geo.computeVertexNormals(); boxUv(geo); const uv = geo.getAttribute('uv'); for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 70, uv.getY(i) / 70);
    const m = new THREE.Mesh(geo, mat); m.position.set(Math.cos(a) * d, 0, Math.sin(a) * d); m.rotation.y = -a + Math.PI / 2; g.add(m);
  }
  return g;
}
