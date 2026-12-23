import * as THREE from 'three/webgpu';
import { abs, float, max, mix, smoothstep } from 'three/tsl';

/** A single sun shadow map whose edges fade out instead of stopping on a hard line. The map follows the camera, so
 *  that line used to sweep across the road a little way ahead of the car. Shadows thin out over the outer `edge` share
 *  of the map. */
export class FadeShadowNode extends (THREE as any).ShadowNode {
  constructor(light: THREE.DirectionalLight, private edge = 0.22) { super(light, light.shadow); }
  setupShadowFilter(builder: unknown, inputs: { shadowCoord: any }) {
    const shadow = super.setupShadowFilter(builder, inputs), c = inputs.shadowCoord;
    const out = max(abs(c.x.sub(0.5)), abs(c.y.sub(0.5))).mul(2);
    return mix(shadow, float(1), smoothstep(1 - this.edge, 0.98, out));
  }
}
