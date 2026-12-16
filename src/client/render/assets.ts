import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { extras } from './extras';

export interface PbrSet { diff: THREE.Texture; nor: THREE.Texture; arm: THREE.Texture }
export interface SkyMeta { rows: number; sunU: number; sunElevation: number; horizon: number[] }
export interface PlantMeta { radius: number; height: number; cols: number; rows: number; views: number }

const file = (url: string) => extras.on?.asset(url) ?? url;
/** Cached loading with one retry. Failures surface as a readable error instead of a half-loaded scene. */
export class Assets {
  private cache = new Map<string, Promise<unknown>>();
  private gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  private ktx = new KTX2Loader().setTranscoderPath('/basis/');
  private tex = new THREE.TextureLoader();
  private total = 0; private done = 0;
  onProgress?: (f: number) => void;
  constructor(renderer: THREE.WebGPURenderer, private anisotropy: () => number) { this.ktx.detectSupport(renderer); }

  private once<T>(url: string, load: () => Promise<T>): Promise<T> {
    let p = this.cache.get(url) as Promise<T> | undefined;
    if (!p) {
      this.total++;
      p = load().catch(() => new Promise((r) => setTimeout(r, 600)).then(load))
        .catch(() => { this.cache.delete(url); throw new Error(`Could not load ${url}`); })
        .finally(() => { this.done++; this.onProgress?.(this.done / this.total); });
      this.cache.set(url, p);
    }
    return p;
  }
  json<T>(url: string) {
    return this.once<T>(url, () => fetch(file(url)).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); }));
  }
  model(url: string) { return this.once(url, () => this.gltf.loadAsync(url)); }
  image(url: string, srgb: boolean, flipY = true) {
    return this.once(url, async () => {
      const t = await this.tex.loadAsync(file(url));
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.flipY = flipY; t.anisotropy = this.anisotropy();
      return t;
    });
  }
  async pbr(id: string): Promise<PbrSet> {
    const one = (k: string) => this.once(`/assets/tex/${id}_${k}.ktx2`, async () => {
      const t = await this.ktx.loadAsync(file(`/assets/tex/${id}_${k}.ktx2`));
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.colorSpace = k === 'diff' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.anisotropy = this.anisotropy(); t.needsUpdate = true;
      return t as THREE.Texture;
    });
    const [diff, nor, arm] = await Promise.all([one('diff'), one('nor'), one('arm')]);
    return { diff, nor, arm };
  }
}
