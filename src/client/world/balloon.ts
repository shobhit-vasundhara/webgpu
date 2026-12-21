import * as THREE from 'three/webgpu';
import { positionLocal, sin, time, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Track } from '../../shared/track';
import { VIADUCT } from './city';
import type { Heightfield } from './heightfield';
import { isDocks } from './village';
import { SPONSORS, type Sponsor } from '../sponsors';

/** ASO Sensor hot air balloons over the ends of the longest straights, where drivers look anyway. Scenery only. All of
 *  them, baskets and burners included, share one mesh and one picture, so they cost a single draw on every machine. */

const R = 12, COUNT = 3, FOOT = 0.08; // envelope radius in metres; share of the picture kept for the basket's colours
const PATCH = { wicker: 0.1, rope: 0.3, skirt: 0.5, flame: 0.7 };

function spotsOf(track: Track, hf: Heightfield) {
  const n = track.count, at = (i: number) => ((i % n) + n) % n, far = Math.round(320 / track.step), city = track.def.theme === 'city';
  // Straight, open road ahead of every sample, up to 320 m.
  const ahead = Array.from({ length: n }, (_, i) => { let k = 0; while (k < far && Math.abs(track.curvature[at(i + k)]) < 0.004 && track.kindAt(at(i + k) / n) !== 'tunnel') k++; return k; });
  // Every 16 m along the lap: the best place for a balloon at the end of the straight that starts there. Its score is how
  // much of the approach has a free line of sight to it, past hills, woods, the city's blocks and its viaduct.
  const found: { i: number; score: number; x: number; y: number; z: number; yaw: number }[] = [], raise = city ? 74 : 70;
  const seen = (j: number, back: number, x: number, y: number, z: number) => {
    const i = at(j - Math.round(back / track.step)), ax = track.px[i], ay = track.py[i] + 3, az = track.pz[i], L = Math.hypot(x - ax, z - az);
    if (track.kindAt(i / n) === 'tunnel' || (y + 12 - ay) / L > 0.56) return false; // above the top of the screen
    if ((track.tx[i] * (x - ax) + track.tz[i] * (z - az)) / L < 0.94) return false; // the car is not pointing that way yet
    for (let d = 8; d < L; d += 8) {
      const f = d / L, X = ax + (x - ax) * f, Y = ay + (y - 14 - ay) * f, Z = az + (z - az) * f; // to the bottom of the envelope
      if (hf.at(X, Z) + (d > 24 && Math.abs(hf.roadDistance(X, Z)) > 16 ? 9 : 0) > Y) return false;
      if (city && Math.abs(hf.roadDistance(X, Z)) > track.wall[i] + 4 && Y < 80) return false; // behind the house fronts
      if (city && Math.abs(Z - VIADUCT.z) < VIADUCT.half + 4 && Y > VIADUCT.y - 4 && Y < VIADUCT.y + 3) return false;
    }
    return true;
  };
  for (let i = 0; i < n; i += Math.round(16 / track.step)) {
    if (ahead[i] * track.step < 90) continue;
    const j = at(i + ahead[i]); let best: (typeof found)[number] | undefined;
    // In the city it hangs over the street itself, between the house fronts; elsewhere to one side of the road,
    // and at the docks well inland, clear of the cranes.
    for (const lat of city ? [0] : isDocks(track) ? [64, 52] : [38, -38, 22, -22]) {
      const x = track.px[j] + track.lx[j] * lat, z = track.pz[j] + track.lz[j] * lat, y = Math.max(track.py[j] + raise, hf.at(x, z) + 50);
      let score = 0; for (let back = 150; back <= 330; back += 30) if (seen(j, back, x, y, z)) score++;
      // The logo looks at the cars where they see it best, not merely along the road.
      const e = at(j - Math.round(200 / track.step)); if (score && score > (best?.score ?? 0)) best = { i: j, score, x, y, z, yaw: Math.atan2(track.px[e] - x, track.pz[e] - z) };
    }
    if (best) found.push(best);
  }
  found.sort((a, b) => b.score - a.score || a.i - b.i); const taken: typeof found = [];
  for (const f of found) if (taken.length < COUNT && f.score >= 3 && taken.every((o) => { const d = Math.abs(f.i - o.i); return Math.min(d, n - d) > n / (COUNT + 1); })) taken.push(f);
  return taken;
}

