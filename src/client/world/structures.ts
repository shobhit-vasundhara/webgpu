import * as THREE from 'three/webgpu';
import { attribute, texture, vec2, vec3, float, mix, smoothstep, fract, abs, positionWorld, normalMap, step, uniform } from 'three/tsl';
import { grain } from '../render/noise';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { newSurface, type Track } from '../../shared/track';
import type { PbrSet } from '../render/assets';
import type { Heightfield } from './heightfield';
import { chunks, ranges, sweep, type ProfilePoint } from './sweep';
import { lampGap, tunnelLight, withSky } from './road';
import { circuitBarrier } from './circuit';

type Kind = 'rail' | 'jersey' | 'parapet' | 'none';

/** Barriers, bridges, tunnels, lamps, signs and the start gantry, all placed from track data. */
export function buildStructures(track: Track, sky: Float32Array, hf: Heightfield, concrete: PbrSet, night: boolean): THREE.Group {
  const g = new THREE.Group(), n = track.count;
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, cast = true) => {
    const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = true; m.matrixAutoUpdate = false; g.add(m); return m;
  };
  const steel = new THREE.MeshStandardNodeMaterial({ color: 0x9aa0a4, metalness: 0.85, roughness: 0.42, side: THREE.DoubleSide });
  steel.aoNode = attribute('sky', 'float') as any;
  steel.roughnessNode = grain(positionWorld.mul(1.7)).mul(0.14).add(0.45);
  const conc = concreteMaterial(concrete, false, track.def.theme === 'city' ? 0.22 : 0), kind = (i: number) => track.kindAt(i / n);

  // By night a lit strip runs along the barrier: steady blue beside a straight, amber dashes from the braking point
  // of a bend to its exit, so the next corner can be read from far off.
  const marked = night ? concreteMaterial(concrete, false, 0.4) : conc, bend = new Float32Array(n);
  if (night) {
    for (let i = 0, back = Math.round(45 / track.step); i < n; i++) if (Math.abs(track.curvature[i]) > 0.0068) for (let k = -back; k <= 4; k++) bend[(i + k + n) % n] = 1;
    const v: any = (attribute('uv', 'vec2') as any).x, s: any = (attribute('road', 'vec2') as any).x, b: any = attribute('bend', 'float');
    const strip = smoothstep(1.5, 1.53, v).mul(smoothstep(1.69, 1.66, v)), dash = smoothstep(0.3, 0.34, abs(fract(s.div(3)).sub(0.5)).mul(2));
    marked.emissiveNode = (marked.emissiveNode as any).add(mix(vec3(0.01, 0.2, 0.75), vec3(1, 0.24, 0.008).mul(dash.mul(1.3)), smoothstep(0.4, 0.6, b)).mul(strip));
  }

  const gap = (i: number, side: number) => (side > 0 ? track.gapL : track.gapR)[((i % n) + n) % n] === 1;
  const barrier = (i: number, side: number): Kind => {
    const k = kind(i);
    if (gap(i, side)) return 'none';
    if (k === 'bridge') return 'parapet';
    if (k === 'tunnel') return 'none';
    if (track.def.theme === 'city') return 'jersey';
    if (track.def.theme === 'circuit') { const c = circuitBarrier(track, i, side); return c === 'tyres' ? 'none' : c === 'pit' ? 'jersey' : 'rail'; } // Armco, tyre walls and fences: circuit.ts
    return side > 0 && Math.floor(i / 90) % 3 !== 1 ? 'jersey' : 'rail';
  };
  const posts: THREE.Matrix4[] = [];
  for (const side of [1, -1]) {
    const flip = (p: ProfilePoint[]) => (side > 0 ? p : p.map(([a, b, c]) => [-a, b, c] as ProfilePoint).reverse());
    // The open end of a solid wall showed its hollow inside: close it with a flat face across its profile.
    const cap = (k: number, dir: number, profile: (w: number) => ProfilePoint[]) => {
      const i = ((k % n) + n) % n, pr = flip(profile(track.wall[i])), sAt = k * track.step;
      const P = (q: ProfilePoint) => new THREE.Vector3(track.px[i] + track.lx[i] * q[0], track.py[i] + track.bank[i] * q[0] + q[1], track.pz[i] + track.lz[i] * q[0]);
      const pts = pr.map(P), mid = pts.reduce((m, v) => m.add(v), new THREE.Vector3()).divideScalar(pts.length);
      const nor = new THREE.Vector3(track.tx[i], track.ty[i], track.tz[i]).normalize().multiplyScalar(dir);
      const pos: number[] = [], nm: number[] = [], uv: number[] = [], road: number[] = [];
      const put = (v: THREE.Vector3, q: ProfilePoint | null) => { pos.push(v.x, v.y, v.z); nm.push(nor.x, nor.y, nor.z); uv.push(q ? q[2] : 1, sAt + (q ? q[1] : 0.3)); road.push(sAt, q ? q[0] : 0); };
      for (let e = 0; e + 1 < pts.length; e++) {
        const [u, v] = new THREE.Vector3().subVectors(pts[e], mid).cross(new THREE.Vector3().subVectors(pts[e + 1], mid)).dot(nor) >= 0 ? [e, e + 1] : [e + 1, e];
        put(mid, null); put(pts[u], pr[u]); put(pts[v], pr[v]);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(nm, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setAttribute('road', new THREE.Float32BufferAttribute(road, 2));
      return withSky(geo, track, sky);
    };
    const run = (want: Kind, mat: THREE.Material, profile: (w: number) => ProfilePoint[], smooth = false) => {
      // The W-beam is thin, double-sided steel: as a shadow caster it shaded itself in speckles and laid a shimmering
      // strip on the road that crawled as the shadow map moved. Its posts still cast.
      const cast = mat !== steel, solid = want === 'jersey' || want === 'parapet' && mat !== steel;
      for (const r of ranges(track, (i) => barrier(i, side) === want)) {
        for (const [a, b] of chunks(r)) {
          const geo = withSky(sweep(track, a, b, (i) => flip(profile(track.wall[i])), { smooth }), track, sky);
          if (night && mat === marked) { const r = geo.getAttribute('road'); geo.setAttribute('bend', new THREE.BufferAttribute(new Float32Array(r.count).map((_, j) => bend[Math.round(r.getX(j) / track.step + n) % n]), 1)); }
          add(geo, mat, cast);
        }
        if (solid && r[1] - r[0] < n) for (const [k, d] of [[r[0], -1], [r[1], 1]] as const) {
          const geo = cap(k, d, profile);
          if (night && mat === marked) geo.setAttribute('bend', new THREE.BufferAttribute(new Float32Array(geo.getAttribute('road').count), 1));
          add(geo, mat, false);
        }
      }
    };
    // W-beam: the real two-wave section, facing the road.
    run('rail', steel, (w) => [[w + 0.06, 0.86, 0], [w, 0.84, 0.05], [w - 0.07, 0.77, 0.1], [w - 0.07, 0.72, 0.15], [w + 0.01, 0.66, 0.2], [w + 0.01, 0.62, 0.25], [w - 0.07, 0.56, 0.3], [w - 0.07, 0.51, 0.35], [w, 0.44, 0.4], [w + 0.06, 0.42, 0.45]], true);
    run('jersey', night ? marked : conc, (w) => [[w + 0.5, -0.3, 0], [w + 0.34, 0.9, 1.2], [w + 0.12, 0.9, 1.45], [w + 0.05, 0.36, 2], [w - 0.14, 0.12, 2.3], [w - 0.14, -0.1, 2.5]]);
    run('parapet', conc, (w) => [[w + 0.45, -1.4, 0], [w + 0.45, 0.62, 2], [w + 0.1, 0.62, 2.35], [w, 0, 3], [w - 0.1, -0.05, 3.1]]);
    for (const h of [0.86, 1.12]) run('parapet', steel, (w) => [[w + 0.32, h - 0.045, 0], [w + 0.32, h + 0.045, 0.1], [w + 0.22, h + 0.045, 0.2], [w + 0.22, h - 0.045, 0.3], [w + 0.32, h - 0.045, 0.4]]);
    for (let i = 0; i < n; i++) {
      const b = barrier(i, side);
      if (b !== 'rail' && b !== 'parapet') continue;
      const lat = side * (track.wall[i] + (b === 'rail' ? 0.12 : 0.27)), M = new THREE.Matrix4();
      M.makeRotationY(Math.atan2(track.tx[i], track.tz[i]));
      M.setPosition(track.px[i] + track.lx[i] * lat, track.py[i] + track.bank[i] * lat + (b === 'rail' ? 0.3 : 0.6), track.pz[i] + track.lz[i] * lat);
      posts.push(M);
    }
  }
  // Shortcuts are fenced like the road, except where they run into it.
  const city = track.def.theme === 'city', fence: THREE.BufferGeometry[] = [];
  for (const p of track.paths) for (const side of [1, -1]) {
    let hint = Math.round(p.sFrom / track.step);
    const open = (i: number) => {
      const lat = side * p.wall[i], x = p.px[i] + p.lx[i] * lat, z = p.pz[i] + p.lz[i] * lat;
      const j = (hint = track.locate(x, z, hint)), off = Math.abs((x - track.px[j]) * track.lx[j] + (z - track.pz[j]) * track.lz[j]);
      return off > track.wall[j] + 0.2; // runs right up to the road's own barrier: an open slot there looked like a way through
    };
    const keep = Array.from({ length: p.count }, (_, i) => open(i));
    for (let i = 0; i < p.count - 1; ) {
      if (!keep[i]) { i++; continue; }
      let e = i; while (e < p.count - 1 && keep[e + 1]) e++;
      if (e > i) for (const [a, b] of chunks([i, e])) {
        const prof = (k: number): ProfilePoint[] => {
          const w = p.wall[k], q: ProfilePoint[] = city
            ? [[w + 0.5, -0.3, 0], [w + 0.34, 0.9, 1.2], [w + 0.12, 0.9, 1.45], [w + 0.05, 0.36, 2], [w - 0.14, 0.12, 2.3], [w - 0.14, -0.1, 2.5]]
            : [[w + 0.06, 0.86, 0], [w, 0.84, 0.05], [w - 0.07, 0.77, 0.1], [w - 0.07, 0.72, 0.15], [w + 0.01, 0.66, 0.2], [w + 0.01, 0.62, 0.25], [w - 0.07, 0.56, 0.3], [w - 0.07, 0.51, 0.35], [w, 0.44, 0.4], [w + 0.06, 0.42, 0.45]];
          return side > 0 ? q : q.map(([x, y, v]) => [-x, y, v] as ProfilePoint).reverse();
        };
        const geo = sweep(p, a, b, prof, { smooth: !city });
        geo.setAttribute('sky', new THREE.BufferAttribute(new Float32Array(geo.getAttribute('position').count).fill(1), 1));
        fence.push(geo);
        if (!city) for (let k = a; k < b; k += 1) {
          const lat = side * (p.wall[k] + 0.12);
          posts.push(new THREE.Matrix4().makeRotationY(Math.atan2(p.tx[k], p.tz[k])).setPosition(p.px[k] + p.lx[k] * lat, p.py[k] + 0.3, p.pz[k] + p.lz[k] * lat));
        }
      }
      i = e + 1;
    }
  }
  for (const f of fence) add(f, city ? conc : steel);
  // Crash drums where the two roads part, so the tip of the fence can be seen coming.
  const drums: THREE.Matrix4[] = [], spot = newSurface();
  for (const p of track.paths) for (const [from, dir] of [[p.sFrom, 1], [p.sFrom + p.span, -1]] as const) {
    const mid = Math.round((from + dir * 24) / track.step), side = [1, -1].find((s) => [...Array(13).keys()].some((k) => gap(mid + k - 6, s)));
    if (!side) continue;
    let k = mid; while (gap(k, side) || !gap(k - dir, side)) { k += dir; if (Math.abs(k - mid) > 40) break; }
    for (let e = 0, put = 0; e < 14 && put < 3; e++) {
      const i = (((k + dir * e) % n) + n) % n, lat = side * (track.wall[i] + 0.62), x = track.px[i] + track.lx[i] * lat, z = track.pz[i] + track.lz[i] * lat;
      if (!p.project(x, z, spot) || Math.abs(spot.lateral) < spot.wall + 0.55) continue;
      drums.push(new THREE.Matrix4().setPosition(x, hf.at(x, z) + 0.55, z)); put++;
    }
  }
  if (drums.length) {
    const band = new THREE.MeshStandardNodeMaterial({ roughness: 0.55 }), y: any = (attribute('uv', 'vec2') as any).y;
    band.colorNode = mix(vec3(0.9, 0.5, 0.02), vec3(0.85), step(0.5, fract(y.mul(2.5)))); band.emissiveNode = band.colorNode.mul(night ? 0.35 : 0.06);
    g.add(instances(new THREE.CylinderGeometry(0.42, 0.46, 1.15, 14), band, drums));
  }

  const postGeo = new THREE.BoxGeometry(0.09, 1.05, 0.13);
  postGeo.setAttribute('sky', new THREE.BufferAttribute(new Float32Array(postGeo.getAttribute('position').count).fill(1), 1));
  g.add(instances(postGeo, steel, posts));

  // --- Bridges -------------------------------------------------------------
  for (const r of ranges(track, (i) => kind(i) === 'bridge')) {
    const under = (i: number): ProfilePoint[] => {
      const w = track.wall[i] + 0.45;
      return [[-w, 0.0, 0], [-w, -1.5, 1.5], [-w * 0.55, -3.4, 5], [w * 0.55, -3.4, 14], [w, -1.5, 18], [w, 0.0, 20]];
    };
    for (const [a, b] of chunks(r)) add(withSky(sweep(track, a, b, under), track, sky), conc);
    for (let k = r[0] + 8; k < r[1] - 4; k += 16) {
      const i = k % n, top = track.py[i] - 3.3, bottom = Math.min(top - 2, hf.at(track.px[i], track.pz[i]) - 3);
      const pier = new THREE.BoxGeometry(8.2, top - bottom, 2.2), cap = new THREE.BoxGeometry(12, 1.4, 3).translate(0, (top - bottom) / 2 - 0.7, 0);
      const geo = boxUv(mergeGeometries([pier, cap])!);
      geo.rotateY(Math.atan2(track.tx[i], track.tz[i])).translate(track.px[i], (top + bottom) / 2, track.pz[i]);
      add(geo, conc);
    }
    // Twin arches carry hangers down to the deck: the landmark of the bay.
    if ((r[1] - r[0]) * track.step > 240) for (const side of [1, -1]) {
      const pts: THREE.Vector3[] = [], hang: THREE.Matrix4[] = [], a0 = r[0] + 10, a1 = r[1] - 10;
      for (let k = a0; k <= a1; k += 2) {
        const t = (k - a0) / (a1 - a0), i = k % n, lat = side * (track.wall[i] + 1.1), h = 4 * t * (1 - t) * 34;
        const p = new THREE.Vector3(track.px[i] + track.lx[i] * lat, track.py[i] - 1.5 + h, track.pz[i] + track.lz[i] * lat);
        pts.push(p);
        if (h > 5 && k % 4 === a0 % 4) hang.push(new THREE.Matrix4().makeScale(1, h, 1).setPosition(p.x, p.y - h / 2, p.z));
      }
      const arch = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 140, 0.62, 10);
      arch.setAttribute('sky', new THREE.BufferAttribute(new Float32Array(arch.getAttribute('position').count).fill(1), 1));
      const paint = new THREE.MeshStandardNodeMaterial({ color: 0xd9d6cf, roughness: 0.45, metalness: 0.1 });
      add(arch, paint);
      g.add(instances(new THREE.CylinderGeometry(0.055, 0.055, 1, 6), paint, hang));
    }
  }

  // --- Tunnels -------------------------------------------------------------
  const lining = concreteMaterial(concrete, true);
  const lamp = new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(1, 0.74, 0.42).multiplyScalar(9) });
  const lamps: THREE.Matrix4[] = [];
  for (const r of ranges(track, (i) => kind(i) === 'tunnel')) {
    // The lining stands exactly where the car is stopped. Set further out it left an invisible wall in front of
    // it and an open slot beside the road, through which the sea and sky showed.
    const ring = (i: number, grow = 0): ProfilePoint[] => {
      const w = track.wall[i] + 0.12 + grow, p: ProfilePoint[] = [[-w, -0.4, 0], [-w, 2.6, 3]];
      for (let a = 0; a <= 10; a++) { const t = Math.PI * (1 - a / 10); p.push([Math.cos(t) * w, 2.6 + Math.sin(t) * (6.4 + grow), 3 + a * 1.9]); }
      p.push([w, 2.6, 25], [w, -0.4, 28]);
      return p;
    };
    for (const [a, b] of chunks([r[0] - 3, r[1] + 3])) add(withSky(sweep(track, a, b, (i) => ring(i), { smooth: true }), track, sky), lining);
    for (const [a, b] of chunks([r[0] - 3, r[1] + 3])) add(withSky(sweep(track, a, b, (i) => ring(i, 0.7).reverse(), { smooth: true }), track, sky), conc);
    for (const [end, dir] of [[r[0] - 3, -1], [r[1] + 3, 1]] as const) {
      const i = ((end % n) + n) % n, inner = ring(i), shape = new THREE.Shape();
      const W = track.wall[i] + 9, H = 12.5;
      shape.moveTo(-W, -3).lineTo(W, -3).lineTo(W, H - 4).lineTo(W - 5, H).lineTo(-W + 5, H).lineTo(-W, H - 4).closePath();
      shape.holes.push(new THREE.Path(inner.map(([x, y]) => new THREE.Vector2(x, y))));
      const face = boxUv(new THREE.ExtrudeGeometry(shape, { depth: 1.6, bevelEnabled: true, bevelSize: 0.15, bevelThickness: 0.15, bevelSegments: 2 }));
      face.translate(0, 0, dir > 0 ? -0.6 : -1.0).rotateY(Math.atan2(track.tx[i], track.tz[i])).translate(track.px[i], track.py[i], track.pz[i]);
      // No shadow casting: the sun grazes this wall, and it shaded itself in one shadow cascade but not the next.
      add(face, conc, false);
      // Concrete cover behind the face, bridging the strip where the hillside is cut away to keep the mouth clear.
      const cover = (k: number): ProfilePoint[] => { const w = track.wall[k] + 8; return [[w, -3, 0], [w, 11.4, 14], [-w, 11.4, 40], [-w, -3, 54]]; };
      add(withSky(sweep(track, dir < 0 ? end : end - 8, dir < 0 ? end + 8 : end, cover), track, new Float32Array(n).fill(track.def.theme === 'city' ? 0.5 : 1)), conc, false);
    }
    for (let s = Math.ceil((r[0] * track.step) / 18) * 18 + 9; s < r[1] * track.step; s += 18) for (const lat of [-2.6, 2.6]) {
      const { pos, rot } = track.pose(s, lat, 7.25);
      lamps.push(new THREE.Matrix4().compose(new THREE.Vector3(pos.x, pos.y, pos.z), new THREE.Quaternion(rot.x, rot.y, rot.z, rot.w), new THREE.Vector3(1, 1, 1)));
    }
  }
  if (lamps.length) g.add(instances(new THREE.BoxGeometry(0.4, 0.12, 2.6), lamp, lamps, false));

  // A grand prix circuit has marker boards instead of road chevrons, and races by day without street lamps.
  if (track.def.theme !== 'city' && track.def.theme !== 'circuit') g.add(chevrons(track));
  if (track.def.theme !== 'circuit') g.add(streetLamps(track, night));
  const start = gantry(track); g.add(start); g.userData.lights = start.userData.lights;
  return g;
}

