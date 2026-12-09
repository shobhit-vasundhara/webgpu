/** Street corners as x, z, radius. Straights and rounded turns are generated between them, in order,
 *  closing back on the start point. Shared by every track built from a rectilinear corner list, so a
 *  new one reuses road geometry already proven not to self-intersect, instead of hand-authoring a curve. */
export function cornerLoop(corners: [number, number, number][], start: [number, number]): [number, number, number][] {
  const out: [number, number, number][] = [], n = corners.length;
  let [px, pz] = start;
  const line = (x: number, z: number) => { const d = Math.hypot(x - px, z - pz), k = Math.max(1, Math.round(d / 30)); for (let i = 1; i <= k; i++) out.push([px + ((x - px) * i) / k, 0, pz + ((z - pz) * i) / k]); px = x; pz = z; };
  out.push([px, 0, pz]);
  corners.forEach(([cx, cz, r], i) => {
    const a = i ? corners[i - 1] : corners[n - 1], b = corners[(i + 1) % n];
    const ux = Math.sign(cx - a[0]), uz = Math.sign(cz - a[1]), vx = Math.sign(b[0] - cx), vz = Math.sign(b[1] - cz);
    line(cx - ux * r, cz - uz * r);
    for (let k = 1; k <= 6; k++) { const t = ((k / 6) * Math.PI) / 2, s = Math.sin(t), c = 1 - Math.cos(t); px = cx - ux * r + ux * r * s + vx * r * c; pz = cz - uz * r + uz * r * s + vz * r * c; out.push([px, 0, pz]); }
  });
  line(start[0], start[1]); out.pop();
  return out;
}
