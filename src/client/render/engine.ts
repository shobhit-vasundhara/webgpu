import * as THREE from 'three/webgpu';
import { pass, uniform, vec2, vec3, vec4, float, screenUV, smoothstep, mix, min, max, rtt, Loop, Fn, interleavedGradientNoise, screenCoordinate, renderOutput, screenSize } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { gaussianBlur } from 'three/addons/tsl/display/GaussianBlurNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { extras } from './extras';
import { oneUpload } from './uploads';
import './matte';
import { activate, ladder, QUALITY, type Quality, type QualityName } from './quality';

/** Owns the renderer, and the post-processing chain. Knows nothing about the game. */
export class Engine {
  readonly renderer: THREE.WebGPURenderer;
  readonly camera = new THREE.PerspectiveCamera(62, 1, 0.15, 6000);
  quality: Quality;
  backend: 'WebGPU' | 'WebGL 2' = 'WebGL 2';
  /** Graphics hardware name as far as the browser reveals it. */
  gpu = '';
  auto = true;
  /** Share of the tier's resolution that Auto settled on, for hardware too slow for the lightest tier. Set between races only. */
  scale = 1;
  /** Screen effects driven by the game each frame. */
  readonly fx = { speedBlur: uniform(0), nitro: uniform(0), vignette: uniform(0.22), fade: uniform(0), flash: uniform(0), grey: uniform(0) };
  private pipeline?: THREE.RenderPipeline;
  private built?: THREE.Scene;
  private main?: ReturnType<typeof pass>;
  private nodes: { dispose(): void }[] = [];

  constructor(readonly canvas: HTMLCanvasElement, quality: QualityName, forceWebGL: boolean) {
    this.quality = QUALITY[quality]; activate(this.quality);
    this.renderer = new THREE.WebGPURenderer({ canvas, antialias: false, forceWebGL, powerPreference: 'high-performance', trackTimestamp: new URLSearchParams(location.search).has('gputime') });
  }

