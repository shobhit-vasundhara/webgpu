// Turns the photoscanned trees (millions of triangles) into models light enough to stand beside the road on the /ultra page.
// Bark is simplified. Leaves are thinned: a share of the real twigs is kept, each redrawn as one flat card in its own place and
// grown to fill in for its neighbours. How deep each twig sits in the crown is stored as shade. -> public/assets/ultra/trees
import { mkdir, readFile } from 'node:fs/promises';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const ROOT = new URL('../', import.meta.url).pathname, OUT = ROOT + 'public/assets/ultra/trees/';
const JOBS = [ // output, scan, variant, leaf cards, bark triangles, most a twig may grow
  ['fir_a', 'fir_tree_01', 0, 9000, 5200, 1.5], ['fir_b', 'fir_tree_01', 1, 8000, 4600, 1.5],
  ['broad_a', 'jacaranda_tree', 0, 13000, 7000, 2.4], ['broad_b', 'tree_small_02', 0, 11000, 5000, 3], ['broad_c', 'island_tree_01', 0, 11000, 5000, 3],
];
const meta = JSON.parse(await readFile(ROOT + 'public/assets/ultra/plants/meta.json'));
await mkdir(OUT, { recursive: true }); await MeshoptSimplifier.ready; await MeshoptEncoder.ready;
const only = process.argv[2];
for (const job of JOBS) if (!only || job[0] === only) await build(...job);

