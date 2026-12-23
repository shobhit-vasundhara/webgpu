// Adds a car from a dropped-in .glb with no hand tuning: measures it, finds its wheels, glass and paint, builds the game's
// three levels of detail and registers it in src/shared/cars-auto.json.
// Usage: node tools/import-car.mjs [file.glb or folder ...]     (default cars-inbox; moves each file to assets-src/cars/<id>.glb)
//        node tools/import-car.mjs --rebuild <id>             (measures and builds again from assets-src/cars/<id>.glb)
//        node tools/import-car.mjs --remove <id>              (takes the car out of the game)
// Optional <file>.json next to the .glb overrides anything chosen here: id, name, tagline, stars, flip (true when it
// comes out backwards), rot (quarter turns), scale, mass, topSpeed, torque, paint (material name), glass/drop (lists of
// material names), paintable (true: the body takes garage paint instead of keeping its artwork), factoryPaint (paint id it
// starts in), wheelInset (metres: the tyres' inner face, when body panels spin with a wheel), rearLikeFront (rear tyres
// copy the front ones when measured wrong), lamps (list of { mat, as, from, to, below }: triangles of that material between
// those z and under that height, in metres, become the game material `as`: Brakelight, Brakelight Clear for white artwork, Lamp, Lens), and the CarSpec fields.
import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import draco3d from 'draco3dgltf';
import { readFile, writeFile, mkdir, rename, rm, copyFile, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { basename, dirname, join } from 'node:path';

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'draco3d.decoder': await draco3d.createDecoderModule() });
const REGISTRY = 'src/shared/cars-auto.json', BUILT_IN = new Set(['concept', 'm4', 'p911', 'p930', 'r35', 'e36', 's14', 'jzx100', 'amr23', 'mcqueen', 'c8', 'm3gtr', 'gt3rs', 'rx7', 'rs5', 'roadster', 'sian', 'svj', 'agera', 'mcl35', 'supersport', 'auto']);
const registry = async () => JSON.parse(await readFile(REGISTRY, 'utf8').catch(() => '[]'));
const save = (list) => writeFile(REGISTRY, JSON.stringify(list, null, 2) + '\n');

const FRONT = /head.?(light|lamp)|front|grill|grille|hood|bonnet|wind(shield|screen)|splitter|(^|[^a-z])f(l|r)([^a-z]|$)/i;
const REAR = /tail.?(light|lamp)|rear|brake.?light|stop.?light|exhaust|muffler|tail.?pipe|trunk|boot|spoiler|diffuser|reverse|(^|[^a-z])r(l|r)([^a-z]|$)/i;
const GLASS = /glass|window|wind(shield|screen)|vidro|vitre|cristal|scheibe|(^|[^a-z])glas([^a-z]|$)/i, NOT_GLASS = /light|lamp|head|tail|lens|indicator|signal|mirror|interior|int_|red|orange|amber/i;
const PLATE = /plate|licen[cs]e|placa|kennz/i, EXHAUST = /exhaust|muffler|tail.?pipe|auspuff|escape/i;

/** Every triangle of the source, in its own space, with its material. */
async function load(file) {
  const doc = await io.read(file), tris = [], mats = new Map();
  for (const n of doc.getRoot().listNodes()) for (const p of n.getMesh()?.listPrimitives() ?? []) {
    if (p.getMode() !== 4) continue; // only triangles: sketch edges come as lines
    const mat = p.getMaterial(), name = mat?.getName() ?? '', node = n.getName() || n.getParentNode()?.getName() || '';
    if (!mats.has(name)) mats.set(name, { name, nodes: new Set(), blend: mat?.getAlphaMode() === 'BLEND', alpha: mat?.getBaseColorFactor()[3] ?? 1, tex: !!mat?.getBaseColorTexture() });
    mats.get(name).nodes.add(node);
    const m = n.getWorldMatrix(), P = p.getAttribute('POSITION'), I = p.getIndices(), e = [], count = I ? I.getCount() : P.getCount();
    const w = (i) => { P.getElement(I ? I.getScalar(i) : i, e); return [0, 1, 2].map((k) => m[k] * e[0] + m[4 + k] * e[1] + m[8 + k] * e[2] + m[12 + k]); };
    for (let i = 0; i + 2 < count; i += 3) tris.push({ v: [w(i), w(i + 1), w(i + 2)], mat: name, node });
  }
  return { doc, tris, mats };
}

