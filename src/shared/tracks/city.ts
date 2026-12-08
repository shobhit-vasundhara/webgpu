import type { TrackDef } from '../track';

/** Street corners as x, z, radius. Straights and arcs are generated between them. */
const CORNERS: [number, number, number][] = [
  [-400, 300, 48], [-150, 300, 42], [-150, 110, 40], [120, 110, 46], [120, 380, 44], [420, 380, 58],
  [420, -60, 42], [220, -60, 40], [220, -330, 46], [-60, -330, 34], [-60, -450, 34], [-400, -450, 52],
];
function streets(): [number, number, number][] {
  const out: [number, number, number][] = [], n = CORNERS.length;
  let [px, pz] = [-400, -160];
  const line = (x: number, z: number) => { const d = Math.hypot(x - px, z - pz), k = Math.max(1, Math.round(d / 30)); for (let i = 1; i <= k; i++) out.push([px + ((x - px) * i) / k, 0, pz + ((z - pz) * i) / k]); px = x; pz = z; };
  out.push([px, 0, pz]);
  CORNERS.forEach(([cx, cz, r], i) => {
    const a = i ? CORNERS[i - 1] : CORNERS[n - 1], b = CORNERS[(i + 1) % n];
    const ux = Math.sign(cx - a[0]), uz = Math.sign(cz - a[1]), vx = Math.sign(b[0] - cx), vz = Math.sign(b[1] - cz);
    line(cx - ux * r, cz - uz * r);
    for (let k = 1; k <= 6; k++) { const t = ((k / 6) * Math.PI) / 2, s = Math.sin(t), c = 1 - Math.cos(t); px = cx - ux * r + ux * r * s + vx * r * c; pz = cz - uz * r + uz * r * s + vz * r * c; out.push([px, 0, pz]); }
  });
  line(-400, -160); out.pop();
  return out;
}
export const city: TrackDef = {
  id: 'city', name: 'Neon District', subtitle: 'Wet downtown streets at midnight', theme: 'city',
  laps: 2, halfWidth: 8, shoulder: 1.6, shoulderSurface: 'concrete', wetness: 0.85, points: streets(),
  sections: [{ from: 0.63, to: 0.675, kind: 'tunnel' }],
};
