import * as THREE from 'three/webgpu';
import { attribute, texture, vec2, vec3, float, mix, smoothstep, fract, abs, step, positionWorld, normalMap, fwidth, max, positionView, uniform, min, normalWorldGeometry, cameraPosition } from 'three/tsl';
import { grain } from '../render/noise';
import { detail } from '../render/quality';
import type { Track } from '../../shared/track';
import type { PbrSet } from '../render/assets';
import { chunks, sweep } from './sweep';

/** 1 outdoors, dropping to a floor value deep inside tunnels. Drives ambient light on everything near the road. */
export function skyVisibility(track: Track) {
  // Night streets are lit by lamps rather than sky.
  const n = track.count, city = track.def.theme === 'city', a = new Float32Array(n).fill(city ? 0.5 : 1);
  for (let i = 0; i < n; i++) if (track.kindAt(i / n) === 'tunnel') {
    let e = 14;
    for (let k = 1; k < 14; k++) if (track.kindAt((i + k) / n) !== 'tunnel' || track.kindAt((i - k + n) / n) !== 'tunnel') { e = k; break; }
    a[i] = Math.max(0.06, (1 - e / 11) * (city ? 0.5 : 1));
  }
  return a;
}
export function withSky(g: THREE.BufferGeometry, track: Track, sky: Float32Array) {
  const road = g.getAttribute('road'), out = new Float32Array(road.count);
  for (let i = 0; i < road.count; i++) out[i] = sky[Math.round(road.getX(i) / track.step + track.count) % track.count];
  g.setAttribute('sky', new THREE.BufferAttribute(out, 1));
  return g;
}

/** Kerbs only where drivers use them: bends and their approaches. */
export function kerbMask(track: Track) {
  const n = track.count, m = new Float32Array(n), reach = 14;
  for (let i = 0; i < n; i++) for (let k = -reach; k <= reach; k++) if (Math.abs(track.curvature[(i + k + n) % n]) > 0.0052) { m[i] = 1; break; }
  return m;
}

export interface RoadOptions { asphalt: PbrSet; shoulder: PbrSet; tint: number; shoulderTint: number; reflection?: any; centreLine: number }

export function buildRoad(track: Track, sky: Float32Array, o: RoadOptions): THREE.Group {
  const group = new THREE.Group(), hw = track.def.halfWidth;
  const kerb = kerbMask(track);
  const asphalt = asphaltMaterial(track, o), shoulder = shoulderMaterial(o);
  for (const [a, b] of chunks([0, track.count])) {
    // Slightly past the kerb, split across so that banking interpolates well.
    const r = new THREE.Mesh(withSky(sweep(track, a, b, () => [[hw + 0.9, 0.0, hw + 0.9], [hw, 0.0, hw], [0, 0.0, 0], [-hw, 0.0, -hw], [-hw - 0.9, 0.0, -hw - 0.9]]), track, sky), asphalt);
    const rd = r.geometry.getAttribute('road'), kb = new Float32Array(rd.count);
    for (let i = 0; i < rd.count; i++) kb[i] = kerb[Math.round(rd.getX(i) / track.step) % track.count];
    r.geometry.setAttribute('kerb', new THREE.BufferAttribute(kb, 1));
    const edge = (s: number) => (i: number) => {
      const w = track.wall[i] + 0.5, p: [number, number, number][] = [[s * (hw + 0.88), -0.01, hw + 0.9], [s * w, -0.02, w], [s * (w + 1.6), -0.9, w + 1.8]];
      return s > 0 ? p.reverse() : p;
    };
    const l = new THREE.Mesh(withSky(sweep(track, a, b, edge(1)), track, sky), shoulder);
    const q = new THREE.Mesh(withSky(sweep(track, a, b, edge(-1)), track, sky), shoulder);
    for (const m of [r, l, q]) { m.receiveShadow = true; m.matrixAutoUpdate = false; group.add(m); }
  }
  return group;
}

/** Shortcut roads: narrower, unlined, and gravel or dirt unless paved. Drawn a touch under the main road so
 *  that the main road wins wherever the two overlap at a junction. */
export function buildPaths(track: Track, o: RoadOptions): THREE.Group {
  const group = new THREE.Group(), city = track.def.theme === 'city';
  for (const p of track.paths) {
    const paved = p.def.surface === 'paved', hw = p.halfWidth;
    const mat = pathMaterial(paved ? o.asphalt : o.shoulder, paved ? o.tint : o.shoulderTint, p.def.surface === 'dirt', hw, city);
    // Where it still runs on the main road (the lead-in at each end), tuck it under the asphalt.
    let hint = -1;
    const sink = Array.from({ length: p.count }, (_, i) => {
      const j = (hint = track.locate(p.px[i], p.pz[i], hint)), lat = Math.abs((p.px[i] - track.px[j]) * track.lx[j] + (p.pz[i] - track.pz[j]) * track.lz[j]);
      return 0.5 * Math.min(1, Math.max(0, (track.wall[j] + 1 - lat) / 3));
    });
    for (const [a, b] of chunks([0, p.count - 1])) {
      const g = sweep(p, a, b, (i) => { const w = p.wall[i] + 0.4, y = -0.04 - sink[i]; return [[w + 1.8, -0.95, w + 1.8], [w, y, w], [hw, y, hw], [0, y, 0], [-hw, y, -hw], [-w, y, -w], [-w - 1.8, -0.95, -w - 1.8]]; });
      g.setAttribute('sky', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count).fill(city ? 0.5 : 1), 1));
      const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.matrixAutoUpdate = false; group.add(m);
    }
  }
  return group;
}

