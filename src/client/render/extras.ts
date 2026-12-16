import type * as THREE from 'three/webgpu';
import type { Track } from '../../shared/track';
import type { Heightfield } from '../world/heightfield';
import type { PlantSpot } from '../world/plants';
import type { Assets, PbrSet } from './assets';
import type { Quality } from './quality';

/** The one seam between the game and the /ultra page. The normal page never fills this in, so every hook below is skipped
 *  there and the picture is untouched; src/ultra installs its own richer rendering before the game starts. */
export type MaterialKind = 'asphalt' | 'path' | 'shoulder' | 'runoff' | 'terrain' | 'paint' | 'livery' | 'carbon' | 'glass' | 'ocean';
export interface SceneContext {
  scene: THREE.Scene; track: Track; hf: Heightfield; quality: Quality; night: boolean; city: boolean;
  sunDir: THREE.Vector3; sunColor: number; fog: number; fogDensity: number; mirrored: boolean;
  ground: PbrSet; groundTint: number; lowLine: number; lowBlend: number; snow: boolean;
  /** True where something stands, so nothing should grow. */
  taken(x: number, z: number): boolean;
}
/** A planted kind of tree or bush: where each stands, and how the flat cards are coloured. `sun` points to the sun. */
export interface PlantContext { name: string; spots: PlantSpot[]; assets: Assets; group: THREE.Group; material: any; height: number; tint: number; lush?: [number, number, number]; sun: THREE.Vector3 }
export interface SceneExtras { update(camera: THREE.Camera, focus?: THREE.Vector3): void; dispose(): void }
export interface Extras {
  /** Swaps a file for a sharper one, where there is one. */
  asset(url: string): string;
  /** Last touch on a finished material. `info` is whatever the place that made it can offer. */
  material(kind: MaterialKind, m: any, info?: any): void;
  plants(c: PlantContext): Promise<void>;
  scene(c: SceneContext): SceneExtras;
  /** Runs before each picture is drawn, for anything that must be rendered first. */
  before(renderer: THREE.WebGPURenderer, scene: THREE.Scene): void;
  /** Final colour, after tone mapping. */
  grade(c: any): any;
  /** Camera layers with detail of its own, left out of the occlusion pass. */
  layers: number[];
  tone: THREE.ToneMapping;
  /** Exposure for a track, from the one set for the normal page. */
  exposure(x: number, night: boolean): number;
  /** Brightest the visible sky may get. */
  skyPeak: number;
}
export const extras: { on?: Extras } = {};