/** Finds the four wheels of a car standing on y = 0, centred in x, nose toward +z. A tyre's tread faces point straight
 *  away from its axle, so each face that points sideways-free votes for an axle (radius, z) on a circle resting on the
 *  corner's lowest point; the tread's many faces agree where the body's few don't. */
function wheels(tris, half, len) {
  const out = [], k = len / 4.5;
  for (const sz of [1, -1]) {
    // Both ends of an axle vote together, mirrored onto +x.
    const T = tris.filter((t) => Math.abs(t.c[0]) > half * 0.25 && t.c[2] * sz > len * 0.1 && t.c[1] < len * 0.28);
    if (!T.length) throw new Error('no geometry where a wheel should be');
    const low = span(T, (t) => Math.min(t.v[0][1], t.v[1][1], t.v[2][1]))[0], votes = new Map();
    for (const t of T) {
      const [nx, ny, nz] = t.n; if (Math.abs(nx) > 0.3) continue;
      const l = Math.hypot(ny, nz);
      for (const s of [1, -1]) {
        const y = (s * ny) / l, z = (s * nz) / l, r = (t.c[1] - low) / (1 + y); if (!(r > 0.12 * k && r < 0.7 * k)) continue;
        const hz = t.c[2] - r * z; if (hz * sz < len * 0.1) continue;
        const key = `${Math.round(r / (0.01 * k))},${Math.round(hz / (0.02 * k))}`, v = votes.get(key) ?? { n: 0, r: 0, z: 0 };
        v.n++; v.r += r; v.z += hz; votes.set(key, v);
      }
    }
    const cands = [];
    for (const key of votes.keys()) {
      const [ri, zi] = key.split(',').map(Number); let n = 0, r = 0, z = 0;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const v = votes.get(`${ri + a},${zi + b}`); if (v) { n += v.n; r += v.r; z += v.z; } }
      cands.push({ n, r: r / n, z: z / n });
    }
    cands.sort((a, b) => b.n - a.n);
    // A tyre has tread all the way round; a bumper or a fender that happens to agree does not.
    const cover = (c) => {
      const y0 = low + c.r, bins = new Set();
      for (const t of T) {
        const dy = t.c[1] - y0, dz = t.c[2] - c.z, d = Math.hypot(dy, dz); if (Math.abs(d - c.r) > c.r * 0.07 || Math.abs(t.n[0]) > 0.3) continue;
        if (Math.abs((t.n[1] * dy + t.n[2] * dz) / d) < 0.8) continue;
        bins.add(Math.floor(((Math.atan2(dy, dz) + Math.PI) / (2 * Math.PI)) * 24));
      }
      return bins.size;
    };
    let best = null;
    for (const c of cands.slice(0, 40)) {
      if (best && c.n * 1 < best.score) break;
      const bins = cover(c), score = c.n * (bins / 24) ** 2; if (!best || score > best.score) best = { ...c, score, cover: bins };
    }
    if (!best) throw new Error('could not find a wheel');
    // Most models have the tyre as a piece of its own: then its box gives radius, axle and width exactly. The vote above
    // can settle on a rim lip (350Z, NSX) or land well off the axle (Nano), and only decides when there is no such piece.
    const tyre = roundPiece(tris, best, low, k);
    if (tyre) { for (const sx of [1, -1]) out.push({ side: sx, end: sz, y: tyre.y, z: tyre.z, r: tyre.r, x0: sx > 0 ? tyre.x0 : -tyre.x1, x1: sx > 0 ? tyre.x1 : -tyre.x0, votes: best.n, cover: 24, exact: true }); continue; }
    const { r, z: hz } = best, y0 = low + r;
    // The tyre's width: tread faces on that circle (upper half: the floor is not tread), both sides mirrored onto +x and
    // weighted by area. The tread is the dense band furthest out; suspension arms, inner wheel tubs and fender liners that
    // also happen to sit on the circle are thinner and further in. Both sides get the same band, so the car stays square.
    const BIN = 0.01 * k, hist = new Map();
    for (const t of T) {
      if (t.c[1] <= y0 || Math.abs(t.n[0]) >= 0.3 || Math.abs(Math.hypot(t.c[1] - y0, t.c[2] - hz) - r) >= r * 0.05) continue;
      // Spread over the face's whole span across the car: a low-poly tyre's tread is a few faces as wide as the tyre.
      const xs = t.v.map((p) => Math.abs(p[0])), lo = Math.floor(Math.min(...xs) / BIN), hi = Math.floor(Math.max(...xs) / BIN);
      for (let b = lo; b <= hi; b++) hist.set(b, (hist.get(b) ?? 0) + t.a / (hi - lo + 1));
    }
    const bins = [...hist.keys()].sort((a, b) => b - a), peak = Math.max(...hist.values());
    let outer = bins[0], inner = outer, gap = 0;
    for (const b of bins) { if (hist.get(b) >= peak * 0.12) break; outer = b - 1; } // stray specks outside the tyre
    inner = outer;
    for (let b = outer; b > outer - 0.5 * k / BIN; b--) {
      if ((hist.get(b) ?? 0) >= peak * 0.06) { inner = b; gap = 0; } else if (++gap * BIN > 0.025 * k) break;
    }
    let xo = (outer + 1) * BIN, xi = inner * BIN;
    if (!Number.isFinite(xo)) { xo = half; xi = half * 0.6; }
    xi = Math.min(xo - 0.14 * k, Math.max(xi, xo - 0.42 * k)); // real tyres: 14 to 42 cm across
    for (const sx of [1, -1]) out.push({ side: sx, end: sz, y: y0, z: hz, r, x0: sx > 0 ? xi - 0.02 * k : -xo - 0.02 * k, x1: sx > 0 ? xo + 0.02 * k : -xi + 0.02 * k, votes: best.n, cover: best.cover });
  }
  // One end found and the other not: look again there for a tyre of about the same size, further from a vote that missed.
  const known = out.find((w) => w.exact);
  if (known) for (const w of out.filter((q) => !q.exact)) {
    const tyre = roundPiece(tris, { r: known.r * 0.92, z: w.z }, w.y - w.r, k, 0.4);
    if (tyre) Object.assign(w, { y: tyre.y, z: tyre.z, r: tyre.r, x0: w.side > 0 ? tyre.x0 : -tyre.x1, x1: w.side > 0 ? tyre.x1 : -tyre.x0, exact: true });
  }
  return out;
}
/** The tyre near a voted axle: the largest connected piece on the car's left that is a full circle seen from the side. */
function roundPiece(tris, near, low, k, reach = 0.25) {
  const ids = new Map(), up = [], pts = [], find = (a) => { while (up[a] !== a) a = up[a] = up[up[a]]; return a; };
  for (const t of tris) {
    if (!t.v.some((p) => p[0] > 0.2 * k && p[1] < 0.95 * k && Math.abs(p[2] - near.z) < 0.9 * k)) continue;
    const i = t.v.map((p) => { const key = `${t.node}|${t.mat}|${Math.round((p[0] / k) * 2000)},${Math.round((p[1] / k) * 2000)},${Math.round((p[2] / k) * 2000)}`; let n = ids.get(key); if (n === undefined) { ids.set(key, (n = up.length)); up.push(n); pts.push(p); } return n; });
    up[find(i[1])] = find(i[0]); up[find(i[2])] = find(i[0]);
  }
  const pieces = new Map(); pts.forEach((p, i) => { const r = find(i), l = pieces.get(r); if (l) l.push(p); else pieces.set(r, [p]); });
  let best = null;
  for (const l of pieces.values()) {
    if (l.length < 24) continue;
    const [x0, x1] = span(l, (p) => p[0]), [y0, y1] = span(l, (p) => p[1]), [z0, z1] = span(l, (p) => p[2]), r = (y1 - y0 + z1 - z0) / 4, y = (y0 + y1) / 2, z = (z0 + z1) / 2;
    if (x0 < 0.1 * k || x1 - x0 < 0.08 * k || x1 - x0 > 0.65 * k || Math.abs(y1 - y0 - (z1 - z0)) > r * 0.1) continue;
    if (r < near.r * 0.95 || r > near.r * 1.6 || r > 0.7 * k || Math.abs(z - near.z) > reach * k || y0 > low + 0.06 * k) continue;
    const round = new Set(); for (const p of l) if (Math.hypot(p[1] - y, p[2] - z) > r * 0.88) round.add(Math.floor(((Math.atan2(p[1] - y, p[2] - z) + Math.PI) / (2 * Math.PI)) * 15.999));
    if (round.size === 16 && (!best || r > best.r)) best = { r, y, z, x0, x1 };
  }
  return best;
}
/** Triangles with centre and unit normal, for wheels(). */
const faces = (list) => list.map(({ v, mat, node }) => {
  const e = [0, 1, 2].map((k) => v[1][k] - v[0][k]), f = [0, 1, 2].map((k) => v[2][k] - v[0][k]), n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], l = Math.hypot(...n) || 1;
  return { v, mat, node, c: [0, 1, 2].map((k) => (v[0][k] + v[1][k] + v[2][k]) / 3), n: n.map((x) => x / l), a: l / 2 };
});