export function instances(geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[], cast = true) {
  const m = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
  list.forEach((x, i) => m.setMatrixAt(i, x));
  m.count = list.length; m.castShadow = cast; m.receiveShadow = true; m.computeBoundingSphere();
  return m;
}

/** Planar UVs in metres by dominant normal, plus the full-sky attribute the shared concrete material expects. */
export function boxUv(g: THREE.BufferGeometry) {
  const p = g.getAttribute('position'), n = g.getAttribute('normal'), uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    uv[i * 2] = ax > az && ax > ay ? p.getZ(i) : p.getX(i);
    uv[i * 2 + 1] = ay > ax && ay > az ? p.getZ(i) : p.getY(i);
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('road', new THREE.BufferAttribute(new Float32Array(p.count * 2), 2));
  g.setAttribute('sky', new THREE.BufferAttribute(new Float32Array(p.count).fill(1), 1));
  return g;
}

function concreteMaterial(t: PbrSet, lining = false, lamps = 0) {
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const uvw = (attribute('uv', 'vec2') as any).mul(0.28), sky: any = attribute('sky', 'float'), r: any = attribute('road', 'vec2');
  const grime = grain(positionWorld.mul(vec3(0.5, 0.16, 0.5))).mul(0.5).add(0.5);
  let c: any = texture(t.diff, uvw).rgb.mul(mix(float(0.62), float(1.05), grime));
  if (lining) {
    // Tiled lower wall with a hazard stripe, panel joints overhead.
    const v = (attribute('uv', 'vec2') as any).x, low = smoothstep(3.1, 3.0, v).add(smoothstep(24.9, 25.0, v));
    const joint = smoothstep(0.02, 0.0, abs(fract(r.x.div(6)).sub(0.5)).sub(0.49).abs());
    c = mix(c.mul(0.6), vec3(0.62, 0.6, 0.55), low.mul(0.8)).mul(float(1).sub(joint.mul(0.5)));
    const h = v.min(float(28).sub(v));
    c = mix(c, vec3(0.75, 0.32, 0.03), smoothstep(1.35, 1.38, h).mul(smoothstep(1.62, 1.59, h)));
  }
  m.colorNode = c;
  m.roughnessNode = lining ? float(0.55) : texture(t.arm, uvw).g;
  m.normalNode = normalMap(texture(t.nor, uvw), vec2(lining ? 0.3 : 0.8));
  m.aoNode = sky;
  m.emissiveNode = c.mul(vec3(1.0, 0.72, 0.42)).mul(tunnelLight(r.x, sky)).mul(lining ? 1.7 : 0).add(c.mul(vec3(1, 0.78, 0.58)).mul(lamps));
  return m;
}

