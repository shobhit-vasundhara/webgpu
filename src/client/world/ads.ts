import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Track } from '../../shared/track';
import type { Heightfield } from './heightfield';
import { circuitKeepOut } from './circuit';
import { SPONSORS, type Sponsor } from '../sponsors';

const W = 12, H = 6, LIFT = 2.6; // board size and clearance, in metres: high enough to clear parked cars and rails
/** Distance from the barrier to the board's centre, and how far it turns from facing traffic toward the road.
 *  Open roads: 25 degrees, far enough out that no edge hangs over the barrier. City: shopfronts start 5.5 m past
 *  the barrier, so boards turn nearly parallel to the road to fit on the pavement. */
const setting = (track: Track) => (track.def.theme === 'city' ? { off: 2.1, turn: 1.22 } : { off: 5.6, turn: 0.44 });

/** Where the boards stand: beside straights a driver can see coming, never in a tunnel, on a bridge, by the start
 *  gantry or across a shortcut's mouth. Pure, so every client places them the same way. */
export function adSpots(track: Track, hf: Heightfield) {
  const n = track.count, L = track.length, { off } = setting(track), spots: { i: number; side: number; brand: number; x: number; z: number }[] = [];
  const kind = (i: number) => track.kindAt((((i % n) + n) % n) / n);
  const gap = (i: number, side: number) => (side > 0 ? track.gapL : track.gapR)[((i % n) + n) % n] === 1;
  const spacing = Math.max(L / 8, 380) / track.step;
  const blocked = track.def.theme === 'circuit' ? circuitKeepOut(track, hf) : undefined; // grandstands and pits
  let last = -Infinity, side = 1;
  for (let i = Math.round(260 / track.step); i < n - Math.round(120 / track.step); i++) {
    if (i - last < spacing || spots.length >= 6) continue;
    let ok = true;
    for (let k = i - Math.round(140 / track.step); k <= i + Math.round(15 / track.step) && ok; k++) if (Math.abs(track.curvature[((k % n) + n) % n]) > 0.0045 || kind(k)) ok = false;
    if (!ok) continue;
    side = -side;
    let s = side, bx = 0, bz = 0;
    for (const pick of [side, -side]) {
      let clear = true;
      for (let k = i - 12; k <= i + 12 && clear; k++) if (gap(k, pick)) clear = false;
      // Solid ground at road height: not over a cliff edge, the sea or into a cutting.
      const lat = pick * (track.wall[i] + off), x = track.px[i] + track.lx[i] * lat, z = track.pz[i] + track.lz[i] * lat, dy = hf.at(x, z) - track.py[i];
      if (blocked && [-7, 0, 7].some((k) => blocked(x + track.tx[i] * k, z + track.tz[i] * k))) clear = false;
      if (clear && dy > -6 && dy < 2.5) { s = pick; bx = x; bz = z; ok = true; break; }
      ok = false;
    }
    if (!ok) continue;
    spots.push({ i, side: s, brand: spots.length % SPONSORS.length, x: bx, z: bz }); last = i;
  }
  return spots;
}

/** Artwork drawn on a canvas: shows straight away with the name in type, then the real logo once it has loaded.
 *  A missing or blocked logo file leaves the type version up, so nothing else depends on it. */