/** min and max of f over a list too long for Math.min(...list). */
const span = (list, f) => { let lo = Infinity, hi = -Infinity; for (const x of list) { const v = f(x); if (v < lo) lo = v; if (v > hi) hi = v; } return [lo, hi]; };
const slug = (s) => s.toLowerCase().replace(/\.glb$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'car';
const title = (s) => s.replace(/\.glb$/i, '').replace(/[_-]+/g, ' ').replace(/\s+\(\d+\)$/, '').replace(/\b\w/g, (c) => c.toUpperCase()).trim();

/** Materials that are a ground or shadow plane under the car: flat, at the very bottom, wider than everything else. */
function grounds(tris, over) {
  const out = new Set(), by = new Map();
  for (const t of tris) { let l = by.get(t.mat); if (!l) by.set(t.mat, (l = [])); l.push(t); }
  const bounds = (list) => [0, 1, 2].map((k) => span(list, (t) => Math.min(t.v[0][k], t.v[1][k], t.v[2][k]))[0]).concat([0, 1, 2].map((k) => span(list, (t) => Math.max(t.v[0][k], t.v[1][k], t.v[2][k]))[1]));
  for (const [mat, list] of by) {
    if (over.paint === mat || list.length > 2000) continue;
    const rest = tris.filter((t) => t.mat !== mat); if (!rest.length) continue;
    const a = bounds(list), b = bounds(rest), flat = a[4] - a[1] < (b[4] - b[1]) * 0.15, wide = a[3] - a[0] >= (b[3] - b[0]) * 1.2 && a[5] - a[2] >= (b[5] - b[2]) * 1.2;
    if (flat && wide && a[1] <= b[1] + (b[4] - b[1]) * 0.05) out.add(mat);
  }
  return out;
}
async function measure(src, over) {
  const { doc, tris: raw, mats } = await load(src), ground = grounds(raw, over), tris = raw.filter((t) => !ground.has(t.mat) && !over.drop?.includes(t.mat)) /* dropped parts (backdrops) don't count toward size */, all = tris.flatMap((t) => t.v);
  const ext = [0, 1, 2].map((k) => span(all, (p) => p[k])), lo = ext.map((e) => e[0]), hi = ext.map((e) => e[1]);
  const size = hi.map((h, k) => h - lo[k]);
  // Length goes along z. Then the nose: names of lamps, grilles and exhausts say which end is which.
  let rot = over.rot ?? (size[0] > size[2] * 1.1 ? 1 : 0);
  const turned = (p, q) => { const c = [p[0] - (lo[0] + hi[0]) / 2, p[1] - lo[1], p[2] - (lo[2] + hi[2]) / 2], car = { rot: q }; turnPoint(car, c); return c; };
  if (over.rot === undefined && over.flip === undefined) {
    let vote = 0;
    for (const t of tris) { const z = turned(t.v[0], rot)[2], s = `${t.node} ${t.mat}`; if (FRONT.test(s)) vote += Math.sign(z); if (REAR.test(s)) vote -= Math.sign(z); }
    if (vote < 0) rot += 2;
  } else if (over.flip) rot += 2;
  rot %= 4;
  // Metres: kept when the source already has a car's length, else set from the wheelbase.
  const pts = all.map((p) => turned(p, rot)), zs = span(pts, (p) => p[2]), len0 = zs[1] - zs[0], half0 = span(pts, (p) => Math.abs(p[0]))[1];
  let scale = over.scale;
  if (!scale) {
    if (len0 > 3.2 && len0 < 6.2) scale = 1;
    else { const k = 4.5 / len0, w = wheels(faces(tris.map((t) => ({ ...t, v: t.v.map((p) => turned(p, rot).map((x) => x * k)) }))), half0 * k, len0 * k); scale = (k * 2.7) / Math.abs(w[0].z - w[2].z); } // a typical wheelbase
  }
  const sp = pts.map((p) => p.map((x) => x * scale)), half = half0 * scale, len = len0 * scale;
  const w = wheels(faces(tris.map((t) => ({ ...t, v: t.v.map((p) => turned(p, rot).map((x) => x * scale)) }))), half, len), zMid = (w[0].z + w[1].z + w[2].z + w[3].z) / 4;
  for (const x of w) x.z -= zMid;
  // Materials: glass and plates by name (or clear untextured film high on the car); the largest remaining surface is the paint.
  const area = new Map(), centreY = new Map(), side = new Map();
  for (const t of tris) {
    const v = t.v.map((p) => turned(p, rot).map((x) => x * scale)), c = [0, 1, 2].map((k) => (v[0][k] + v[1][k] + v[2][k]) / 3); c[2] -= zMid;
    if (w.some((x) => Math.hypot(c[1] - x.y, c[2] - x.z) < x.r * 1.03 && c[0] > x.x0 && c[0] < x.x1)) continue;
    const e = [0, 1, 2].map((k) => v[1][k] - v[0][k]), f = [0, 1, 2].map((k) => v[2][k] - v[0][k]);
    const a = Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]) / 2;
    centreY.set(t.mat, (centreY.get(t.mat) ?? 0) + a * c[1]); area.set(t.mat, (area.get(t.mat) ?? 0) + a);
    if (c[1] > 0.45) side.set(t.mat, (side.get(t.mat) ?? 0) + a); // paint is what shows above the sills
  }
  const H = span(sp, (p) => p[1])[1], glass = [], drop = [], exhaust = [];
  for (const m of mats.values()) {
    const names = `${m.name} ${[...m.nodes].join(' ')}`, y = (centreY.get(m.name) ?? 0) / (area.get(m.name) || 1);
    if (PLATE.test(names)) drop.push(m.name);
    else if (!NOT_GLASS.test(m.name) && ((GLASS.test(names) && (m.blend || m.alpha < 0.95 || /glass|vidro|vitre|cristal|scheibe/i.test(m.name))) || (m.blend && m.alpha < 0.8 && !m.tex && y > H * 0.6))) glass.push(m.name);
    else if (EXHAUST.test(names)) exhaust.push(m.name);
  }
  const paint = over.paint ?? [...side].filter(([k]) => !glass.includes(k) && !drop.includes(k)).sort((a, b) => b[1] - a[1])[0]?.[0];
  // The build scales, turns, then adds x, y, z: those move the source's floor centre to the origin, axles centred.
  const mid = [(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2]; turnPoint({ rot }, mid);
  // wheelInset: the tyre's inner face, metres from the middle, when a wide arch or brake drew body panels into the wheel.
  // rearLikeFront: the rear tyres were measured off the body; give them the front tyres' size and track.
  if (over.rearLikeFront) for (const t of w) if (t.end < 0 && !t.exact) { const f = w.find((q) => q.end > 0 && q.side === t.side); Object.assign(t, { r: f.r, y: f.y, x0: f.x0, x1: f.x1 }); }
  if (over.wheelInset) for (const t of w) if (!t.exact) { if (t.side > 0) t.x0 = Math.max(t.x0, over.wheelInset); else t.x1 = Math.min(t.x1, -over.wheelInset); }
  return {
    doc, info: { scale, rot, x: -mid[0] * scale, y: -mid[1] * scale, z: -mid[2] * scale - zMid, wheels: w, glass: over.glass ?? glass, drop: over.drop ?? [...drop, ...ground], exhaust, paint, ...(over.paintable ? { paintable: true } : {}), ...(over.lamps ? { lamps: over.lamps } : {}) },
  };
}
function turnPoint(car, p) {
  const q = ((car.rot % 4) + 4) % 4, [x, z] = [p[0], p[2]];
  if (q === 1) { p[0] = z; p[2] = -x; } else if (q === 2) { p[0] = -x; p[2] = -z; } else if (q === 3) { p[0] = -z; p[2] = x; }
}

