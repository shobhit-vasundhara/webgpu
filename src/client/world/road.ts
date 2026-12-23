import * as THREE from 'three/webgpu';
import { attribute, texture, vec2, vec3, float, mix, smoothstep, fract, abs, step, positionWorld, normalMap, fwidth, max, positionView, uniform, min, normalWorldGeometry, cameraPosition, sin } from 'three/tsl';
import { grain } from '../render/noise';
import { detail } from '../render/quality';
import type { Track } from '../../shared/track';
import type { PbrSet } from '../render/assets';
import { extras } from '../render/extras';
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

/** Where the cars run, as metres left of the centre line: the inside of each corner, smoothed over 40 m either side,
 *  so the rubber laid down on a circuit sweeps from the outside to the apex and back. Scenery only. */
export function racingLine(track: Track) {
  const n = track.count, reach = Math.round(40 / track.step), out = new Float32Array(n), hw = track.def.halfWidth;
  for (let i = 0; i < n; i++) { let c = 0; for (let k = -reach; k <= reach; k++) c += track.curvature[(i + k + n) % n] * (1 - Math.abs(k) / (reach + 1)); out[i] = (hw - 1.8) * Math.tanh((c / reach) * 160); }
  return out;
}

/** 0..1 over the last 110 m before a slow corner, where cars brake and leave their tyre marks. Scenery only. */
export function brakingMask(track: Track) {
  const n = track.count, out = new Float32Array(n), reach = Math.round(110 / track.step);
  for (let i = 0; i < n; i++) for (let k = 0; k <= reach; k++) if (Math.abs(track.curvature[(i + k) % n]) > 1 / 130) { out[i] = Math.min(1, (reach - k) / (reach * 0.35)); break; }
  return out;
}

/** Kerbs only where drivers use them: bends and their approaches. */
export function kerbMask(track: Track) {
  const n = track.count, m = new Float32Array(n), reach = 14;
  for (let i = 0; i < n; i++) for (let k = -reach; k <= reach; k++) if (Math.abs(track.curvature[(i + k + n) % n]) > 0.0052) { m[i] = 1; break; }
  return m;
}

/** centreLine below 0: no centre line (a racing circuit). */
export interface RoadOptions { asphalt: PbrSet; shoulder: PbrSet; tint: number; shoulderTint: number; reflection?: any; centreLine: number; circuit?: boolean; night?: boolean; halfWidth?: number; verge?: { grass: PbrSet; gravel: PbrSet; grassTint: number } }