function artwork(sp: Sponsor) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 512;
  const x = c.getContext('2d')!, tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const draw = (logo?: HTMLImageElement) => {
    const g = x.createLinearGradient(0, 0, 1024, 512); g.addColorStop(0, sp.bg[0]); g.addColorStop(1, sp.bg[1]);
    x.fillStyle = g; x.fillRect(0, 0, 1024, 512);
    x.fillStyle = sp.accent; x.fillRect(0, 0, 1024, 14); x.fillRect(0, 498, 1024, 14);
    for (let k = 0; k < 6; k++) { x.globalAlpha = 0.07; x.beginPath(); x.moveTo(700 + k * 70, 512); x.lineTo(860 + k * 70, 0); x.lineTo(890 + k * 70, 0); x.lineTo(730 + k * 70, 512); x.fill(); }
    x.globalAlpha = 1; x.textAlign = 'center'; x.textBaseline = 'middle';
    const alone = !sp.line && !sp.url, mid = alone ? 256 : 190;
    if (logo && logo.naturalWidth) {
      const w = Math.min(alone ? 900 : 840, (logo.naturalWidth / logo.naturalHeight) * 200), h = (w * logo.naturalHeight) / logo.naturalWidth;
      x.drawImage(logo, 512 - w / 2, mid - h / 2, w, h);
    } else { x.fillStyle = sp.ink ?? '#fff'; x.font = '800 150px "Saira Variable", "Arial Narrow", sans-serif'; x.fillText(sp.name.toUpperCase(), 512, mid, 940); }
    if (sp.line) { x.fillStyle = sp.ink ?? '#fff'; x.font = '600 64px "Saira Variable", "Arial Narrow", sans-serif'; x.fillText(sp.line, 512, 345, 940); }
    if (sp.url) { x.fillStyle = sp.accent; x.font = '700 54px "Saira Variable", "Arial Narrow", sans-serif'; x.fillText(sp.url.replace(/^https?:\/\//, '').replace(/\/$/, ''), 512, 432); }
    tex.needsUpdate = true;
  };
  draw();
  const img = new Image(); img.decoding = 'async';
  img.onload = () => draw(img); img.onerror = () => undefined;
  img.src = sp.logo;
  return tex;
}

/** All boards in a handful of draw calls: one textured face mesh per sponsor and one mesh for frames and legs. */
export function buildAds(track: Track, hf: Heightfield, night: boolean): THREE.Group {
  const g = new THREE.Group(), spots = adSpots(track, hf), { turn } = setting(track);
  if (!spots.length) return g;
  const faces: THREE.BufferGeometry[][] = SPONSORS.map(() => []), steel: THREE.BufferGeometry[] = [];
  for (const { i, side, brand, x, z } of spots) {
    const ground = Math.min(hf.at(x, z), track.py[i]), base = track.py[i] + LIFT;
    // Faces oncoming traffic, turned in toward the road so it reads from the driver's line.
    const tx = -track.tx[i], tz = -track.tz[i], ix = -side * track.lx[i], iz = -side * track.lz[i], a = turn;
    const nx = tx * Math.cos(a) + ix * Math.sin(a), nz = tz * Math.cos(a) + iz * Math.sin(a);
    const M = new THREE.Matrix4().makeRotationY(Math.atan2(nx, nz)).setPosition(x, base, z);
    faces[brand].push(new THREE.PlaneGeometry(W, H).translate(0, H / 2, 0.14).applyMatrix4(M));
    steel.push(new THREE.BoxGeometry(W + 0.3, H + 0.3, 0.22).translate(0, H / 2, 0).applyMatrix4(M));
    for (const px of [-W * 0.3, W * 0.3]) steel.push(new THREE.BoxGeometry(0.26, base - ground + 0.6, 0.26).translate(px, -(base - ground) / 2 + 0.3, -0.05).applyMatrix4(M));
  }
  SPONSORS.forEach((sp, k) => {
    if (!faces[k].length) return;
    const tex = artwork(sp);
    const m = new THREE.MeshStandardNodeMaterial({ map: tex, roughness: 0.5, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: night ? 0.9 : 0.3 });
    m.addEventListener('dispose', () => tex.dispose());
    const mesh = new THREE.Mesh(mergeGeometries(faces[k])!, m); mesh.matrixAutoUpdate = false; g.add(mesh);
  });
  const frame = new THREE.Mesh(mergeGeometries(steel)!, new THREE.MeshStandardNodeMaterial({ color: 0x24272b, metalness: 0.6, roughness: 0.5 }));
  frame.castShadow = true; frame.matrixAutoUpdate = false; g.add(frame);
  return g;
}