async function build(name, id, variant, cards, barkTris, grow) {
  const dir = ROOT + (id === 'fir_tree_01' ? 'assets-src/ultra/raw/models/' : 'assets-src/raw/models/') + id + '/';
  const g = JSON.parse(await readFile(dir + 'model.gltf')), bufs = await Promise.all(g.buffers.map((b) => readFile(dir + b.uri)));
  const node = g.nodes.filter((n) => n.mesh !== undefined)[variant]; if (node.rotation || node.scale || node.matrix) console.log(name, 'node transform ignored:', JSON.stringify([node.rotation, node.scale, node.matrix]));
  const read = (i) => { const a = g.accessors[i], v = g.bufferViews[a.bufferView], b = bufs[v.buffer], T = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array }[a.componentType], n = a.count * { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type], at = b.byteOffset + (v.byteOffset ?? 0) + (a.byteOffset ?? 0); return new T(b.buffer.slice(at, at + n * T.BYTES_PER_ELEMENT)); };
  const prims = g.meshes[node.mesh].primitives.map((p) => ({ mat: g.materials[p.material], I: Uint32Array.from(read(p.indices)), P: read(p.attributes.POSITION), N: read(p.attributes.NORMAL), U: read(p.attributes.TEXCOORD_0) }));
  let top = 0; for (const p of prims) for (let i = 1; i < p.P.length; i += 3) top = Math.max(top, p.P[i]);
  const k = meta[name].height / (top * 1.02), H = top * k;
  for (const p of prims) for (let i = 0; i < p.P.length; i++) p.P[i] *= k;
  const doc = new Document(), buffer = doc.createBuffer(), mesh = doc.createMesh(name); doc.createScene().addChild(doc.createNode(name).setMesh(mesh));
  const image = async (uri, alpha) => { let s = sharp(await readFile(dir + uri)).resize(1024, 1024).removeAlpha(); if (alpha) s = sharp(await s.toBuffer()).joinChannel(await sharp(alpha).resize(1024, 1024).greyscale().extractChannel(0).toBuffer()); return s.webp({ quality: 86, alphaQuality: 90, exact: true }).toBuffer(); };
  const add = (label, tex, o) => {
    const m = doc.createMaterial(label).setBaseColorTexture(doc.createTexture(label).setImage(tex).setMimeType('image/webp')), q = doc.createPrimitive().setMaterial(m).setIndices(doc.createAccessor().setBuffer(buffer).setType('SCALAR').setArray(o.idx));
    for (const [key, type, arr] of [['POSITION', 'VEC3', o.pos], ['NORMAL', 'VEC3', o.nor], ['TEXCOORD_0', 'VEC2', o.uv], ['COLOR_0', 'VEC3', o.col]]) q.setAttribute(key, doc.createAccessor().setBuffer(buffer).setType(type).setArray(Float32Array.from(arr)));
    mesh.addPrimitive(q);
  };
  const uriOf = (m) => g.images[g.textures[m.pbrMetallicRoughness.baseColorTexture.index].source].uri;

  // --- Leaves ---
  const leaf = prims.find((p) => p.mat.alphaMode === 'BLEND'), twigs = id === 'fir_tree_01' ? sprays(leaf, k) : pieces(leaf).map((list) => card(leaf, list)).filter(Boolean);
  const total = twigs.reduce((a, t) => a + t.area, 0);
  // Chosen at random, the larger ones more often, from a fixed seed.
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const kept = twigs.map((t) => [Math.log(rnd()) / t.area, t]).sort((a, b) => b[0] - a[0]).slice(0, cards).map((x) => x[1]);
  const size = Math.min(grow, Math.sqrt((total * 0.8) / kept.reduce((a, t) => a + t.area, 0)));
  // Shade: how much crown lies between a twig and open sky, over a spread of directions.
  const cell = H / 36, grid = new Map(), key = (x, y, z) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  for (const t of twigs) { const q = key(...t.c); grid.set(q, (grid.get(q) ?? 0) + t.area); }
  const dirs = Array.from({ length: 22 }, (_, i) => { const y = 1 - (i / 21) * 1.35, r = Math.sqrt(Math.max(0, 1 - y * y)), a = i * 2.39996; return [Math.cos(a) * r, y, Math.sin(a) * r, 0.4 + Math.max(0, y)]; });
  const open = (c) => { let s = 0, w = 0; for (const [x, y, z, f] of dirs) { let thick = 0; for (let d = 1; d < 14; d++) thick += grid.get(key(c[0] + x * d * cell, c[1] + y * d * cell, c[2] + z * d * cell)) ?? 0; s += f * Math.exp(-thick / (cell * cell) * 0.33); w += f; } return s / w; };
  const base = twigs.reduce((a, t) => Math.min(a, t.c[1]), Infinity), L = { pos: [], nor: [], uv: [], col: [], idx: [] };
  for (const t of kept) {
    const o = open(t.c), at = L.pos.length / 3, out = unit([t.c[0], (t.c[1] - (base + H) / 2) * 0.5 + H * 0.06, t.c[2]]), face = cross(t.du, t.dv), fl = unit(face), sgn = dot(fl, out) < 0 ? -1 : 1, n = unit([0, 1, 2].map((i) => fl[i] * sgn * 0.45 + out[i]));
    for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { L.pos.push(...[0, 1, 2].map((i) => t.c[i] + (t.du[i] * (a - 0.5) + t.dv[i] * (b - 0.5)) * size)); L.nor.push(...n); L.uv.push(t.u0 + (t.u1 - t.u0) * a, t.v0 + (t.v1 - t.v0) * b); L.col.push(o, Math.min(1, Math.hypot(t.c[0], t.c[2]) / (H * 0.25)), 1); }
    L.idx.push(at, at + 1, at + 2, at, at + 2, at + 3);
  }
  L.idx = Uint32Array.from(L.idx); add('leaf', await image(uriOf(leaf.mat), ROOT + `assets-src/ultra/raw/alpha/${id}.png`), L);

  // --- Trunk and branches --- twigs too thin to see are left out, the rest simplified.
  const bark = prims.filter((p) => p !== leaf), all = bark.reduce((a, p) => a + p.I.length / 3, 0); let tris = 0;
  for (const p of bark) {
    const parts = pieces(p).map((l) => [l, extent(p, l)]).sort((a, b) => b[1] - a[1]), big = parts.slice(0, Math.max(40, Math.ceil(parts.length * 0.06))).filter(([, e]) => e > H * 0.03).flatMap(([l]) => l);
    if (!big.length) continue;
    const want = Math.max(900, Math.round(barkTris * Math.max(0.2, (p.I.length / 3) / all))), I = new Uint32Array(big.length * 3); big.forEach((t, i) => I.set(p.I.subarray(t * 3, t * 3 + 3), i * 3));
    // Welding by position first lets it close the texture seams that would otherwise stop it.
    const [J] = I.length / 3 > want ? MeshoptSimplifier.simplifySloppy ? tidy(p, I, want) : [I] : [I];
    const map = new Map(), o = { pos: [], nor: [], uv: [], col: [], idx: new Uint32Array(J.length) }, T = p.mat.pbrMetallicRoughness.baseColorTexture.extensions?.KHR_texture_transform;
    J.forEach((v, i) => { let q = map.get(v); if (q === undefined) { map.set(v, (q = map.size)); const c = [p.P[v * 3], p.P[v * 3 + 1], p.P[v * 3 + 2]]; o.pos.push(...c); o.nor.push(p.N[v * 3], p.N[v * 3 + 1], p.N[v * 3 + 2]); o.uv.push(p.U[v * 2] * (T?.scale?.[0] ?? 1) + (T?.offset?.[0] ?? 0), p.U[v * 2 + 1] * (T?.scale?.[1] ?? 1) + (T?.offset?.[1] ?? 0)); o.col.push(open(c), 0, 0); } o.idx[i] = q; });
    tris += J.length / 3; add('bark', await image(uriOf(p.mat)), o);
  }
  await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  const bytes = await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder }).writeBinary(doc);
  await (await import('node:fs/promises')).writeFile(OUT + name + '.glb', bytes);
  console.log(name, 'twigs', twigs.length, 'kept', kept.length, 'grown', size.toFixed(2), 'bark tris', tris, (bytes.length / 1024) | 0, 'KB');
}
function tidy(p, I, want) { const [J, e] = MeshoptSimplifier.simplify(I, p.P, 3, want * 3, 0.02, []); return J.length / 3 > want * 1.6 ? MeshoptSimplifier.simplifySloppy(I, p.P, 3, null, want * 3, 0.03) : [J, e]; }