/** Body extent and exhaust tip of the built car, in game space. */
async function built(id) {
  const doc = await io.read(`public/assets/car/${id}/lod0.glb`), body = doc.getRoot().listNodes().find((n) => n.getName() === 'Body'), b = getBounds(body);
  let exhaust;
  const ex = body.listChildren().find((n) => n.getName() === 'Exhaust');
  if (ex) {
    const m = ex.getWorldMatrix(), P = ex.getMesh().listPrimitives()[0].getAttribute('POSITION'), v = [];
    for (let i = 0; i < P.getCount(); i++) { const e = P.getElement(i, []); v.push([0, 1, 2].map((k) => m[k] * e[0] + m[4 + k] * e[1] + m[8 + k] * e[2] + m[12 + k])); }
    const z = Math.min(...v.map((q) => q[2])), tip = v.filter((q) => q[2] < z + 0.05), x = tip.reduce((a, q) => a + q[0], 0) / tip.length;
    const spread = Math.max(...tip.map((q) => q[0])) - Math.min(...tip.map((q) => q[0])), y = tip.reduce((a, q) => a + q[1], 0) / tip.length;
    exhaust = spread > 0.5 ? [Math.max(...tip.map((q) => Math.abs(q[0]))) - 0.05, y, z] : [Math.abs(x), y, z, x >= 0 ? 1 : -1];
  }
  return { hull: { halfWidth: +Math.max(-b.min[0], b.max[0]).toFixed(2), front: +b.max[2].toFixed(2), rear: +(-b.min[2]).toFixed(2) }, exhaust };
}

