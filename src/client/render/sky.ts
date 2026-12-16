import * as THREE from 'three/webgpu';
import { texture, positionWorld, cameraPosition, vec2, vec3, float, atan, asin, mix, smoothstep, pow } from 'three/tsl';
import type { Assets, SkyMeta } from './assets';
import { extras } from './extras';

export interface SkyOptions { id: string; azimuth: number; gain: number; ground: number; haze: number; hazeAmount: number; hazeTop?: number; max?: number }
export interface Sky { mesh: THREE.Mesh; env: THREE.Texture; sunDir: THREE.Vector3; dispose(): void }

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
  return { mesh, env: rt.texture, sunDir, dispose() { rt.dispose(); gen.dispose(); geo.dispose(); } };
}
