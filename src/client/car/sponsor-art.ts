import * as THREE from 'three/webgpu';
import { SPONSORS } from '../sponsors';

/** The partner's logo for the sponsor skin, as light on black: where it is black, the car's paint shows. One picture is
 *  shared by every car. Upper half: the whole logo, 960 wide. Lower half: the mark on the left, the name on the right. */
export const ART = {
  W: 1024, H: 512,
  /** Centres and sizes in pixels, from the top left. */
  full: { x: 512, y: 128, w: 960, h: 205 }, mark: { x: 150, y: 384, w: 200, h: 221 }, name: { x: 652, y: 384, w: 640, h: 94 },
};
let made: THREE.CanvasTexture | undefined;
export function sponsorArt() {
  if (made) return made;
  const c = document.createElement('canvas'); c.width = ART.W; c.height = ART.H;
  const x = c.getContext('2d')!, tex = (made = new THREE.CanvasTexture(c)); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  x.fillStyle = '#000'; x.fillRect(0, 0, ART.W, ART.H);
  const sp = SPONSORS.find((s) => s.id === 'asosensor'); if (!sp) return tex;
  const img = new Image();
  img.onload = () => {
    const u = img.naturalWidth / 1592, put = (sx: number, sy: number, sw: number, sh: number, b: { x: number; y: number; w: number; h: number }) => x.drawImage(img, sx * u, sy * u, sw * u, sh * u, b.x - b.w / 2, b.y - b.h / 2, b.w, b.h);
    put(0, 0, 1592, 340, ART.full); put(0, 0, 308, 340, ART.mark); put(405, 15, 1187, 175, ART.name); tex.needsUpdate = true;
  };
  img.src = sp.logo; return tex;
}