export function buildRoad(track: Track, sky: Float32Array, o: RoadOptions): THREE.Group {
  const group = new THREE.Group(), hw = track.def.halfWidth;
  const kerb = kerbMask(track), line = o.circuit ? racingLine(track) : new Float32Array(0), braking = o.circuit ? brakingMask(track) : line;
  const asphalt = asphaltMaterial(track, o), shoulder = shoulderMaterial(o, track);
  for (const [a, b] of chunks([0, track.count])) {
    // Slightly past the kerb, split across so that banking interpolates well.
    const r = new THREE.Mesh(withSky(sweep(track, a, b, () => [[hw + 0.9, 0.0, hw + 0.9], [hw, 0.0, hw], [0, 0.0, 0], [-hw, 0.0, -hw], [-hw - 0.9, 0.0, -hw - 0.9]]), track, sky), asphalt);
    const rd = r.geometry.getAttribute('road'), kb = new Float32Array(rd.count);
    for (let i = 0; i < rd.count; i++) kb[i] = kerb[Math.round(rd.getX(i) / track.step) % track.count];
    r.geometry.setAttribute('kerb', new THREE.BufferAttribute(kb, 1));
    if (o.circuit) { const ln = new Float32Array(rd.count * 2); for (let i = 0; i < rd.count; i++) { const j = Math.round(rd.getX(i) / track.step) % track.count; ln[i * 2] = -line[j]; ln[i * 2 + 1] = braking[j]; } r.geometry.setAttribute('line', new THREE.BufferAttribute(ln, 2)); }
    const edge = (s: number) => (i: number) => {
      const w = track.wall[i] + 0.5, p: [number, number, number][] = [[s * (hw + 0.88), -0.01, hw + 0.9], [s * w, -0.02, w], [s * (w + 1.6), -0.9, w + 1.8]];
      return s > 0 ? p.reverse() : p;
    };
    const l = new THREE.Mesh(withSky(sweep(track, a, b, edge(1)), track, sky), shoulder);
    const q = new THREE.Mesh(withSky(sweep(track, a, b, edge(-1)), track, sky), shoulder);
    if (o.circuit) for (const [m, kinds] of [[l, track.vergeL], [q, track.vergeR]] as const) {
      const rd2 = m.geometry.getAttribute('road'), vg = new Float32Array(rd2.count * 2);
      for (let i = 0; i < rd2.count; i++) { const k = kinds[Math.round(rd2.getX(i) / track.step) % track.count]; vg[i * 2] = k === 1 ? 1 : 0; vg[i * 2 + 1] = k === 2 ? 1 : 0; }
      m.geometry.setAttribute('verge', new THREE.BufferAttribute(vg, 2));
    }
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
    // Where it still runs on the main road (the lead-in at each end), tuck it under the asphalt. Judged point by point:
    // across a wide mouth one edge lies on the main road while the other is already out on the shoulder.
    const near = Array.from({ length: p.count }, () => 0);
    for (let i = 0, hint = -1; i < p.count; i++) near[i] = hint = track.locate(p.px[i], p.pz[i], hint);
    const height = (i: number, lat: number) => {
      const x = p.px[i] + p.lx[i] * lat, z = p.pz[i] + p.lz[i] * lat, j = track.locate(x, z, near[i]), off = (x - track.px[j]) * track.lx[j] + (z - track.pz[j]) * track.lz[j];
      const own = -0.04, under = track.py[j] + track.bank[j] * off - (p.py[i] + p.bank[i] * lat) - 0.35, k = Math.min(1, Math.max(0, (track.wall[j] + 0.6 - Math.abs(off)) / 1.2));
      return Math.min(own, own + (under - own) * k);
    };
    for (const [a, b] of chunks([0, p.count - 1])) {
      const g = sweep(p, a, b, (i) => {
        const w = p.wall[i] + 0.4, across = [w, hw, hw * 0.75, hw * 0.5, hw * 0.25, 0, -hw * 0.25, -hw * 0.5, -hw * 0.75, -hw, -w].map((l): [number, number, number] => [l, height(i, l), l]);
        return [[w + 1.8, -0.95, w + 1.8], ...across, [-w - 1.8, -0.95, -w - 1.8]];
      });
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
  extras.on?.material('path', m, { set, uv: uvw }); return m;
}

const tunnelLight = (s: any, sky: any): any => {
  // Warm pools under ceiling lamps every 18 m.
  const d = abs(fract(s.div(18)).sub(0.5)).mul(18);
  return smoothstep(9, 0, d).mul(0.9).add(0.35).mul(float(1).sub(sky));
};
export { tunnelLight };

/** Metres between street lamps. Closer by night, when they are what the road is seen by. */
export const lampGap = (night: boolean) => (night ? 30 : 42);

/** Pools under the street lamps, which alternate sides. Spacing matches streetLamps(). */
function streetLight(track: Track, s: any, lat: any, night: boolean): any {
  const gap = Math.round(lampGap(night) / track.step) * track.step, t = s.sub(4 * track.step).div(gap), pool = (phase: number, side: number) => {
    const dx = fract(t.add(phase).div(2).add(0.5)).sub(0.5).mul(2 * gap), dy = lat.sub(side * (track.def.halfWidth - 0.5));
    return float(1).div(dx.mul(dx).add(dy.mul(dy)).div(night ? 130 : 70).add(1).pow(2));
  };
  return pool(0, 1).add(pool(1, -1));
}

function asphaltMaterial(track: Track, o: RoadOptions) {
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0 }); m.userData.sheen = true;
  const r: any = attribute('road', 'vec2'), sky: any = attribute('sky', 'float');
  const s = r.x, lat = r.y, hw = track.def.halfWidth, uvw = vec2(lat, s).mul(0.22);
  const far = smoothstep(25, 140, positionView.z.negate());
  let base: any = mix(texture(o.asphalt.diff, uvw).rgb, texture(o.asphalt.diff, uvw.mul(0.17)).rgb, far.mul(0.6).add(0.2));
  // Fresh racing asphalt: the same stone, finer, with the old road's stains mostly evened out to a neutral grey.
  if (o.circuit) { const stone: any = texture(o.asphalt.diff, uvw.mul(1.9)).g; base = vec3(stone.mul(0.42).add(base.g.mul(0.16)).add(0.122)).mul(vec3(1.05, 1, 0.935)); }
  // A circuit is resurfaced as one piece, so its tone barely varies; a public road is patched.
  const patch: any = grain(vec2(lat.mul(0.35), s.mul(0.028))).mul(o.circuit ? 0.14 : 0.5).add(0.5);
  // Darker, polished wheel tracks in each lane.
  const lane = abs(fract(lat.add(hw).div(hw)).sub(0.5)).mul(hw);
  const worn: any = o.circuit ? float(0) : smoothstep(1.0, 0.1, abs(lane.sub(1.05)));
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
  if (o.centreLine >= 0) color = mix(color, vec3(...new THREE.Color(o.centreLine).toArray()), centre.mul(wearLine));
  if (o.circuit) {
    // A racing line laid down in rubber: darker through each corner on the side the cars cut to, and grid slots behind
    // the line, staggered left and right every 8 m, as painted on a grand prix grid.
    const ahead = s.mod(track.length), back = float(track.length).sub(ahead), u = fract(back.div(8)).mul(8);
    const side = step(0.5, fract(back.div(16))).mul(2).sub(1), dx = abs(lat.sub(side.mul(hw * 0.42)));
    const across = smoothstep(as.add(0.12), float(0.12).sub(as), u).mul(smoothstep(aa.add(1.4), float(1.4).sub(aa), dx));
    const along = smoothstep(aa.add(0.07), float(0.07).sub(aa), abs(dx.sub(1.4))).mul(step(u, 1.2));
    const grid = max(across, along).mul(step(4, back)).mul(step(back, 172));
    color = mix(color, paint, grid.mul(0.92));
    // Rubber: a broad dark band with two denser tyre tracks in it, streaked along the direction of travel.
    const ln: any = attribute('line', 'vec2'), off = lat.add(ln.x), streak = grain(vec2(lat.mul(5), s.mul(0.05))).mul(0.5).add(0.5);
    // Before a slow corner the two tracks turn into separate black skid marks, some long, some short.
    const skid = smoothstep(0.5, 0.72, streak).mul(smoothstep(2.6, 0.8, abs(off))).mul(ln.y).mul(0.34);
    const rubber = smoothstep(3.6, 0.5, abs(off)).mul(0.3).add(smoothstep(0.6, 0.1, abs(abs(off).sub(0.8))).mul(0.2).mul(streak.mul(0.6).add(0.4))).add(skid);
    // Paving joints, where one machine's width met the next.
    const joint = smoothstep(aa.add(0.02), float(0.012), abs(abs(lat).sub(2.35))).mul(smoothstep(0.05, 0.015, aa));
    color = color.mul(float(1).sub(rubber)).mul(float(1).sub(joint.mul(0.12)));
  }
  // Start / finish line and grid boxes.
  const ls = s.sub(track.length / 2).abs().sub(track.length / 2).abs(); // distance to the line, wrapped
  const check = step(0.5, fract(lat.div(1.5))).sub(step(0.5, fract(s.div(1.5)))).abs();
  color = mix(color, vec3(0.75).mul(check).add(0.02), smoothstep(1.52, 1.48, ls).mul(step(abs(lat), hw - 0.4)));
  // Kerbs.
  const overEdge = smoothstep(float(hw).sub(aa), aa.add(hw), abs(lat));
  const kerb = mix(o.circuit ? vec3(0.62, 0.018, 0.016) : vec3(0.5, 0.025, 0.02), o.circuit ? vec3(0.82, 0.81, 0.78) : vec3(0.72, 0.71, 0.68), smoothstep(float(0.5).sub(as.div(3)), as.div(3).add(0.5), abs(fract(s.div(3)).sub(0.5)).mul(2)));
  const hasKerb = step(0.5, attribute('kerb', 'float') as any);
  color = mix(color, kerb.mul(patch.mul(0.3).add(0.75)), overEdge.mul(hasKerb));

  const wet = uniform(track.def.wetness);
  const puddle = smoothstep(0.42, 0.7, grain(positionWorld.xz.mul(0.13)).mul(0.5).add(0.5)).mul(wet);
  const tunnelDry = track.def.theme === 'city' ? smoothstep(0.1, 0.4, sky) : sky;
  const w = min(wet.mul(0.55).add(puddle.mul(0.6)), 1).mul(tunnelDry);
  // By night a wet road must not also be a black one: the lamps have to show where it goes.
  const night = !!o.night, final = color.mul(float(1).sub(w.mul(night ? 0.22 : 0.5)));
  m.colorNode = final;
  const arm = texture(o.asphalt.arm, uvw).rgb;
  m.roughnessNode = mix(mix(arm.g.mul(0.6).add(0.4), float(0.74), worn.mul(0.5).add(lines.mul(0.4))), float(night ? 0.3 : 0.06), w);
  m.aoNode = sky.mul(mix(arm.r, float(1), far));
  if (!detail.lite) m.normalNode = normalMap(texture(o.asphalt.nor, uvw), (vec2 as any)(float(1).sub(far).mul(float(1).sub(w.mul(0.85))).mul(0.9)));
  const city = track.def.theme === 'city', tunnel = tunnelLight(s, city ? smoothstep(0, 0.5, sky) : sky).mul(2.6);
  let glow: any = final.mul(city ? vec3(1.0, 0.8, 0.6).mul(tunnel.add(streetLight(track, s, lat, false).mul(2.4).add(0.2).mul(tunnelDry))) : vec3(1.0, 0.72, 0.42).mul(tunnel));
  // Lamps overlap into an even light, and paint and kerbs throw it back so the edges of the road stand out far ahead.
  if (night) glow = final.mul(vec3(1.0, 0.8, 0.6).mul(tunnel).add(vec3(1.0, 0.87, 0.72).mul(streetLight(track, s, lat, true).mul(2.5).add(0.68)).mul(tunnelDry))).add(final.mul(max(lines, overEdge.mul(hasKerb).mul(0.35))).mul(1.1));
  if (o.reflection) {
    const ripple = vec2(grain(positionWorld.xz.mul(1.9)), grain(positionWorld.xz.mul(2.3).add(7))).mul(float(1).sub(puddle.mul(0.85)));
    // Wet asphalt smears reflections toward the viewer; standing water keeps them sharp.
    // At night only a soft glow of the signs is wanted: drawn sharp, they wriggled across the road and hid it.
    const base = o.reflection.uvNode, smear = night ? float(1).sub(puddle.mul(0.5)).mul(0.085).add(0.02) : float(1).sub(puddle).mul(0.05).add(0.004), rough = grain(positionWorld.xz.mul(9)).mul(0.3);
    const wave = night ? vec2(0.002, 0.006) : vec2(0.006, 0.02), soft = (n: any) => (night ? n.level(2.5) : n);
    let mirror: any = vec3(0);
    for (let k = 0; k < 7; k++) mirror = mirror.add(soft(o.reflection.sample(base.add(ripple.mul(wave)).add(vec2(0, smear.mul(float((k - 3) / 2).add(rough)))))).rgb.min(vec3(night ? 2.6 : 4)).mul([0.07, 0.12, 0.19, 0.24, 0.19, 0.12, 0.07][k]));
    const grazing = float(1).sub(normalWorldGeometry.dot(cameraPosition.sub(positionWorld).normalize()).clamp(0, 1)).pow(4).mul(0.8).add(0.06);
    glow = glow.add(mirror.mul(grazing).mul(w).mul(night ? 1.15 : 1));
  }
  m.emissiveNode = glow;
  extras.on?.material('asphalt', m, { set: o.asphalt, uv: uvw, s, lat, wet: w, far, lines, kerb: overEdge.mul(hasKerb), circuit: !!o.circuit, night, halfWidth: hw });
  return m;
}