let saving = Promise.resolve();
async function add(id, src, over, extras) {
  console.log(`[cars] ${id}: measuring`);
  const { info } = await measure(src, over);
  await mkdir('assets-src/cars/auto', { recursive: true });
  await writeFile(`assets-src/cars/auto/${id}.json`, JSON.stringify(info, null, 2) + '\n');
  console.log(`[cars] ${id}: scale ${info.scale.toFixed(3)}, ${info.rot} quarter turns, tyres r ${info.wheels.map((w) => w.r.toFixed(2)).join('/')}, paint "${info.paint}", glass ${JSON.stringify(info.glass)}`);
  console.log(`[cars] ${id}: building levels of detail`);
  for (const tool of ['build-real-cars', 'build-light-cars']) console.log((await promisify(execFile)('node', [`tools/${tool}.mjs`, id], { maxBuffer: 1 << 26 })).stdout.trim());
  const { hull, exhaust } = await built(id);
  const wb = Math.abs(info.wheels[0].z - info.wheels[2].z), big = hull.front + hull.rear;
  const spec = {
    id, name: extras.title ? title(extras.title) : title(basename(src)), tagline: 'Imported car', livery: true, kit: 'street', model: id, hull,
    mass: Math.round(900 + big * 110), torque: 820, gears: [3.2, 2.3, 1.75, 1.38, 1.12, 0.92], finalDrive: 3.5,
    drag: 0.6, downforce: 2, gripFront: 1.78, gripRear: 1.8, driveFront: 0, topSpeed: 230, nitroThrust: 7.4, driftAngle: 0.75,
    stats: { speed: 0.85, acceleration: 0.85, handling: Math.min(1, 0.5 + wb / 8), drift: 0.75, nitro: 0.8 },
    ...(exhaust ? { exhaust } : {}), stars: 0,
    ...(extras.author ? { credit: `“${extras.title ?? title(basename(src))}” by ${extras.author.replace(/\s*\(http.*\)$/, '')}${extras.license ? `, ${extras.license.replace(/\s*\(http.*\)$/, '')}` : ''}.` } : {}),
  };
  for (const [k, v] of Object.entries(over)) if (!['rot', 'flip', 'scale', 'paint', 'glass', 'drop', 'id', 'paintable', 'factoryPaint', 'wheelInset', 'rearLikeFront', 'lamps'].includes(k)) spec[k] = v;
  if (over.paintable) { spec.livery = false; if (over.factoryPaint) spec.paint = over.factoryPaint; }
  // One at a time: several cars may be building at once. A rebuilt car keeps its place in the list.
  await (saving = saving.then(async () => { const list = await registry(), at = list.findIndex((c) => c.id === id); if (at < 0) list.push(spec); else list[at] = spec; await save(list); }));
  console.log(`[cars] ${id}: added as “${spec.name}” (${hull.front + hull.rear} m long)`);
}