function pathMaterial(set: PbrSet, tint: number, dirt: boolean, hw: number, city: boolean) {
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 4 });
  const r: any = attribute('road', 'vec2'), sky: any = attribute('sky', 'float'), uvw = vec2(r.y, r.x).mul(0.3);
  const patch = grain(positionWorld.xz.mul(0.3)).mul(0.5).add(0.5);
  // Two packed wheel ruts down the middle, loose stuff piled at the edges.
  const rut = smoothstep(0.9, 0.2, abs(abs(r.y).sub(hw * 0.38)));
  const edge = smoothstep(hw - 1.2, hw + 0.6, abs(r.y));
  const tone = dirt ? vec3(0.62, 0.48, 0.36) : vec3(1);
  let c: any = texture(set.diff, uvw).rgb.mul(vec3(...new THREE.Color(tint).toArray())).mul(tone).mul(patch.mul(0.4).add(0.75));
  c = c.mul(float(1).sub(rut.mul(0.22))).mul(float(1).add(edge.mul(0.12)));
  m.colorNode = c;
  m.roughnessNode = mix(float(0.92), float(0.8), rut);
  if (!detail.lite) m.normalNode = normalMap(texture(set.nor, uvw));
  m.aoNode = sky;
  if (city) m.emissiveNode = c.mul(vec3(1.0, 0.8, 0.6)).mul(0.35);
  return m;
}

const tunnelLight = (s: any, sky: any): any => {
  // Warm pools under ceiling lamps every 18 m.
  const d = abs(fract(s.div(18)).sub(0.5)).mul(18);
  return smoothstep(9, 0, d).mul(0.9).add(0.35).mul(float(1).sub(sky));
};
export { tunnelLight };

/** Pools under the street lamps, which alternate sides. Spacing matches streetLamps(). */
function streetLight(track: Track, s: any, lat: any): any {
  const gap = Math.round(42 / track.step) * track.step, t = s.sub(4 * track.step).div(gap), pool = (phase: number, side: number) => {
    const dx = fract(t.add(phase).div(2).add(0.5)).sub(0.5).mul(2 * gap), dy = lat.sub(side * (track.def.halfWidth - 0.5));
    return float(1).div(dx.mul(dx).add(dy.mul(dy)).div(70).add(1).pow(2));
  };
  return pool(0, 1).add(pool(1, -1));
}

