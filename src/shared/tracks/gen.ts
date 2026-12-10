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

/** One piece of a lap: a straight of `s` metres, or an arc of radius `r` turning `a` degrees (+ left). `y`
 *  is the height gained over the piece. `fit` limits which straights may change length to close the loop. */
export type Piece = { s: number; y?: number; fit?: boolean } | { r: number; a: number; y?: number };

/** Lays the pieces end to end like a turtle and closes the loop exactly: the turns must add up to a full
 *  circle, and the straights (or only those marked `fit`) absorb the leftover gap. Corners are true arcs, so
 *  every radius on the plan is the radius drivers get. Returns points about 6 m apart, starting at the line. */
export function circuit(pieces: Piece[], start: [x: number, y: number, z: number], heading: number): [number, number, number][] {
  const turn = pieces.reduce((t, p) => t + ('a' in p ? p.a : 0), 0);
  if (Math.abs(Math.abs(turn) - 360) > 1e-6) throw new Error(`turns add up to ${turn} degrees, not 360`);
  const lay = (list: Piece[]) => {
    let x = start[0], z = start[2], h = heading;
    const pts: [number, number, number, number][] = [[x, 0, z, 0]], dirs: [number, number][] = [];
    let run = 0, climb = 0;
    for (const p of list) {
      const len = 's' in p ? p.s : (Math.abs(p.a) * Math.PI / 180) * p.r, k = Math.max(1, Math.round(len / 6)), y0 = climb;
      climb += p.y ?? 0;
      if ('s' in p) dirs.push([Math.cos(h), Math.sin(h)]);
      for (let e = 1; e <= k; e++) {
        const u = e / k;
        if ('s' in p) { x += (Math.cos(h) * p.s) / k; z += (Math.sin(h) * p.s) / k; }
        else {
          // The road's left is (sin h, -cos h): the centre of a left turn lies that way, a right turn's opposite.
          // Rotating about it by -a keeps the car moving forward and swings the heading the same amount.
          const da = (-(p.a * Math.PI) / 180) / k, sg = Math.sign(p.a), cx = x + Math.sin(h) * p.r * sg, cz = z - Math.cos(h) * p.r * sg;
          const rx = x - cx, rz = z - cz, c = Math.cos(da), s = Math.sin(da);
          x = cx + rx * c - rz * s; z = cz + rx * s + rz * c; h += da;
        }
        pts.push([x, y0 + (climb - y0) * u, z, run + (len * e) / k]);
      }
      run += len;
    }
    return { pts, dirs, end: [x, z] as const, run, climb };
  };
  // Close the gap with the smallest total change to the allowed straights (all of them unless some are
  // marked fit): least squares, so the correction spreads out and every piece keeps roughly its planned length.
  const first = lay(pieces), straights = pieces.map((p, i) => ('s' in p ? i : -1)).filter((i) => i >= 0);
  const marked = straights.filter((i) => (pieces[i] as { fit?: boolean }).fit), free = marked.length ? marked : straights;
  const dir = (i: number) => first.dirs[straights.indexOf(i)];
  let m00 = 0, m01 = 0, m11 = 0;
  for (const i of free) { const [dx, dz] = dir(i); m00 += dx * dx; m01 += dx * dz; m11 += dz * dz; }
  const ex = start[0] - first.end[0], ez = start[2] - first.end[1], det = m00 * m11 - m01 * m01;
  if (Math.abs(det) < 0.05) throw new Error('the adjustable straights all point the same way');
  const lx = (m11 * ex - m01 * ez) / det, lz = (m00 * ez - m01 * ex) / det;
  const fixed = pieces.map((p, i) => (free.includes(i) ? { ...p, s: (p as { s: number }).s + dir(i)[0] * lx + dir(i)[1] * lz } : p));
  const bad = free.filter((i) => (fixed[i] as { s: number }).s < 20);
  if (bad.length) {
    const plan = free.map((i) => `#${i} heading ${Math.round((Math.atan2(dir(i)[1], dir(i)[0]) * 180) / Math.PI)} -> ${(fixed[i] as { s: number }).s.toFixed(0)} m`).join(', ');
    throw new Error(`loop does not close with sensible straights: gap ${ex.toFixed(0)}, ${ez.toFixed(0)} m; ${plan}`);
  }
  const done = lay(fixed);
  // Any height left over is spread evenly over the lap, so the loop also closes vertically.
  const pts = done.pts.slice(0, -1).map(([x, y, z, r]) => [x, start[1] + y - (done.climb * r) / done.run, z] as [number, number, number]);
  return pts;
}