function chevrons(track: Track) {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.5, side: THREE.DoubleSide });
  const u: any = attribute('uv', 'vec2');
  const k = fract(u.x.mul(1.0).add(abs(u.y.sub(0.5)).mul(0.9)).add(0.1));
  m.colorNode = mix(vec3(0.015), vec3(0.85, 0.62, 0.02), step(0.5, k));
  m.emissiveNode = m.colorNode.mul(0.12);
  const list: THREE.Matrix4[] = [], legs: THREE.Matrix4[] = [];
  for (let i = 0; i < track.count; i += 5) {
    const c = track.curvature[i];
    if (Math.abs(c) < 0.0068 || track.kindAt(i / track.count) === 'tunnel') continue;
    const side = -Math.sign(c);
    if ((side > 0 ? track.gapL : track.gapR)[i]) continue;
    const lat = side * (track.wall[i] + 0.75), yaw = Math.atan2(track.tx[i], track.tz[i]);
    const x = track.px[i] + track.lx[i] * lat, y = track.py[i] + track.bank[i] * lat, z = track.pz[i] + track.lz[i] * lat;
    // Plane +X maps to the driver's right when facing them, so mirror for left-hand bends.
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw + Math.PI + side * 0.35, 0));
    list.push(new THREE.Matrix4().compose(new THREE.Vector3(x, y + 1.6, z), q, new THREE.Vector3(c > 0 ? 1 : -1, 1, 1)));
    legs.push(new THREE.Matrix4().setPosition(x, y + 0.7, z));
  }
  const g = new THREE.Group();
  if (list.length) g.add(instances(new THREE.PlaneGeometry(0.95, 0.95), m, list), instances(new THREE.CylinderGeometry(0.035, 0.035, 1.8, 6), new THREE.MeshStandardNodeMaterial({ color: 0x777777, metalness: 0.7, roughness: 0.5 }), legs));
  return g;
}