function picture(sp: Sponsor) {
  const W = 2048, H = 1024, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d')!, tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; tex.wrapS = THREE.RepeatWrapping;
  const draw = (logo?: HTMLImageElement) => {
    const top = H * (1 - FOOT), gore = W / 24;
    // Upright panels in the brand's blue and white above and below a dark band, which carries the logo.
    for (let k = 0; k < 24; k++) { x.fillStyle = k % 2 ? '#f4f8fb' : sp.accent; x.fillRect(k * gore, 0, gore + 1, top); }
    x.fillStyle = '#08263a'; x.fillRect(0, top * 0.25, W, top * 0.45);
    x.fillStyle = '#ffffff'; x.fillRect(0, top * 0.25 - 10, W, 10); x.fillRect(0, top * 0.7, W, 10);
    x.fillStyle = '#08263a'; x.fillRect(0, 0, W, top * 0.05);
    x.fillStyle = 'rgba(0,0,0,0.16)'; for (let k = 0; k < 24; k++) x.fillRect(k * gore - 1, 0, 2, top); // seams
    x.textAlign = 'center'; x.textBaseline = 'middle';
    for (let k = 0; k < 2; k++) { // front and back, so that no half of a second logo shows beside the first
      const cx = ((k + 0.5) * W) / 2, y = top * 0.27;
      if (logo?.naturalWidth) { // the mark above the name; the file has them side by side
        const u = logo.naturalWidth / 1592;
        x.drawImage(logo, 0, 0, 308 * u, 340 * u, cx - 95, y, 190, 210); x.drawImage(logo, 405 * u, 15 * u, 1187 * u, 175 * u, cx - 285, y + 236, 570, 84);
      } else { x.fillStyle = '#fff'; x.font = '800 130px "Saira Variable", "Arial Narrow", sans-serif'; x.fillText(sp.name, cx, y + 190, 570); }
    }
    ['#7a4f2a', '#22262a', '#08263a', '#ffb347'].forEach((f, k) => { x.fillStyle = f; x.fillRect(k * W * 0.2, top, W * 0.2 + 1, H - top); });
    tex.needsUpdate = true;
  };
  draw(); const img = new Image(); img.onload = () => draw(img); img.onerror = () => undefined; img.src = sp.logo;
  return tex;
}

/** One balloon around the centre of its envelope. */
function shape() {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, patch?: number) => {
    const q = g.index ? g.toNonIndexed() : g, uv = q.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) if (patch === undefined) uv.setY(i, FOOT + uv.getY(i) * (1 - FOOT)); else uv.setXY(i, patch, FOOT / 2);
    parts.push(q);
  };
  const side = new THREE.SplineCurve([[0.17, -1.5], [0.42, -1.18], [0.74, -0.7], [0.96, -0.2], [0.99, 0.2], [0.84, 0.6], [0.5, 0.9], [0.001, 1.0]].map(([a, b]) => new THREE.Vector2(a * R, b * R)));
  add(new THREE.LatheGeometry(side.getSpacedPoints(24), 48).rotateY(-Math.PI / 2)); // one of the two logos faces +z, toward the cars
  const mouth = -1.5 * R, basket = mouth - 5;
  add(new THREE.CylinderGeometry(0.17 * R, 0.14 * R, 1.1, 24, 1, true).translate(0, mouth - 0.5, 0), PATCH.skirt);
  add(new THREE.BoxGeometry(2.6, 1.7, 2.6).translate(0, basket, 0), PATCH.wicker);
  add(new THREE.BoxGeometry(2.85, 0.22, 2.85).translate(0, basket + 0.9, 0), PATCH.rope);
  for (const a of [-1, 1]) for (const b of [-1, 1]) {
    const from = new THREE.Vector3(a * 1.2, basket + 0.8, b * 1.2), to = new THREE.Vector3(a * 1.3, mouth - 0.6, b * 1.3), l = to.clone().sub(from);
    add(new THREE.CylinderGeometry(0.05, 0.05, l.length(), 5).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), l.clone().normalize())).translate(...from.add(to).multiplyScalar(0.5).toArray()), PATCH.rope);
  }
  add(new THREE.ConeGeometry(0.35, 1.8, 8).translate(0, basket + 3.4, 0), PATCH.flame);
  return mergeGeometries(parts)!;
}

export function buildBalloons(track: Track, hf: Heightfield, night: boolean): THREE.Group {
  const g = new THREE.Group(), sp = SPONSORS.find((s) => s.id === 'asosensor'), spots = sp ? spotsOf(track, hf) : [];
  if (!sp || !spots.length) return g;
  const one = shape(), tex = picture(sp);
  const all = mergeGeometries(spots.map((s) => one.clone().applyMatrix4(new THREE.Matrix4().makeRotationY(s.yaw).setPosition(s.x, s.y, s.z))))!; one.dispose();
  // Lit from inside at night, like a real one with its burner on.
  const m = new THREE.MeshStandardNodeMaterial({ map: tex, roughness: 0.75, side: THREE.DoubleSide, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: night ? 0.75 : 0.22 });
  m.positionNode = positionLocal.add(vec3(sin(time.mul(0.23)).mul(1.2), sin(time.mul(0.41)).mul(0.9), sin(time.mul(0.17)).mul(1.2))) as any;
  m.addEventListener('dispose', () => tex.dispose());
  const mesh = new THREE.Mesh(all, m); mesh.frustumCulled = false; mesh.name = 'balloons'; mesh.userData.spots = spots; g.add(mesh);
  return g;
}
