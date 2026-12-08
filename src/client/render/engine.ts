import * as THREE from 'three/webgpu';
import { pass, uniform, vec2, vec3, vec4, float, screenUV, smoothstep, mix, Loop, Fn, interleavedGradientNoise, screenCoordinate, renderOutput } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { QUALITY, type Quality, type QualityName } from './quality';

/** Owns the renderer, the post-processing chain and adaptive resolution. Knows nothing about the game. */
export class Engine {
  readonly renderer: THREE.WebGPURenderer;
  readonly camera = new THREE.PerspectiveCamera(62, 1, 0.15, 6000);
  quality: Quality;
  backend: 'WebGPU' | 'WebGL 2' = 'WebGL 2';
  scale = 1;
  auto = true;
  /** Screen effects driven by the game each frame. */
  readonly fx = { speedBlur: uniform(0), nitro: uniform(0), vignette: uniform(0.22), fade: uniform(0), flash: uniform(0) };
  private pipeline?: THREE.RenderPipeline;
  private built?: THREE.Scene;
  private main?: ReturnType<typeof pass>;
  private nodes: { dispose(): void }[] = [];
  private slow = 0; private fast = 0; private ema = 16;

  constructor(readonly canvas: HTMLCanvasElement, quality: QualityName, forceWebGL: boolean) {
    this.quality = QUALITY[quality];
    this.renderer = new THREE.WebGPURenderer({ canvas, antialias: false, forceWebGL, powerPreference: 'high-performance', trackTimestamp: new URLSearchParams(location.search).has('gputime') });
  }

  async init() {
    await this.renderer.init();
    const b = this.renderer.backend as unknown as { isWebGPUBackend?: boolean };
    this.backend = b.isWebGPUBackend ? 'WebGPU' : 'WebGL 2';
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.info.autoReset = false;
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  setQuality(name: QualityName) {
    this.quality = QUALITY[name];
    this.scale = 1; this.built = undefined;
    this.resize();
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.quality.pixelRatio) * this.scale);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private build(scene: THREE.Scene) {
    this.pipeline?.dispose();
    // The pipeline does not own its passes: release their render targets too.
    for (const n of this.nodes.splice(0)) n.dispose();
    const q = this.quality, { speedBlur, nitro, vignette, fade, flash } = this.fx;
    const scenePass = pass(scene, this.camera, { samples: q.samples });
    this.nodes.push(scenePass); this.main = scenePass;
    const tex = scenePass.getTextureNode();
    let color: any = tex;
    if (q.blur) {
      // Radial blur that grows toward the screen edge, so the car and the road ahead stay sharp.
      color = Fn(() => {
        const c = vec2(0.5, 0.46), d = screenUV.sub(c).toVar();
        const amount = smoothstep(0.22, 0.85, d.length().mul(1.25)).mul(speedBlur).mul(0.075).toVar();
        const jitter = interleavedGradientNoise(screenCoordinate.xy);
        const sum = vec3(0).toVar();
        Loop(8, ({ i }: any) => {
          const t = float(i).add(jitter).div(8);
          sum.addAssign(tex.sample(screenUV.sub(d.mul(amount).mul(t))).rgb);
        });
        return vec4(sum.div(8), 1);
      })();
    }
    if (q.ao) {
      // A half-resolution depth pass keeps ambient occlusion independent of MSAA.
      const depth = pass(scene, this.camera, { samples: 0 }); depth.setResolutionScale(0.5);
      const occlusion = ao(depth.getTextureNode('depth'), null as any, this.camera); occlusion.radius.value = 0.9; occlusion.resolutionScale = 1; this.nodes.push(depth, occlusion);
      const near = smoothstep(90, 30, depth.getViewZNode().negate());
      color = vec4(color.rgb.mul(mix(float(1), (occlusion.getTextureNode() as any).r, near.mul(0.75))), 1);
    }
    if (q.bloom) {
      const b = bloom(tex, 0.28, 0.55, 1.15);
      this.nodes.push(b); color = color.add(b);
    }
    const r = screenUV.sub(0.5).length();
    color = color.rgb.mul(float(1).sub(smoothstep(0.35, 0.95, r).mul(vignette.add(nitro.mul(0.12)))));
    color = color.add(vec3(0.05, 0.16, 0.5).mul(nitro).mul(smoothstep(0.5, 0.95, r)).mul(0.16));
    color = mix(color, vec3(1.0), flash.mul(0.6)).mul(float(1).sub(fade));
    // Gentle film grade after tone mapping: warm highlights, cool shadows, a little contrast.
    const out: any = renderOutput(vec4(color, 1));
    const lum = out.rgb.dot(vec3(0.2126, 0.7152, 0.0722));
    const sat = mix(vec3(lum), out.rgb, 1.1);
    const toned = mix(sat.mul(vec3(0.97, 1.0, 1.05)), sat.mul(vec3(1.035, 1.0, 0.955)), smoothstep(0.15, 0.75, lum));
    this.pipeline = new THREE.RenderPipeline(this.renderer, q.samples ? vec4(toned, 1) : (fxaa(vec4(toned, 1)) as any));
    this.pipeline.outputColorTransform = false;
    this.built = scene;
  }

  /** Skipped while shaders compile, because that borrows the renderer's state across frames. */
  render(scene: THREE.Scene) { if (!this.warming) this.draw(scene); }
  private warming = false;
  private draw(scene: THREE.Scene) {
    if (this.built !== scene) this.build(scene);
    this.renderer.info.reset();
    this.pipeline!.render();
  }

  /** Compiles every pipeline up front, so the first lap does not stutter. */
  async warm(scene: THREE.Scene) {
    this.warming = true;
    const culled: THREE.Object3D[] = [];
    // Distant detail levels, flames and other hidden parts too: they must not compile when first seen.
    const hidden: THREE.Object3D[] = [], lods: THREE.LOD[] = [];
    scene.traverse((o) => {
      if (o.frustumCulled) { o.frustumCulled = false; culled.push(o); }
      if (!o.visible) { o.visible = true; hidden.push(o); }
      if ((o as THREE.LOD).isLOD) { (o as THREE.LOD).autoUpdate = false; lods.push(o as THREE.LOD); }
    });
    try {
      // Build the main pass in parallel first: browsers without a shader cache hit compile serially otherwise.
      if (this.built !== scene) this.build(scene);
      await this.main!.compileAsync(this.renderer);
      this.draw(scene);
      await new Promise((r) => setTimeout(r));
      this.draw(scene);
    } finally {
      for (const o of culled) o.frustumCulled = true;
      for (const o of hidden) o.visible = false;
      for (const l of lods) l.autoUpdate = true;
      this.warming = false;
    }
    const device = (this.renderer.backend as unknown as { device?: GPUDevice }).device;
    await device?.queue.onSubmittedWorkDone();
  }

  /** Lowers resolution when frames are consistently late, raises it again after a long calm stretch. */
  adapt(frameMs: number): boolean {
    if (!this.auto || frameMs > 250) return false;
    this.ema += (frameMs - this.ema) * 0.05;
    this.slow = this.ema > 18.5 ? this.slow + 1 : 0;
    this.fast = this.ema < 17.2 ? this.fast + 1 : 0;
    const before = this.scale;
    if (this.slow > 60) { this.scale = Math.max(this.quality.minScale, this.scale * 0.9); this.slow = 0; }
    if (this.fast > 900 && this.scale < 1) { this.scale = Math.min(1, this.scale * 1.06); this.fast = 0; }
    if (this.scale !== before) this.resize();
    return this.scale <= this.quality.minScale && this.ema > 22;
  }
}
