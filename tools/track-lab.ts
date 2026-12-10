// Layout check for every track, or the ones named: length, tightest corner, steepest grade, closest pass
// between unrelated stretches, shortcut geometry, and a plan view PNG. Usage: npx tsx tools/track-lab.ts [outdir] [id...]
import sharp from 'sharp';
import { getTrack, TRACKS } from '../src/shared/tracks';
import type { Path, Track } from '../src/shared/track';

const [dir = '.', ...only] = process.argv.slice(2);

export function check(t: Track) {
  const n = t.count, lap = (a: number, b: number) => { const d = Math.abs(a - b) * t.step; return Math.min(d, t.length - d); };
  let minR = Infinity, maxGrade = 0, clear = Infinity, clearAt = [0, 0];
  for (let i = 0; i < n; i++) { minR = Math.min(minR, 1 / Math.max(1e-6, Math.abs(t.curvature[i]))); maxGrade = Math.max(maxGrade, Math.abs(t.ty[i])); }
  for (let i = 0; i < n; i += 2) for (let j = i + 2; j < n; j += 2) {
    if (lap(i, j) < 160) continue;
    const d = Math.hypot(t.px[i] - t.px[j], t.pz[i] - t.pz[j]) - t.wall[i] - t.wall[j];
    if (d < clear) { clear = d; clearAt = [i, j]; }
  }
  const paths = t.paths.map((p) => pathCheck(t, p));
  return { id: t.def.id, length: Math.round(t.length), minRadius: +minR.toFixed(1), maxGrade: +(maxGrade * 100).toFixed(1), clearance: +clear.toFixed(1), clearAt: clearAt.map((i) => +(i / n).toFixed(3)), corners: corners(t), paths };
}

function pathCheck(t: Track, p: Path) {
  let minR = Infinity, grade = 0, clear = Infinity;
  for (let i = 0; i < p.count; i++) {
    minR = Math.min(minR, 1 / Math.max(1e-6, Math.abs(p.curvature[i])));
    grade = Math.max(grade, Math.abs(p.ty[i]));
    // Away from the junctions the shortcut must stay well clear of every part of the main road.
    if (i * p.step < 45 || (p.count - 1 - i) * p.step < 45) continue;
    for (let j = 0; j < t.count; j++) clear = Math.min(clear, Math.hypot(p.px[i] - t.px[j], p.pz[i] - t.pz[j]) - t.wall[j] - p.wall[i]);
  }
  const saved = p.span - p.length;
  return { length: Math.round(p.length), skips: Math.round(p.span), saves: Math.round(saved), minRadius: +minR.toFixed(1), maxGrade: +(grade * 100).toFixed(1), clearance: +clear.toFixed(1) };
}

/** Corners as lap fraction, turn in degrees (+ left) and tightest radius: a quick read of the rhythm. */
function corners(t: Track) {
  const out: string[] = []; let i = 0;
  while (i < t.count) {
    if (Math.abs(t.curvature[i]) < 1 / 260) { i++; continue; }
    const sign = Math.sign(t.curvature[i]); let turn = 0, k = 0, tight = 0;
    while (i + k < t.count && Math.sign(t.curvature[i + k]) === sign && Math.abs(t.curvature[i + k]) >= 1 / 400) { turn += t.curvature[i + k] * t.step; tight = Math.max(tight, Math.abs(t.curvature[i + k])); k++; }
    if (Math.abs(turn) > 0.25) out.push(`${(i / t.count).toFixed(2)}:${Math.round((turn * 180) / Math.PI)}°/r${Math.round(1 / tight)}`);
    i += k;
  }
  return out;
}

function plan(t: Track) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < t.count; i++) { x0 = Math.min(x0, t.px[i]); x1 = Math.max(x1, t.px[i]); z0 = Math.min(z0, t.pz[i]); z1 = Math.max(z1, t.pz[i]); }
  const pad = 60, W = 1100, k = W / Math.max(x1 - x0 + pad * 2, z1 - z0 + pad * 2), X = (x: number) => (x - x0 + pad) * k, Z = (z: number) => (z - z0 + pad) * k;
  const line = (px: ArrayLike<number>, pz: ArrayLike<number>, n: number, close: boolean) => Array.from({ length: n }, (_, i) => `${i ? 'L' : 'M'}${X(px[i]).toFixed(1)} ${Z(pz[i]).toFixed(1)}`).join('') + (close ? 'Z' : '');
  let ymin = Infinity, ymax = -Infinity; for (let i = 0; i < t.count; i++) { ymin = Math.min(ymin, t.py[i]); ymax = Math.max(ymax, t.py[i]); }
  const segs: string[] = [];
  for (let i = 0; i < t.count; i += 2) {
    const j = (i + 2) % t.count, c = Math.min(1, Math.abs(t.curvature[i]) * 30), e = (t.py[i] - ymin) / Math.max(1, ymax - ymin);
    segs.push(`<line x1="${X(t.px[i])}" y1="${Z(t.pz[i])}" x2="${X(t.px[j])}" y2="${Z(t.pz[j])}" stroke="rgb(${Math.round(60 + 195 * c)},${Math.round(200 - 150 * c)},${Math.round(90 + 140 * e)})" stroke-width="${Math.max(2, t.def.halfWidth * 2 * k)}" stroke-linecap="round"/>`);
  }
  const marks: string[] = [];
  for (let f = 0; f < 1; f += 0.1) { const i = Math.floor(f * t.count); marks.push(`<text x="${X(t.px[i]) + 8}" y="${Z(t.pz[i]) - 8}" font-size="18" fill="#fff" font-family="sans-serif">${f.toFixed(1)}</text>`); }
  const paths = t.paths.map((p) => `<path d="${line(p.px, p.pz, p.count, false)}" stroke="#ff8a00" stroke-width="${Math.max(2, p.halfWidth * 2 * k)}" fill="none" stroke-dasharray="10 6"/>`);
  const s = `<rect x="${X(t.px[0]) - 7}" y="${Z(t.pz[0]) - 7}" width="14" height="14" fill="#fff"/>`;
  const H = Math.round((z1 - z0 + pad * 2) * k);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round((x1 - x0 + pad * 2) * k)}" height="${H}"><rect width="100%" height="100%" fill="#14161a"/>${segs.join('')}${paths.join('')}${s}${marks.join('')}<text x="12" y="${H - 14}" font-size="16" fill="#aaa" font-family="sans-serif">${t.def.name}: ${Math.round(t.length)} m, height ${Math.round(ymin)}-${Math.round(ymax)} m (blue high), red = tight</text></svg>`;
}

for (const id of only.length ? only : Object.keys(TRACKS)) {
  const t = getTrack(id), r = check(t);
  console.log(JSON.stringify(r));
  await sharp(Buffer.from(plan(t))).png().toFile(`${dir}/plan_${id}.png`);
}
