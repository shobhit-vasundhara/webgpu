export type QualityName = 'lite' | 'low' | 'medium' | 'high' | 'ultra' | 'real-low' | 'real-lite' | 'real' | 'real-max';
export interface Quality {
  name: QualityName;
  pixelRatio: number; // cap
  /** Millions of pixels drawn on WebGL, 0 for no limit. Counted in real screen pixels: a ratio of CSS pixels shrinks with
   *  Windows display scaling, which had a 1080p laptop at 150% drawing Lite at 896 x 503. */
  pixels: number;
  samples: number;
  shadowSize: number;
  cascades: number; // each is another pass over the scenery, which is dear on Windows
  shadowFar: number; // metres from the camera; with one cascade, the width of the single map
  plants: number; // density multiplier
  bloom: boolean | 'simple'; // simple: one soft glow in three passes; the full one takes twelve
  blur: boolean;
  anisotropy: number;
  particles: number;
  reflections: number; // planar reflection resolution, 0 disables
  ao: boolean;
  lite: boolean; // simple shaders and lighter cars
  view: number; // how far small scenery is drawn, times its own limit
  area: number; // metres: static scenery is joined into one draw per material and square of this size
  carRange: number; // metres within which a car is drawn with every material
}
/** Read while materials and scenery are built; follows the active tier. `sparse` leaves out the houses, crowds and other
 *  scenery beyond the barriers. What the cars can touch and what a driver steers by stays the same. */
export const detail = { lite: false, carRange: 16, name: 'medium' as QualityName, sparse: false };
export const onWindows = () => /win/i.test((navigator as any).userAgentData?.platform ?? navigator.platform ?? navigator.userAgent);
/** Makes a tier the active one for everything that reads `detail`, and tells the page's styles: blurring what lies behind
 *  a panel makes the browser copy and filter the whole 3D picture every frame, which weak graphics cannot spare. */
export function activate(q: Quality) {
  detail.lite = q.lite; detail.carRange = q.carRange; detail.name = q.name; detail.sparse = lightScenery(q);
  document.documentElement.classList.toggle('light', q.lite);
}
/** Light scenery on Windows, where every draw costs far more, but only up to Medium: a machine that Auto or its owner puts
 *  on High or above is strong enough for all of it. ?scenery=light and ?scenery=full compare the two on one machine. */
function lightScenery(q: Quality) {
  const s = new URLSearchParams(location.search).get('scenery');
  return s ? s === 'light' : onWindows() && !['high', 'ultra', 'real', 'real-max'].includes(q.name);
}
/** The tiers this page offers, lightest first. The /ultra page replaces the list with its own (src/ultra). */
export const ladder: { names: QualityName[]; labels: string[] } = { names: ['lite', 'low', 'medium', 'high', 'ultra'], labels: ['Lite', 'Low', 'Medium', 'High', 'Ultra'] };
export const QUALITY: Record<QualityName, Quality> = {
  lite: { name: 'lite', pixelRatio: 0.7, pixels: 0.93, samples: 0, shadowSize: 512, cascades: 0, shadowFar: 60, plants: 0.09, bloom: false, blur: false, anisotropy: 4, particles: 50, reflections: 0, ao: false, lite: true, view: 0.45, area: 420, carRange: 0 },
  low: { name: 'low', pixelRatio: 0.8, pixels: 1.45, samples: 0, shadowSize: 1024, cascades: 1, shadowFar: 76, plants: 0.2, bloom: false, blur: false, anisotropy: 4, particles: 120, reflections: 0, ao: false, lite: true, view: 0.6, area: 420, carRange: 0 },
  medium: { name: 'medium', pixelRatio: 1, pixels: 2.1, samples: 4, shadowSize: 2048, cascades: 1, shadowFar: 110, plants: 0.38, bloom: 'simple', blur: false, anisotropy: 4, particles: 240, reflections: 0.35, ao: false, lite: false, view: 0.8, area: 360, carRange: 9 },
  high: { name: 'high', pixelRatio: 1.25, pixels: 2.6, samples: 4, shadowSize: 2048, cascades: 3, shadowFar: 190, plants: 0.6, bloom: true, blur: true, anisotropy: 8, particles: 400, reflections: 0.5, ao: false, lite: false, view: 1, area: 300, carRange: 16 },
  ultra: { name: 'ultra', pixelRatio: 2, pixels: 0, samples: 4, shadowSize: 2048, cascades: 3, shadowFar: 260, plants: 0.9, bloom: true, blur: true, anisotropy: 16, particles: 600, reflections: 0.75, ao: true, lite: false, view: 1.4, area: 300, carRange: 24 },
  // Only on the /ultra page.
  'real-low': { name: 'real-low', pixelRatio: 1, pixels: 1.45, samples: 0, shadowSize: 2048, cascades: 1, shadowFar: 110, plants: 0.4, bloom: 'simple', blur: false, anisotropy: 4, particles: 200, reflections: 0.25, ao: false, lite: false, view: 0.8, area: 360, carRange: 9 },
  'real-lite': { name: 'real-lite', pixelRatio: 1, pixels: 2.1, samples: 4, shadowSize: 2048, cascades: 3, shadowFar: 200, plants: 0.8, bloom: true, blur: true, anisotropy: 8, particles: 500, reflections: 0.5, ao: false, lite: false, view: 1.2, area: 300, carRange: 20 },
  real: { name: 'real', pixelRatio: 1.5, pixels: 2.6, samples: 4, shadowSize: 4096, cascades: 3, shadowFar: 300, plants: 1, bloom: true, blur: true, anisotropy: 16, particles: 700, reflections: 0.75, ao: true, lite: false, view: 1.6, area: 300, carRange: 32 },
  'real-max': { name: 'real-max', pixelRatio: 2, pixels: 0, samples: 4, shadowSize: 4096, cascades: 4, shadowFar: 420, plants: 1.25, bloom: true, blur: true, anisotropy: 16, particles: 900, reflections: 1, ao: true, lite: false, view: 2, area: 300, carRange: 60 },
};