function asphaltMaterial(track: Track, o: RoadOptions) {
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const r: any = attribute('road', 'vec2'), sky: any = attribute('sky', 'float');
  const s = r.x, lat = r.y, hw = track.def.halfWidth, uvw = vec2(lat, s).mul(0.22);
  const far = smoothstep(25, 140, positionView.z.negate());
  const base = mix(texture(o.asphalt.diff, uvw).rgb, texture(o.asphalt.diff, uvw.mul(0.17)).rgb, far.mul(0.6).add(0.2));
  const patch = grain(vec2(lat.mul(0.35), s.mul(0.028))).mul(0.5).add(0.5);
  // Darker, polished wheel tracks in each lane.
  const lane = abs(fract(lat.add(hw).div(hw)).sub(0.5)).mul(hw);
  const worn = smoothstep(1.0, 0.1, abs(lane.sub(1.05)));
  let color: any = base.mul(new THREE.Color(o.tint).toArray()[0]).mul(mix(float(0.82), float(1.14), patch)).mul(float(1).sub(worn.mul(0.2)));
  // Painted lines, anti-aliased analytically so that they stay crisp at any distance.
  const aa = max(fwidth(lat), 0.004), as = max(fwidth(s), 0.01);
  const band = (c: number, w: number) => smoothstep(aa.add(w), float(w).sub(aa), abs(lat.sub(c)));
  const period = float(12), dash = smoothstep(float(2.5).add(as), float(2.5).sub(as), abs(fract(s.div(period)).sub(0.5)).mul(period));
  const wearLine = smoothstep(0.18, 0.5, grain(vec2(lat.mul(5), s.mul(2.2))).mul(0.5).add(0.62));
  const lines = max(band(hw - 0.35, 0.09), band(-hw + 0.35, 0.09)).mul(0.95).toVar();
  const centre = band(0, 0.08).mul(dash);
  const paint = vec3(0.78, 0.77, 0.72);
  color = mix(color, paint, lines.mul(wearLine));
  color = mix(color, vec3(...new THREE.Color(o.centreLine).toArray()), centre.mul(wearLine));
  // Start / finish line and grid boxes.
  const ls = s.sub(track.length / 2).abs().sub(track.length / 2).abs(); // distance to the line, wrapped
  const check = step(0.5, fract(lat.div(1.5))).sub(step(0.5, fract(s.div(1.5)))).abs();
  color = mix(color, vec3(0.75).mul(check).add(0.02), smoothstep(1.52, 1.48, ls).mul(step(abs(lat), hw - 0.4)));
  // Kerbs.
  const overEdge = smoothstep(float(hw).sub(aa), aa.add(hw), abs(lat));
  const kerb = mix(vec3(0.5, 0.025, 0.02), vec3(0.72, 0.71, 0.68), smoothstep(float(0.5).sub(as.div(3)), as.div(3).add(0.5), abs(fract(s.div(3)).sub(0.5)).mul(2)));
  const hasKerb = step(0.5, attribute('kerb', 'float') as any);
  color = mix(color, kerb.mul(patch.mul(0.3).add(0.75)), overEdge.mul(hasKerb));

  const wet = uniform(track.def.wetness);
  const puddle = smoothstep(0.42, 0.7, grain(positionWorld.xz.mul(0.13)).mul(0.5).add(0.5)).mul(wet);
  const tunnelDry = track.def.theme === 'city' ? smoothstep(0.1, 0.4, sky) : sky;
  const w = min(wet.mul(0.55).add(puddle.mul(0.6)), 1).mul(tunnelDry);
  const final = color.mul(float(1).sub(w.mul(0.5)));
  m.colorNode = final;
  const arm = texture(o.asphalt.arm, uvw).rgb;
  m.roughnessNode = mix(mix(arm.g.mul(0.6).add(0.4), float(0.74), worn.mul(0.5).add(lines.mul(0.4))), float(0.06), w);
  m.aoNode = sky.mul(mix(arm.r, float(1), far));
  if (!detail.lite) m.normalNode = normalMap(texture(o.asphalt.nor, uvw), (vec2 as any)(float(1).sub(far).mul(float(1).sub(w.mul(0.85))).mul(0.9)));
  const city = track.def.theme === 'city', tunnel = tunnelLight(s, city ? smoothstep(0, 0.5, sky) : sky).mul(2.6);
  let glow: any = final.mul(city ? vec3(1.0, 0.8, 0.6).mul(tunnel.add(streetLight(track, s, lat).mul(2.4).add(0.2).mul(tunnelDry))) : vec3(1.0, 0.72, 0.42).mul(tunnel));
  if (o.reflection) {
    const ripple = vec2(grain(positionWorld.xz.mul(1.9)), grain(positionWorld.xz.mul(2.3).add(7))).mul(float(1).sub(puddle.mul(0.85)));
    // Wet asphalt smears reflections toward the viewer; standing water keeps them sharp.
    const base = o.reflection.uvNode, smear = float(1).sub(puddle).mul(0.05).add(0.004), rough = grain(positionWorld.xz.mul(9)).mul(0.3);
    let mirror: any = vec3(0);
    for (let k = 0; k < 7; k++) mirror = mirror.add(o.reflection.sample(base.add(ripple.mul(vec2(0.006, 0.02))).add(vec2(0, smear.mul(float((k - 3) / 2).add(rough))))).rgb.min(vec3(4)).mul([0.07, 0.12, 0.19, 0.24, 0.19, 0.12, 0.07][k]));
    const grazing = float(1).sub(normalWorldGeometry.dot(cameraPosition.sub(positionWorld).normalize()).clamp(0, 1)).pow(4).mul(0.8).add(0.06);
    glow = glow.add(mirror.mul(grazing).mul(w));
  }
  m.emissiveNode = glow;
  return m;
}

function shoulderMaterial(o: RoadOptions) {
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.95 });
  const r: any = attribute('road', 'vec2'), sky: any = attribute('sky', 'float'), uvw = vec2(r.y, r.x).mul(0.35);
  const patch = grain(positionWorld.xz.mul(0.4)).mul(0.5).add(0.5);
  const ground: any = texture(o.shoulder.diff, uvw).rgb.mul(vec3(...new THREE.Color(o.shoulderTint).toArray())).mul(patch.mul(0.5).add(0.7));
  m.colorNode = ground;
  if (!detail.lite) m.normalNode = normalMap(texture(o.shoulder.nor, uvw));
  m.aoNode = sky;
  m.emissiveNode = ground.mul(vec3(1.0, 0.72, 0.42)).mul(tunnelLight(r.x, sky)).mul(2);
  return m;
}