function shoulderMaterial(o: RoadOptions, track: Track) {
  if (o.circuit) return runOffMaterial(o);
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.95 });
  const r: any = attribute('road', 'vec2'), sky: any = attribute('sky', 'float'), uvw = vec2(r.y, r.x).mul(0.35);
  const patch = grain(positionWorld.xz.mul(0.4)).mul(0.5).add(0.5);
  const ground: any = texture(o.shoulder.diff, uvw).rgb.mul(vec3(...new THREE.Color(o.shoulderTint).toArray())).mul(patch.mul(0.5).add(0.7));
  m.colorNode = ground;
  if (!detail.lite) m.normalNode = normalMap(texture(o.shoulder.nor, uvw));
  m.aoNode = sky;
  m.emissiveNode = ground.mul(vec3(1.0, 0.72, 0.42)).mul(tunnelLight(r.x, sky)).mul(2);
  if (o.night) m.emissiveNode = (m.emissiveNode as any).add(ground.mul(vec3(1.0, 0.87, 0.72)).mul(streetLight(track, r.x, r.y, true).mul(1.6).add(0.5)).mul(smoothstep(0.1, 0.4, sky)));
  extras.on?.material('shoulder', m, { set: o.shoulder, uv: uvw }); return m;
}

/** Grand prix run-off: a strip of green paint behind the kerb, then mown grass, gravel or sealed asphalt out to the
 *  barrier, by the track's own verge data, so what you see is what the tyres feel. */
