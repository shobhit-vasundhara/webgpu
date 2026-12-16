// Runs in a headless browser: renders photoscanned plants from eight directions into colour and normal atlases.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const r = new THREE.WebGLRenderer({ alpha: true, antialias: false, preserveDrawingBuffer: true });
r.outputColorSpace = THREE.LinearSRGBColorSpace;
document.body.append(r.domElement);

(window as any).bake = async (id: string, index: number, cell: number, views: number, depth = false, from = '/assets-src/raw/models/', leaves?: string) => {
  const gltf = await new GLTFLoader().loadAsync(`${from}${id}/model.gltf`);
  const roots = gltf.scene.children;
  if (index >= roots.length) return null;
  const obj = roots[index];
  obj.position.set(0, 0, 0);
  const scene = new THREE.Scene(); scene.add(obj);
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj, true);
  const mode = { value: 0 }, mask = leaves ? await new THREE.TextureLoader().loadAsync(leaves) : null; if (mask) { mask.flipY = false; mask.wrapS = mask.wrapT = THREE.RepeatWrapping; mask.anisotropy = 8; }
  obj.traverse((o) => {
    const m = o as THREE.Mesh; if (!m.isMesh) return;
    const s = m.material as THREE.MeshStandardMaterial;
    if (s.map) { s.map.anisotropy = 8; s.map.colorSpace = THREE.NoColorSpace; s.map.needsUpdate = true; }
    const cut = s.alphaTest > 0 || s.transparent || s.alphaMap;
    m.material = new THREE.ShaderMaterial({
      side: THREE.DoubleSide, uniforms: { map: { value: s.map }, mask: { value: mask }, masked: { value: mask && cut ? 1 : 0 }, mode, cut: { value: cut ? 0.4 : 0 }, mid: { value: new THREE.Vector3(0, box.max.y * 0.58, 0) }, size: { value: new THREE.Vector3(box.max.x * 0.8, box.max.y * 0.42, box.max.z * 0.8) }, depth: { value: depth ? 1 : 0 }, tint: { value: s.color } },
      vertexShader: 'varying vec2 u;varying vec3 n,w;void main(){u=uv;w=(modelMatrix*vec4(position,1.)).xyz;n=normalize(normalMatrix*normal);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `varying vec2 u;varying vec3 n,w;uniform vec3 mid,size;uniform float depth;uniform sampler2D map,mask;uniform float masked;uniform float mode,cut;
        void main(){vec4 c=texture2D(map,u);if(masked>.5)c.a=texture2D(mask,u).r;if(c.a<cut)discard;vec3 k=normalize(n)*(gl_FrontFacing?1.:-1.);
        float in_=smoothstep(.25,1.05,length((w-mid)/size))*smoothstep(-1.3,.7,(w.y-mid.y)/size.y);if(depth>.5)c.rgb*=mix(.55,1.25,in_);
        gl_FragColor=vec4(mode<.5?c.rgb:k*.5+.5,1.);}`,
    });
  });
  let radius = 0; const c = new THREE.Vector3(); box.getCenter(c);
  radius = Math.max(box.max.x, -box.min.x, box.max.z, -box.min.z) * 1.02;
  const height = box.max.y * 1.02, aspect = (2 * radius) / height;
  const SS = Math.min(4, Math.floor(8192 / (cell / aspect))), cols = Math.min(views, 4), rows = Math.ceil(views / cols);
  const cw = cell, ch = Math.max(64, Math.round(cell / aspect / 4) * 4);
  const cam = new THREE.OrthographicCamera(-radius, radius, height, 0, 0.1, 200);
  r.setSize(cw * SS, ch * SS, false);
  const out: string[] = [];
  for (mode.value = 0; mode.value < 2; mode.value++) {
    const cv = new OffscreenCanvas(cw * cols, ch * rows), g = cv.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    for (let v = 0; v < views; v++) {
      const a = (v / views) * Math.PI * 2;
      cam.position.set(Math.sin(a) * 100, 0, Math.cos(a) * 100); cam.lookAt(0, 0, 0);
      r.setClearColor(0, 0); r.clear(); r.render(scene, cam);
      const half = new OffscreenCanvas(cw * 2, ch * 2), hg = half.getContext('2d')!;
      hg.imageSmoothingQuality = 'high'; hg.drawImage(r.domElement, 0, 0, cw * 2, ch * 2);
      g.drawImage(half, (v % cols) * cw, ((v / cols) | 0) * ch, cw, ch);
    }
    const b = await cv.convertToBlob({ type: 'image/png' });
    out.push(await new Promise((res) => { const f = new FileReader(); f.onload = () => res(f.result as string); f.readAsDataURL(b); }));
  }
  scene.remove(obj);
  return { radius, height, cols, rows, views, w: cw * cols, h: ch * rows, images: out, name: obj.name };
};
(window as any).ready = true;