/** Triangle lists of the loose pieces of a mesh. */
function pieces({ I, P }) {
  const par = Uint32Array.from({ length: P.length / 3 }, (_, i) => i), find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (let i = 0; i < I.length; i += 3) { const a = find(I[i]); par[find(I[i + 1])] = a; par[find(I[i + 2])] = a; }
  const m = new Map(); for (let i = 0; i < I.length; i += 3) { const r = find(I[i]), l = m.get(r); if (l) l.push(i / 3); else m.set(r, [i / 3]); }
  return [...m.values()];
}
function extent({ I, P }, list) { const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (const t of list) for (let j = 0; j < 3; j++) for (let a = 0; a < 3; a++) { const v = P[I[t * 3 + j] * 3 + a]; lo[a] = Math.min(lo[a], v); hi[a] = Math.max(hi[a], v); } return Math.hypot(...hi.map((v, a) => v - lo[a])); }
/** The flat card that best fits a twig: position as a linear function of its texture coordinates, by least squares. */
function card({ I, P, U }, list) {
  const vs = new Set(); let area = 0;
  for (const t of list) { const [a, b, c] = [0, 1, 2].map((j) => { const v = I[t * 3 + j]; vs.add(v); return [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]; }); area += Math.hypot(...cross(sub(b, a), sub(c, a))) / 2; }
  const n = vs.size; let mu = 0, mv = 0; const mp = [0, 0, 0]; let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
  for (const v of vs) { const x = U[v * 2], y = U[v * 2 + 1]; mu += x / n; mv += y / n; for (let a = 0; a < 3; a++) mp[a] += P[v * 3 + a] / n; u0 = Math.min(u0, x); u1 = Math.max(u1, x); v0 = Math.min(v0, y); v1 = Math.max(v1, y); }
  let uu = 0, uv = 0, vv = 0; const pu = [0, 0, 0], pv = [0, 0, 0];
  for (const v of vs) { const x = U[v * 2] - mu, y = U[v * 2 + 1] - mv; uu += x * x; uv += x * y; vv += y * y; for (let a = 0; a < 3; a++) { const d = P[v * 3 + a] - mp[a]; pu[a] += x * d; pv[a] += y * d; } }
  const det = uu * vv - uv * uv; if (!(det > 1e-12 * (uu + vv) ** 2) || area < 1e-7) return null;
  const A = [0, 1, 2].map((a) => (pu[a] * vv - pv[a] * uv) / det), B = [0, 1, 2].map((a) => (pv[a] * uu - pu[a] * uv) / det), cu = (u0 + u1) / 2 - mu, cv = (v0 + v1) / 2 - mv;
  return { area, u0, u1, v0, v1, du: A.map((x) => x * (u1 - u0)), dv: B.map((x) => x * (v1 - v0)), c: mp.map((m, a) => m + A[a] * cu + B[a] * cv) };
}
/** The fir scan models each needle. Its picture also holds whole twigs, so every stem gets one or two of those in its place. */
function sprays(p, k) {
  const pics = [[0.31, 0.65, 0.40, 0.775], [0.63, 0.96, 0.455, 0.83], [0.65, 0.94, 0.04, 0.37], [0.19, 0.43, 0.045, 0.31]], out = []; let n = 0;
  for (const list of pieces(p)) {
    if (list.length < 20) continue; // a needle
    const vs = new Set(); for (const t of list) for (let j = 0; j < 3; j++) vs.add(p.I[t * 3 + j]);
    const q = [...vs].map((v) => [p.P[v * 3], p.P[v * 3 + 1], p.P[v * 3 + 2]]), m = [0, 1, 2].map((a) => q.reduce((s, x) => s + x[a], 0) / q.length), d = q.map((x) => sub(x, m));
    const main = (skip) => { let v = [0.3, 0.5, 0.81]; for (let i = 0; i < 24; i++) { const w = [0, 0, 0]; for (const x of d) { const y = skip ? sub(x, skip.map((e) => e * dot(x, skip))) : x, c = dot(y, v); for (let a = 0; a < 3; a++) w[a] += y[a] * c; } v = unit(w); } return v; };
    let ax = main(); const on = d.map((x) => dot(x, ax)), lo = on.reduce((a, b) => Math.min(a, b)), hi = on.reduce((a, b) => Math.max(a, b)), far = (t) => Math.hypot(m[0] + ax[0] * t, m[2] + ax[2] * t);
    const mid = m.map((x, a) => x + ax[a] * (lo + hi) / 2); if (far(lo) > far(hi)) ax = ax.map((x) => -x); // the tip points away from the trunk
    const side = main(ax), up = cross(ax, side), L = Math.max(0.28 * k, (hi - lo) * 1.2);
    for (const turn of [0, 1.15]) { const u = pics[n++ % pics.length], w = L * ((u[1] - u[0]) / (u[3] - u[2])), b = side.map((x, a) => x * Math.cos(turn) + up[a] * Math.sin(turn)); out.push({ area: L * w * 0.4, u0: u[0], u1: u[1], v0: u[2], v1: u[3], du: b.map((x) => x * w), dv: ax.map((x) => -x * L), c: mid }); }
  }
  return out;
}
function sub(a, b) { return a.map((x, i) => x - b[i]); } function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; } function unit(a) { const l = Math.hypot(...a) || 1; return a.map((x) => x / l); }
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
