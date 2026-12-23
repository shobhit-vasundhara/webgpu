import * as THREE from 'three/webgpu';
import { texture, normalWorld, positionWorld, cameraPosition, vec2, vec3, float, atan, asin, mix, smoothstep, pow } from 'three/tsl';
import type { Assets, SkyMeta } from './assets';
import { extras } from './extras';

export interface SkyOptions { id: string; azimuth: number; gain: number; ground: number; haze: number; hazeAmount: number; hazeTop?: number; max?: number }
export interface Sky { mesh: THREE.Mesh; env: THREE.Texture; /** The same light as nine numbers, for weak graphics. */ soft(): any; sunDir: THREE.Vector3; dispose(): void }

/** Photographic sky stored as tone-compressed 8-bit, decoded to HDR in the shader. The visible sun is capped low, so that driving toward it stays comfortable. Also the source of image-based light. */
export async function createSky(renderer: THREE.WebGPURenderer, assets: Assets, o: SkyOptions): Promise<Sky> {
  const meta = (await assets.json<Record<string, SkyMeta>>('/assets/sky/meta.json'))[o.id];
  const tex = await assets.image(`/assets/sky/${o.id}.webp`, false);
  tex.wrapS = THREE.RepeatWrapping; tex.generateMipmaps = false; tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
  // `azimuth` is where the sun should stand in the world, in radians from +X toward +Z.
  const turn = (meta.sunU - 0.5) - o.azimuth / (2 * Math.PI);
  const make = (envOnly: boolean) => {
    const dir = positionWorld.sub(envOnly ? vec3(0) : cameraPosition).normalize();
    const u = (atan as any)(dir.z, dir.x).div(2 * Math.PI).add(0.5 + turn);
    const v = float(0.5).sub((asin as any)(dir.y.clamp(-0.02, 1)).div(Math.PI)); // 0 at zenith
    const e = texture(tex, (vec2 as any)(u, float(1).sub(v.div(meta.rows)))).level(float(0)).rgb;
    const p: any = pow(e, vec3(2.2));
    const hdr = p.div(float(1.004).sub(p)).min(float(o.max ?? (envOnly ? 10 : extras.on?.skyPeak ?? 2.2))).mul(o.gain);
    const hazed = mix(hdr, vec3(...new THREE.Color(o.haze).toArray()), smoothstep(o.hazeTop ?? 0.16, 0.0, dir.y).mul(o.hazeAmount));
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
    m.colorNode = envOnly ? mix(vec3(...new THREE.Color(o.ground).toArray()), hazed, smoothstep(-0.04, 0.015, dir.y)) : hazed;
    return m;
  };
  const geo = new THREE.SphereGeometry(1, 48, 32);
  const mesh = new THREE.Mesh(geo, make(false));
  mesh.scale.setScalar(5000); mesh.frustumCulled = false; mesh.renderOrder = -10;
  mesh.onBeforeRender = (_r, _s, cam) => { mesh.position.setFromMatrixPosition(cam.matrixWorld); mesh.updateMatrixWorld(); };

  const envScene = new THREE.Scene();
  const envMesh = new THREE.Mesh(geo, make(true)); envMesh.scale.setScalar(10); envScene.add(envMesh);
  const gen = new THREE.PMREMGenerator(renderer);
  const rt = gen.fromScene(envScene, 0, 0.1, 100);
  const el = THREE.MathUtils.degToRad(meta.sunElevation);
  const sunDir = new THREE.Vector3(Math.cos(o.azimuth) * Math.cos(el), Math.sin(el), Math.sin(o.azimuth) * Math.cos(el));
  return { mesh, env: rt.texture, soft: () => softLight(tex.image as CanvasImageSource, meta.rows, turn, o), sunDir, dispose() { rt.dispose(); gen.dispose(); geo.dispose(); } };
}

/** The sky's light as a formula of the surface direction (second-order spherical harmonics). Reading the sky from its
 *  texture takes many samples per pixel, twice over, and was over a quarter of a frame on weak graphics; on rough
 *  ground, rock and walls the result looks the same. Follows the sky shader above, so change the two together. */
function softLight(image: CanvasImageSource, rows: number, turn: number, o: SkyOptions): any {
  const W = 128, H = 64, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(image, 0, 0, W, H);
  const px = g.getImageData(0, 0, W, H).data, haze = new THREE.Color(o.haze).toArray(), ground = new THREE.Color(o.ground).toArray();
  const ramp = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const sh = Array.from({ length: 9 }, () => new THREE.Vector3()), basis = new Array<number>(9).fill(0), dir = new THREE.Vector3(), L = [0, 0, 0]; let total = 0;
  for (let j = 0; j < 64; j++) for (let i = 0; i < 128; i++) {
    const el = ((j + 0.5) / 64 - 0.5) * Math.PI, az = ((i + 0.5) / 128) * 2 * Math.PI, w = Math.cos(el); total += w;
    dir.set(Math.cos(az) * w, Math.sin(el), Math.sin(az) * w);
    const u = Math.atan2(dir.z, dir.x) / (2 * Math.PI) + 0.5 + turn, v = 0.5 - Math.asin(Math.max(-0.02, dir.y)) / Math.PI;
    const k = (Math.min(H - 1, Math.floor((v / rows) * H)) * W + Math.floor((u - Math.floor(u)) * W) % W) * 4;
    const hazed = (1 - ramp(0, o.hazeTop ?? 0.16, dir.y)) * o.hazeAmount, above = ramp(-0.04, 0.015, dir.y);
    for (let n = 0; n < 3; n++) { const p = (px[k + n] / 255) ** 2.2, sky = Math.min(o.max ?? 10, p / (1.004 - p)) * o.gain; L[n] = ground[n] + (sky + (haze[n] - sky) * hazed - ground[n]) * above; }
    THREE.SphericalHarmonics3.getBasisAt(dir, basis);
    for (let b = 0; b < 9; b++) { sh[b].x += L[0] * basis[b] * w; sh[b].y += L[1] * basis[b] * w; sh[b].z += L[2] * basis[b] * w; }
  }
  // Spread over the half of the sky each surface faces: 1, 2/3 and 1/4 for the three orders.
  const k = sh.map((c, b) => { c.multiplyScalar(((4 * Math.PI) / total) * (b === 0 ? 1 : b < 4 ? 2 / 3 : 1 / 4) * [0.282095, 0.488603, 0.488603, 0.488603, 1.092548, 1.092548, 0.315392, 1.092548, 0.546274][b]); return vec3(c.x, c.y, c.z); });
  const n: any = normalWorld, { x, y, z } = n;
  return k[0].add(k[1].mul(y)).add(k[2].mul(z)).add(k[3].mul(x)).add(k[4].mul(x.mul(y))).add(k[5].mul(y.mul(z))).add(k[6].mul(z.mul(z).mul(3).sub(1))).add(k[7].mul(x.mul(z))).add(k[8].mul(x.mul(x).sub(y.mul(y)))).max(vec3(0));
}