/** Tapered highway column with a curved arm and LED head. */
function streetLamps(track: Track, night: boolean) {
  const arm = new THREE.CatmullRomCurve3([[0, -0.5, 0], [0, 4, 0], [0, 7.6, 0], [-0.35, 8.7, 0], [-1.4, 9.2, 0], [-2.6, 9.3, 0]].map((p) => new THREE.Vector3(...(p as [number, number, number]))));
  const pole = new THREE.TubeGeometry(arm, 22, 0.085, 8), head = new THREE.BoxGeometry(0.95, 0.1, 0.32).translate(-2.9, 9.28, 0), base = new THREE.CylinderGeometry(0.14, 0.17, 1.2, 10);
  const geo = mergeGeometries([pole, head, base])!, bulb = new THREE.BoxGeometry(0.75, 0.03, 0.24).translate(-2.9, 9.21, 0);
  const list: THREE.Matrix4[] = [], step = Math.round(lampGap(night && track.def.theme === 'city') / track.step);
  for (let i = 4, k = 0; i < track.count - 4; i += step, k++) {
    if (track.kindAt(i / track.count) === 'tunnel') continue;
    if (track.def.theme === 'mountain' && k % 3) continue;
    const side = track.def.theme === 'city' && k % 2 ? -1 : 1, lat = side * (track.wall[i] + 0.8);
    if ((side > 0 ? track.gapL : track.gapR)[i]) continue;
    list.push(new THREE.Matrix4().makeRotationY(Math.atan2(track.tx[i], track.tz[i]) + (side > 0 ? 0 : Math.PI))
      .setPosition(track.px[i] + track.lx[i] * lat, track.py[i] + track.bank[i] * lat, track.pz[i] + track.lz[i] * lat));
  }
  const g = new THREE.Group();
  g.add(instances(geo, new THREE.MeshStandardNodeMaterial({ color: 0x4a4f54, metalness: 0.7, roughness: 0.45 }), list),
    instances(bulb, new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(1, 0.83, 0.6).multiplyScalar(night ? 14 : 5) }), list, false));
  return g;
}

