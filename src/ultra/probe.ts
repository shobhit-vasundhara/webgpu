import * as THREE from 'three/webgpu';
import type { SceneContext } from '../client/render/extras';
import { REFLECTED } from './layers';

const LAYER = REFLECTED, SIZE = 256;
const target = new THREE.CubeRenderTarget(SIZE, { type: THREE.HalfFloatType, generateMipmaps: false, depthBuffer: true });
target.texture.minFilter = THREE.LinearFilter;
/** What surrounds the player's car, as a cube picture. One for the page: materials outlive scenes. */
export const surroundings = target.texture;

/** Keeps that picture live: the real trees, barriers, buildings and tunnel walls slide along the bodywork. Two of the six
 *  sides are redrawn each frame, so it lags by three frames, which cannot be seen at speed. */
export class Probe {
  private cube = new THREE.CubeCamera(0.4, 900, target); private face = -1; private ready = false; private tick = 0; private floor?: THREE.Mesh;
  /** `rest`: redraw a single side only every so many frames, 0 for two sides every frame. */
  constructor(private c: SceneContext, private rest = 0) {
    for (const cam of this.cube.children) cam.layers.set(LAYER);
    const twins: [THREE.Object3D, THREE.Mesh][] = [];
    c.scene.traverse((o) => {
      const m = o as THREE.Mesh; if ((!m.isMesh && !(o as THREE.Light).isLight) || m.userData.unprobed) return;
      const whole = m.parent?.userData.reflection;
      if (whole) { const twin = new THREE.Mesh(m.geometry, whole); twin.layers.set(LAYER); twin.matrixAutoUpdate = false; twin.userData.unprobed = true; twins.push([m.parent!, twin]); return; }
      // The wet street draws a mirror image of its own for every camera, so a plain floor stands in for it here.
      if (m.isMesh && c.mirrored && m.geometry.getAttribute('road')) return;
      o.layers.enable(LAYER);
    });
    for (const [parent, twin] of twins) parent.add(twin);
    if (c.mirrored) {
      this.floor = new THREE.Mesh(new THREE.CircleGeometry(400, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicNodeMaterial({ color: c.night ? 0x2c2a28 : 0x4a4a4a }));
      this.floor.layers.set(LAYER); this.floor.frustumCulled = false; c.scene.add(this.floor);
    }
  }
  follow(p: THREE.Vector3) {
    this.cube.position.set(p.x, p.y + 0.75, p.z); this.cube.updateMatrixWorld(true);
    if (this.floor) this.floor.position.set(p.x, p.y - 0.5, p.z);
  }
  render(renderer: THREE.WebGPURenderer) {
    if (this.cube.coordinateSystem !== renderer.coordinateSystem) { this.cube.coordinateSystem = renderer.coordinateSystem; this.cube.updateCoordinateSystem(); this.cube.updateMatrixWorld(true); }
    if (this.ready && this.rest && ++this.tick % this.rest) return;
    const { scene } = this.c, was = renderer.getRenderTarget(), face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
    // Shadows already drawn are reused: a fresh set for each side would cost more than the rest of the frame.
    const held: [THREE.LightShadow, boolean, boolean][] = [];
    const hold = (s: THREE.LightShadow) => { held.push([s, s.autoUpdate, s.needsUpdate]); s.autoUpdate = false; s.needsUpdate = false; };
    scene.traverse((o) => { const l = o as THREE.DirectionalLight; if (l.isLight && l.shadow) { hold(l.shadow); for (const n of (l.shadow as any).shadowNode?._shadowNodes ?? []) hold(n.shadow); } });
    const sides = !this.ready ? 6 : this.rest ? 1 : 2; this.ready = true;
    for (let i = 0; i < sides; i++) {
      this.face = (this.face + 1) % 6;
      renderer.setRenderTarget(target, this.face); renderer.render(scene, this.cube.children[this.face] as THREE.PerspectiveCamera);
    }
    renderer.setRenderTarget(was, face, mip);
    for (const [s, a, n] of held) { s.autoUpdate = a; s.needsUpdate = n; }
  }
  dispose() { this.floor?.geometry.dispose(); (this.floor?.material as THREE.Material | undefined)?.dispose(); this.floor?.removeFromParent(); }
}
