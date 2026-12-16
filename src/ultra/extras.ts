import * as THREE from 'three/webgpu';
import type { Extras, SceneContext } from '../client/render/extras';
import { detail } from '../client/render/quality';
import { atmosphere } from './atmosphere';
import { DETAIL } from './layers';
import { grade } from './film';
import { Grass } from './grass';
import { material } from './materials';
import { Probe } from './probe';
import { setNear, Trees } from './trees';

/** Files rebuilt at higher resolution by tools/build-textures.mjs and tools/bake-impostors.mjs. */
const TEX = /^\/assets\/tex\/(asphalt_04|leafy_grass|aerial_grass_rock|rock_face_03|gravel_floor_02|coast_sand_rocks_02|concrete_wall_008|snow_02)_(diff|nor)\.ktx2$/;
const FILES = /^\/assets\/(sky\/(meta\.json|.*_puresky\.webp)|plants\/(meta\.json|(broad_a_hd|broad_b|broad_c|fir_a|fir_b|bush_a|bush_b)_[cn]\.webp))$/;

/** Trees are planted while the world is still being built, before it has a scene to belong to. */
let planted = new Trees();
const probes = new WeakMap<THREE.Scene, Probe>();
export const ultra: Extras = {
  asset: (url) => (TEX.test(url) || FILES.test(url) ? url.replace('/assets/', '/assets/ultra/') : url),
  material,
  async plants(c) { if (!Trees.has(c.name)) return; const full = detail.name !== 'real-low'; Trees.cards(c.group, c.material, c.name.startsWith('fir'), full); if (full) await planted.add(c); },
  scene(c: SceneContext) {
    const trees = planted; planted = new Trees(); setNear(c.quality.name === 'real-max' ? 90 : c.quality.name === 'real' ? 56 : 36);
    atmosphere(c);
    const probe = new Probe(c, c.quality.name === 'real-low' ? 3 : 0), grass = c.city || c.quality.name === 'real-low' ? undefined : new Grass(c); probes.set(c.scene, probe);
    return {
      update(camera, focus) { grass?.update(camera); trees.update(camera); probe.follow(focus ?? camera.position); },
      dispose() { grass?.dispose(); probe.dispose(); probes.delete(c.scene); },
    };
  },
  before(renderer, scene) { probes.get(scene)?.render(renderer); },
  grade, layers: [DETAIL], tone: THREE.AgXToneMapping, exposure: (x, night) => (night ? x * 0.72 : Math.min(1.2, x * 1.5)), skyPeak: 9,
};
