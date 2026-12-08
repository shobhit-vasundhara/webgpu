import { mx_noise_float, sin } from 'three/tsl';
import { detail } from './quality';

/** Gradient noise, or on weak GPUs two crossed sines: similar range, a fraction of the cost. Takes a vec2 or vec3. */
export const grain = (p: any): any => detail.lite ? sin(p.x.mul(1.7).add(p.y.mul(2.3))).mul(sin(p.y.mul(1.9).sub(p.x.mul(1.1)))).mul(0.5) : mx_noise_float(p);
