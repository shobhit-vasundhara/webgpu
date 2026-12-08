export type QualityName = 'lite' | 'low' | 'medium' | 'high' | 'ultra';
export interface Quality {
  name: QualityName;
  pixelRatio: number; // cap
  minScale: number; // lower bound for adaptive resolution
  samples: number;
  shadowSize: number;
  cascades: number;
  shadowFar: number;
  plants: number; // density multiplier
  bloom: boolean;
  blur: boolean;
  anisotropy: number;
  particles: number;
  reflections: number; // planar reflection resolution, 0 disables
  ao: boolean;
  lite: boolean; // simple shaders and lighter cars
}
/** Read while materials are built. Follows the active tier. */
export const detail = { lite: false };
export const QUALITY: Record<QualityName, Quality> = {
  lite: { name: 'lite', pixelRatio: 0.7, minScale: 0.55, samples: 0, shadowSize: 512, cascades: 0, shadowFar: 60, plants: 0.14, bloom: false, blur: false, anisotropy: 1, particles: 50, reflections: 0, ao: false, lite: true },
  low: { name: 'low', pixelRatio: 0.8, minScale: 0.55, samples: 0, shadowSize: 1024, cascades: 1, shadowFar: 60, plants: 0.35, bloom: false, blur: false, anisotropy: 2, particles: 120, reflections: 0, ao: false, lite: true },
  medium: { name: 'medium', pixelRatio: 1, minScale: 0.5, samples: 4, shadowSize: 1024, cascades: 2, shadowFar: 110, plants: 0.65, bloom: true, blur: false, anisotropy: 4, particles: 240, reflections: 0.35, ao: false, lite: false },
  high: { name: 'high', pixelRatio: 1.25, minScale: 0.55, samples: 4, shadowSize: 2048, cascades: 3, shadowFar: 190, plants: 1, bloom: true, blur: true, anisotropy: 8, particles: 400, reflections: 0.5, ao: false, lite: false },
  ultra: { name: 'ultra', pixelRatio: 2, minScale: 0.5, samples: 4, shadowSize: 2048, cascades: 3, shadowFar: 260, plants: 1.35, bloom: true, blur: true, anisotropy: 16, particles: 600, reflections: 0.75, ao: true, lite: false },
};
