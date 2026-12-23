import * as THREE from 'three/webgpu';
import { diffuseColor, float, materialEnvIntensity, normalView, positionViewDirection, roughness, vec3 } from 'three/tsl';
import { detail } from './quality';

/** Plain diffuse light for scenery on the light tiers. The physical model works out reflections for every pixel, and on
 *  ground, rock, leaves and walls nobody sees them: on weak graphics, where shading pixels is most of the frame, that was
 *  the largest single cost. Materials with `userData.sheen` (the road) keep a simple highlight from the sun. */
class Matte extends (THREE as any).LightingModel {
  constructor(private sheen: boolean) { super(); }
  direct({ lightDirection, lightColor, reflectedLight }: any) {
    const n: any = normalView, light = n.dot(lightDirection).clamp().mul(lightColor);
    reflectedLight.directDiffuse.addAssign(light.mul((diffuseColor as any).rgb).mul(1 / Math.PI));
    if (!this.sheen) return;
    const h = n.dot(lightDirection.add(positionViewDirection).normalize()).clamp(), v = float(1).sub((positionViewDirection as any).dot(n).clamp());
    // Blinn's highlight, as wide as the roughness makes it and stronger at a shallow angle.
    const a: any = (roughness as any).mul(roughness).max(0.02), power = float(2).div(a.mul(a)).sub(2).max(1).toVar();
    reflectedLight.directSpecular.addAssign(light.mul(h.pow(power)).mul(power.add(2)).mul(v.pow(5).mul(0.5).add(0.04)).mul(1 / (8 * Math.PI)));
  }
  indirect(builder: any) {
    const { ambientOcclusion, irradiance, reflectedLight } = builder.context, sky = builder.environmentNode;
    const ambient = sky ? vec3(sky).mul(materialEnvIntensity) : vec3(0);
    reflectedLight.indirectDiffuse.addAssign(ambient.add(irradiance.mul(1 / Math.PI)).mul((diffuseColor as any).rgb).mul(ambientOcclusion));
  }
}

/** Cars and the sea mirror the sky (`envMap`), and glass fronts set their own metalness: those stay physical. */
const matte = (m: any) => detail.lite && !m.envMap && !m.envNode && !m.metalnessNode && !m.isMeshPhysicalNodeMaterial;
const P = THREE.MeshStandardNodeMaterial.prototype as any, model = P.setupLightingModel, env = P.setupEnvironment, variants = P.setupVariants;
P.setupLightingModel = function (b: unknown) { return matte(this) ? new Matte(!!this.userData.sheen) : model.call(this, b); };
P.setupEnvironment = function (b: unknown) { return matte(this) ? null : env.call(this, b); };
P.setupVariants = function (b: unknown) { if (!matte(this) || this.userData.sheen) return variants.call(this, b); };