  async init() {
    await this.renderer.init();
    const b = this.renderer.backend as unknown as { isWebGPUBackend?: boolean };
    this.backend = b.isWebGPUBackend ? 'WebGPU' : 'WebGL 2';
    this.gpu = this.identify();
    if (!b.isWebGPUBackend) oneUpload(this.renderer);
    this.renderer.toneMapping = extras.on?.tone ?? THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.info.autoReset = false;
    for (const l of extras.on?.layers ?? []) this.camera.layers.enable(l);
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  setQuality(name: QualityName) {
    this.quality = QUALITY[name]; activate(this.quality);
    this.late = 0; this.ema = 16; this.built = undefined;
    this.resize();
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    // WebGL pays about twice as much per pixel, so there each tier has a fixed number of them below Ultra.
    const { pixels, pixelRatio } = this.quality, fixed = pixels && this.backend !== 'WebGPU';
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, fixed ? Math.sqrt((pixels * 1e6) / (w * h)) : pixelRatio) * (this.auto ? this.scale : 1));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private build(scene: THREE.Scene) {
    this.pipeline?.dispose();
    // The pipeline does not own its passes: release their render targets too.
    for (const n of this.nodes.splice(0)) n.dispose();
    const q = this.quality, { speedBlur, nitro, vignette, fade, flash } = this.fx;
    // WebGL (Windows runs it through Direct3D 11) pays heavily for 4x MSAA on a half-float target: Medium there uses
    // the FXAA pass below instead. Decided per pipeline build, so a race never changes it mid-way.
    const samples = this.backend !== 'WebGPU' && q.name === 'medium' ? 0 : q.samples;
    const scenePass = pass(scene, this.camera, { samples });
    // Nothing reads this pass's depth, and Direct3D 11 resolves multisampled depth with an extra full-screen draw.
    scenePass.renderTarget.resolveDepthBuffer = false;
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
          // Level 0 is stated because Direct3D unrolls loops around reads that must work out their own level.
          sum.addAssign((tex.sample(screenUV.sub(d.mul(amount).mul(t))) as any).level(0).rgb);
        });
        return vec4(sum.div(8), 1);
      })();
    }
    if (q.ao) {
      // A half-resolution depth pass keeps ambient occlusion independent of MSAA.
      const depth = pass(scene, this.camera, { samples: 0 }); depth.setResolutionScale(0.5); if (extras.on) depth.setLayers(new THREE.Layers());
      const occlusion = ao(depth.getTextureNode('depth'), null as any, this.camera); occlusion.radius.value = 0.9; occlusion.resolutionScale = 1; this.nodes.push(depth, occlusion);
      const near = smoothstep(90, 30, depth.getViewZNode().negate());
      // The raw result is grainy. Average 5 x 5 neighbours on the same surface; 1 - depth is proportional to 1 / distance.
      const raw = occlusion.getTextureNode() as any, zed = depth.getTextureNode('depth') as any;
      const clean = Fn(() => {
        const here = float(1).sub(zed.sample(screenUV).r).max(1e-7).toVar(), texel = vec2(2).div(screenSize).toVar(), sum = float(0).toVar(), weight = float(0).toVar();
        Loop(25, ({ i }: any) => {
          const at = screenUV.add(vec2(float(i.mod(5)).sub(2), float(i.div(5)).sub(2)).mul(texel));
          const w = smoothstep(0.04, 0, float(1).sub(zed.sample(at).level(0).r).div(here).sub(1).abs()).add(0.0001);
          sum.addAssign(raw.sample(at).level(0).r.mul(w)); weight.addAssign(w);
        });
        return sum.div(weight);
      })();
      color = vec4(color.rgb.mul(mix(float(1), clean, near.mul(0.75))), 1);
    }
    if (q.bloom === 'simple') {
      const bright = tex.rgb.mul(smoothstep(1.6, 2.6, tex.rgb.dot(vec3(0.2126, 0.7152, 0.0722)))).min(vec3(12));
      // Drawn at half size, which averages the picture evenly, then blurred at a quarter. Given the bare colour, the blur
      // would make a full-size picture of its own and never free it: tens of megabytes with every track change.
      const source = rtt(vec4(bright, 1), null, null, { resolutionScale: 0.5, depthBuffer: false } as any);
      const glow: any = gaussianBlur(source as any, null as any, 6, { resolutionScale: 0.5 }); this.nodes.push(source, glow);
      color = color.add(glow.rgb.mul(0.16));
    } else if (q.bloom) {
      const b = bloom(tex, 0.14, 0.4, 2);
      this.nodes.push(b); color = color.add(b);
    }
    const r = screenUV.sub(0.5).length();
    color = color.rgb.mul(float(1).sub(smoothstep(0.35, 0.95, r).mul(vignette.add(nitro.mul(0.12)))));
    color = color.add(vec3(0.05, 0.16, 0.5).mul(nitro).mul(smoothstep(0.5, 0.95, r)).mul(0.16));
    color = mix(color, vec3(1.0), flash.mul(0.6)).mul(float(1).sub(fade));
    // Gentle film grade after tone mapping: warm highlights, cool shadows, a little contrast. Colour is held back like a
    // photograph's, most of all where it is strongest: full-strength greens, blues and reds are what reads as a cartoon.
    const out: any = renderOutput(vec4(color, 1));
    const film = out.rgb.clamp(0, 1), curved: any = mix(film, film.mul(film).mul(film.mul(-2).add(3)), 0.06).toVar();
    const lum = curved.dot(vec3(0.2126, 0.7152, 0.0722));
    const vivid = max(curved.r, max(curved.g, curved.b)).sub(min(curved.r, min(curved.g, curved.b)));
    const sat = mix(vec3(lum), curved, mix(float(1), float(0.74), vivid));
    const toned = mix(sat.mul(vec3(0.97, 1.0, 1.05)), sat.mul(vec3(1.035, 1.0, 0.955)), smoothstep(0.15, 0.75, lum));
    const final: any = extras.on ? extras.on.grade(out.rgb) : toned;
    const shown = mix(final, vec3(final.dot(vec3(0.2126, 0.7152, 0.0722))), this.fx.grey);
    let last: any = vec4(shown, 1);
    // Edge smoothing reads the finished picture. Eight bits are what the screen gets anyway, at half the memory traffic.
    if (!samples) { const flat = rtt(last, null, null, { type: THREE.UnsignedByteType, depthBuffer: false }), smooth: any = fxaa(flat as any); this.nodes.push(flat, smooth); last = smooth; }
    this.pipeline = new THREE.RenderPipeline(this.renderer, last);
    this.pipeline.outputColorTransform = false;
    this.built = scene;
  }

  /** Skipped while shaders compile, because that borrows the renderer's state across frames. */
  render(scene: THREE.Scene) { if (!this.warming) this.draw(scene); }
  private warming = false;
  private draw(scene: THREE.Scene) {
    if (this.built !== scene) this.build(scene);
    this.renderer.info.reset();
    extras.on?.before(this.renderer, scene);
    this.pipeline!.render();
  }

  private job: Promise<unknown> = Promise.resolve();
  /** Compiles newly added objects while the last picture stays on screen. */
  prepare(scene: THREE.Scene) {
    const run = async () => { if (this.built !== scene || this.warming) return; this.warming = true; try { await this.main!.compileAsync(this.renderer); } finally { this.warming = false; } };
    return (this.job = this.job.then(run, run));
  }

  /** Compiles every pipeline up front, so the first lap does not stutter. */
  async warm(scene: THREE.Scene) {
    await this.job.catch(() => undefined);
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
    // The pipeline used while warming is left in a state WebGPU rejects (its scene texture bound while being drawn into),
    // so every race frame failed validation until the next rebuild. Start the race on a fresh one; shaders stay cached.
    this.built = undefined;
  }

  private identify() {
    const b = this.renderer.backend as unknown as { device?: { adapterInfo?: GPUAdapterInfo }; gl?: WebGL2RenderingContext }, i = b.device?.adapterInfo;
    if (i) return `${i.vendor} ${i.architecture} ${i.description}`.trim().toLowerCase();
    const gl = b.gl; if (!gl) return '';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)).toLowerCase();
  }

  /** Integrated graphics by name: Intel UHD/Iris, AMD "Radeon Graphics" APUs. Not Intel Arc or discrete Radeons. */
  static integrated(g: string) { return (/intel/.test(g) && !/\barc\b/.test(g)) || /radeon\(tm\) graphics|radeon graphics|vega \d+ graphics|radeon \d{3}m\b/.test(g); }
  /** Software rendering: the browser has no GPU access at all (hardware acceleration off, or a blocklisted driver). */
  get software() { return /swiftshader|llvmpipe|basic render|software/.test(this.gpu); }
  /** Starting tier from the hardware name. A measurement then corrects it downward. */
  guess(): QualityName {
    const t = this.rate();
    return ladder.names.includes(t) ? t : ladder.names[t === 'high' ? 2 : t === 'medium' ? 1 : 0];
  }
  private rate(): QualityName {
    const g = this.gpu, gpu = this.backend === 'WebGPU';
    if (/swiftshader|llvmpipe|basic render|software/.test(g)) return 'lite';
    if (/intel/.test(g)) return /\barc\b|xe-hpg|xe-2|xe-3/.test(g) ? 'medium' : /iris.*xe|gen-12/.test(g) && navigator.hardwareConcurrency > 4 ? 'low' : 'lite';
    // Old Radeons in Macs: one was measured at 14 frames a second on Medium. Measuring raises it if a card can do more.
    if (/polaris/.test(g) && !gpu) return 'low';
    if (/mali|adreno|qualcomm|powervr|img-/.test(g) || navigator.hardwareConcurrency <= 4) return 'low';
    // AMD integrated graphics (Ryzen APUs) share memory bandwidth with the CPU, like Intel's.
    if (Engine.integrated(g) && /amd|radeon|ati/.test(g)) return 'low';
    if (matchMedia('(pointer:coarse)').matches) return 'medium';
    return gpu && /apple|nvidia|geforce|amd|radeon/.test(g) ? 'high' : 'medium';
  }

  /** Milliseconds per finished frame: the median, waiting for the GPU rather than the display. */
  async measure(scene: THREE.Scene, frames = 15, settle = 0) {
    const b = this.renderer.backend as unknown as { device?: GPUDevice; gl?: WebGL2RenderingContext }, frame = (this.renderer as any)._nodes?.nodeFrame;
    const wait = async () => { if (b.device) await b.device.queue.onSubmittedWorkDone(); else b.gl?.readPixels(0, 0, 1, 1, b.gl.RGBA, b.gl.UNSIGNED_BYTE, new Uint8Array(4)); };
    // Into a picture of its own, as drawing to the page can wait for the display.
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2()), off = new THREE.RenderTarget(size.x, size.y, { depthBuffer: false }), before = this.renderer.getRenderTarget();
    // Passes render once per node frame, so each draw needs a new one.
    const draw = () => { frame?.update(); this.renderer.setRenderTarget(off); try { this.draw(scene); } finally { this.renderer.setRenderTarget(before); } };
    // Drivers finish compiling on first use, above all on Windows, so the first frames say nothing about the hardware.
    const from = performance.now(); do { draw(); await wait(); } while (performance.now() - from < settle);
    const times: number[] = [];
    // Several frames for each wait. The word that the GPU is done can come in steps of one display refresh: timed singly,
    // every frame of a fast machine read about 16 ms, and it was sent down to the light tiers on its first visit.
    const batch = frames < 6 ? 1 : 5;
    for (let i = 0; i < frames; i += batch) { const t = performance.now(); for (let k = 0; k < batch; k++) draw(); await wait(); times.push((performance.now() - t) / batch); }
    off.dispose();
    return times.sort((a, b) => a - b)[times.length >> 1];
  }

  /** Times the picture as it is and with one part changed at a time, to find what a slow machine is slow at. */
  async costs(scene: THREE.Scene, step: (what: string) => void) {
    const before = this.quality, scale = this.scale, auto = this.auto, out: Record<string, number> = {};
    const use = (q: Quality) => { this.quality = q; this.built = undefined; this.resize(); };
    const time = async (what: string) => { step(what); await new Promise((r) => setTimeout(r, 30)); out[what] = +(await this.measure(scene, 10, 250)).toFixed(1); };
    const base = this.quality;
    try {
      use(base); await time('as is');
      use({ ...base, bloom: false }); await time('no glow'); use(base);
      this.auto = true; this.scale = 0.5; this.resize(); await time('quarter of the pixels'); this.scale = scale; this.auto = auto; this.resize();
      const lights: THREE.Object3D[] = []; scene.traverse((o) => { if ((o as THREE.DirectionalLight).isDirectionalLight && o.castShadow) lights.push(o); });
      const maps = lights.map((l) => (l as THREE.DirectionalLight).shadow);
      // The map is kept but not redrawn: this is the cost of drawing into it.
      for (const m of maps) m.autoUpdate = false; await time('shadow map not redrawn'); for (const m of maps) m.autoUpdate = true;
      const parts = scene.children.filter((o) => o.visible && !(o as THREE.Light).isLight);
      for (const [i, o] of parts.entries()) { o.visible = false; await time(`without ${i} ${o.name || o.type} ${((o as THREE.Mesh).material as THREE.Material | undefined)?.name ?? ''}`.trim()); o.visible = true; }
      for (const o of parts) o.visible = false; await time('empty scene'); for (const o of parts) o.visible = true;
    } finally { this.scale = scale; this.auto = auto; use(before); }
    return out;
  }

  private late = 0; private ema = 16;
  /** Recent frame time, ms, smoothed. */
  get pace() { return this.ema; }
  /** True once when frames have stayed well behind for several seconds, so the next race should use a lighter tier. The
   *  running race is never touched: changing resolution mid-race blurred the picture and stalled while every render
   *  target was rebuilt. */
  struggling(frameMs: number, budget = 1000 / 60): boolean {
    if (frameMs > 1000) return false; // longer gaps are hidden tabs, not slow frames
    this.ema += (Math.min(frameMs, 250) - this.ema) * Math.min(0.3, frameMs / 250);
    this.late = this.ema > budget * 1.38 ? this.late + frameMs : 0;
    if (this.late < 6000) return false;
    this.late = -1e9; return true;
  }
}