/** Truss gantry over the start line with a printed banner. */
function gantry(track: Track) {
  const g = new THREE.Group(), w = track.wall[0] + 1.4, H = 7.2, dark = new THREE.MeshStandardNodeMaterial({ color: 0x1b1e22, metalness: 0.6, roughness: 0.45 });
  const bars: THREE.BufferGeometry[] = [], bar = (a: number[], b: number[], r = 0.07) => {
    const A = new THREE.Vector3(...(a as [number, number, number])), B = new THREE.Vector3(...(b as [number, number, number])), d = B.clone().sub(A);
    bars.push(new THREE.CylinderGeometry(r, r, d.length(), 7).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize())).translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2));
  };
  for (const s of [-1, 1]) for (const z of [-0.5, 0.5]) for (const x of [0, 0.9]) bar([s * (w + x), -1, z], [s * (w + x), H + 1.6, z], 0.09);
  for (const z of [-0.5, 0.5]) {
    for (const y of [H, H + 1.6]) bar([-w - 0.9, y, z], [w + 0.9, y, z], 0.08);
    for (let x = -w; x < w - 0.5; x += 1.6) bar([x, H, z], [Math.min(w, x + 1.6), H + 1.6, z], 0.04);
    for (const s of [-1, 1]) for (let y = 0; y < H; y += 1.2) bar([s * w, y, z], [s * (w + 0.9), y + 1.2, z], 0.04);
  }
  const frame = new THREE.Mesh(mergeGeometries(bars)!, dark); frame.castShadow = true;
  const cv = document.createElement('canvas'); cv.width = 2048; cv.height = 192;
  const c = cv.getContext('2d')!;
  c.fillStyle = '#0b0d10'; c.fillRect(0, 0, 2048, 192);
  c.fillStyle = '#ff5a1f'; for (let i = 0; i < 9; i++) { c.beginPath(); c.moveTo(40 + i * 34, 192); c.lineTo(90 + i * 34, 0); c.lineTo(106 + i * 34, 0); c.lineTo(56 + i * 34, 192); c.fill(); c.beginPath(); c.moveTo(1660 + i * 34, 192); c.lineTo(1710 + i * 34, 0); c.lineTo(1726 + i * 34, 0); c.lineTo(1676 + i * 34, 192); c.fill(); }
  c.fillStyle = '#fff'; c.font = '800 128px "Saira Variable", "Arial Narrow", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(track.def.name.toUpperCase(), 1024, 102);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  const bm = new THREE.MeshStandardNodeMaterial({ map: t, roughness: 0.6, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.35 });
  bm.addEventListener('dispose', () => t.dispose());
  for (const s of [1, -1]) {
    const b = new THREE.Mesh(new THREE.PlaneGeometry(w * 2 - 0.6, 1.5), bm); b.position.set(0, H + 0.8, s * 0.6); if (s < 0) b.rotation.y = Math.PI; b.castShadow = s > 0; g.add(b);
  }
  g.add(frame);
  if (track.def.theme === 'circuit') {
    // Five pods of red lamps under the banner, facing the grid: one more lights each second of the countdown and all
    // of them go out for the start.
    const lit = uniform(0), housing = new THREE.MeshStandardNodeMaterial({ color: 0x0c0d0f, roughness: 0.5, metalness: 0.4 });
    for (let k = 0; k < 5; k++) {
      const lamp = new THREE.MeshStandardNodeMaterial({ color: 0x1a0202, roughness: 0.25 });
      lamp.emissiveNode = vec3(1, 0.04, 0.02).mul(step(k + 0.5, lit).mul(9).add(0.02));
      const x = (2 - k) * 0.9, pod = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.45, 0.3), housing); pod.position.set(x, H - 0.85, -0.65); g.add(pod);
      for (const y of [-0.35, 0.35]) { const l = new THREE.Mesh(new THREE.CircleGeometry(0.2, 20).rotateY(Math.PI), lamp); l.position.set(x, H - 0.85 + y, -0.81); g.add(l); }
    }
    g.userData.lights = lit;
  }
  const { pos, rot } = track.pose(0); g.position.set(pos.x, pos.y, pos.z); g.quaternion.set(rot.x, rot.y, rot.z, rot.w);
  return g;
}