function runOffMaterial(o: RoadOptions) {
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.9 });
  const r: any = attribute('road', 'vec2'), sky: any = attribute('sky', 'float'), uvw = vec2(r.y, r.x).mul(0.22);
  const past = abs(r.y).sub((o.halfWidth ?? 7) + 0.9), aa = max(fwidth(past), 0.004);
  const patch = grain(positionWorld.xz.mul(0.12)).mul(0.5).add(0.5);
  const tar: any = texture(o.shoulder.diff, uvw).rgb.mul(vec3(...new THREE.Color(o.shoulderTint).toArray())).mul(patch.mul(0.25).add(0.85));
  const green = vec3(0.05, 0.21, 0.085).mul(tar.g.mul(1.6).add(0.5));
  const strip = smoothstep(aa.add(1.2), float(1.2).sub(aa), past);
  const edge = smoothstep(aa.add(0.06), float(0.06).sub(aa), abs(past.sub(1.26)));
  let c: any = mix(mix(tar, green, strip), vec3(0.78, 0.77, 0.72), edge.mul(0.9)), bump: any = texture(o.shoulder.nor, uvw);
  if (o.verge) {
    const vg: any = attribute('verge', 'vec2'), rag = grain(positionWorld.xz.mul(1.6)).mul(0.07), start = smoothstep(float(1.34).sub(aa), aa.add(1.4), past.add(rag.mul(0.6)));
    const on = (w: any) => smoothstep(0.42, 0.58, w.add(rag)).mul(start), p = positionWorld.xz;
    // Mown in bands across the verge, light and dark as the nap of the grass alternates.
    const mow = smoothstep(-0.12, 0.12, sin(r.x.mul(Math.PI / 7))).mul(0.2).add(0.9);
    const lawn: any = mix(texture(o.verge.grass.diff, p.mul(0.23)).rgb, texture(o.verge.grass.diff, p.mul(0.05)).rgb, 0.5).mul(vec3(...new THREE.Color(o.verge.grassTint).toArray())).mul(mow).mul(patch.mul(0.3).add(0.85));
    const rake = sin(past.mul(21).add(rag.mul(6))).mul(0.5).add(0.5).mul(smoothstep(0.12, 0.03, aa)).mul(0.12); // raked furrows
    const stones: any = texture(o.verge.gravel.diff, p.mul(0.5)).rgb.mul(vec3(1.18, 1.06, 0.86)).mul(float(1).sub(rake));
    const G = on(vg.x), S = on(vg.y);
    c = mix(mix(c, lawn, G), stones, S);
    if (!detail.lite) bump = mix(mix(bump, texture(o.verge.grass.nor, p.mul(0.23)), G), texture(o.verge.gravel.nor, p.mul(0.5)), S);
  }
  m.colorNode = c;
  m.roughnessNode = float(0.92).sub(strip.mul(0.2));
  if (!detail.lite) m.normalNode = normalMap(bump, vec2(0.7));
  m.aoNode = sky;
  extras.on?.material('runoff', m, { set: o.shoulder, uv: uvw }); return m;
}