const args = process.argv.slice(2);
if (args[0] === '--measure') { // dry run: what an import would decide
  for (const f of args.slice(1)) { const { info } = await measure(f, JSON.parse(await readFile(f.replace(/\.glb$/i, '.override.json'), 'utf8').catch(() => '{}'))); console.log(basename(f), JSON.stringify({ ...info, wheels: info.wheels.map((w) => Object.fromEntries(Object.entries(w).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(3) : v]))) })); }
} else if (args[0] === '--remove') {
  for (const id of args.slice(1)) {
    await save((await registry()).filter((c) => c.id !== id));
    await rm(`assets-src/cars/auto/${id}.json`, { force: true }); await rm(`public/assets/car/${id}`, { recursive: true, force: true }); await rm(`assets-src/cars/${id}.glb`, { force: true });
    console.log(`[cars] ${id}: removed`);
  }
} else if (args[0] === '--rebuild') {
  const queue = args.slice(1);
  await Promise.all([0, 1, 2, 3].map(async () => { while (queue.length) {
    const id = queue.shift(), src = `assets-src/cars/${id}.glb`, over = JSON.parse(await readFile(`assets-src/cars/${id}.override.json`, 'utf8').catch(() => '{}'));
    const extras = (await io.read(src)).getRoot().getAsset().extras ?? {};
    await add(id, src, over, extras).catch((e) => { console.error(`[cars] ${id} failed: ${e.message}`); process.exitCode = 1; });
  } }));
} else {
  const files = (await Promise.all((args.length ? args : ['cars-inbox']).map(async (a) => (await stat(a)).isDirectory() ? (await readdir(a)).filter((f) => /\.glb$/i.test(f)).map((f) => join(a, f)) : [a]))).flat();
  if (!files.length) console.log('[cars] nothing in cars-inbox');
  for (const file of files) {
    const side = file.replace(/\.glb$/i, '.json'), over = JSON.parse(await readFile(side, 'utf8').catch(() => '{}'));
    const extras = (await io.read(file)).getRoot().getAsset().extras ?? {};
    let id = over.id ?? slug(extras.title ?? basename(file)); if (BUILT_IN.has(id)) id += '-2';
    const src = `assets-src/cars/${id}.glb`;
    await copyFile(file, src);
    if (existsSync(side)) await copyFile(side, `assets-src/cars/${id}.override.json`);
    try {
      await add(id, src, over, extras);
      await rm(file); await rm(side, { force: true });
    } catch (e) {
      await mkdir(join(dirname(file), 'failed'), { recursive: true }); await rename(file, join(dirname(file), 'failed', basename(file)));
      await rm(src, { force: true }); await rm(`public/assets/car/${id}`, { recursive: true, force: true }); await rm(`assets-src/cars/auto/${id}.json`, { force: true });
      console.error(`[cars] ${basename(file)} failed: ${e.message}. Moved to cars-inbox/failed.`); process.exitCode = 1;
    }
  }
}
