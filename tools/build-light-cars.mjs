// Makes light.glb beside each car's lod0.glb: the player's own car on the Lite and Low tiers. Same parts, materials and
// artwork, about a third of the triangles and half-size textures. Also mini.glb, from lod2: rivals far down the road there. Usage: build-light-cars.mjs [id…], every car by default.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize, meshopt, prune, textureCompress, unpartition, weld, weldPrimitive } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { existsSync, readdirSync, statSync } from 'node:fs';
import sharp from 'sharp';

const ROOT = 'public/assets/car', TARGET = 60000, MINI = 4000;
const WHOLE = ['p918', 'senna']; // their reflections change with any thinning: only the textures get lighter
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const dirs = process.argv.length > 2 ? process.argv.slice(2).map((id) => (id === 'concept' ? '.' : id)) : ['.', ...readdirSync(ROOT)].filter((d) => existsSync(`${ROOT}/${d}/lod0.glb`));
const count = (doc) => doc.getRoot().listMeshes().reduce((a, m) => a + m.listPrimitives().reduce((b, p) => b + p.getIndices().getCount() / 3, 0), 0);

/** Fewer triangles, counting a change in the shading as an error too: judged on shape alone, flat panels lost the points
 *  that carry their curve and their reflections showed dents. */
function thin(p, ratio, error, weight, flags) {
  const P = p.getAttribute('POSITION'), N = p.getAttribute('NORMAL'), I = p.getIndices(), idx = new Uint32Array(I.getArray());
  if (ratio >= 1 || !N) return;
  const [out] = MeshoptSimplifier.simplifyWithAttributes(idx, new Float32Array(P.getArray()), 3, new Float32Array(N.getArray()), 3, [weight, weight, weight], null, Math.floor((idx.length * ratio) / 3) * 3, error, flags);
  if (out.length) p.setIndices(I.clone().setArray(out));
}
/** Every triangle with corners of its own, so that no edge can be removed. */
const loose = (p) => p.getIndices().getCount() > 6000 && p.getAttribute('POSITION').getCount() > p.getIndices().getCount() / 3 * 1.2;
/** Joins such triangles again: same place and same artwork make one corner, with normals smoothed across all but sharp edges. */
function rejoin(doc, p) {
  const P = p.getAttribute('POSITION').getArray(), I = p.getIndices().getArray(), at = new Map(), face = [];
  for (let i = 0; i < I.length; i++) { const k = [0, 1, 2].map((c) => Math.round(P[I[i] * 3 + c] * 1e4)).join(); if (!at.has(k)) at.set(k, []); at.get(k).push((i / 3) | 0); }
  for (let t = 0; t < I.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => [0, 1, 2].map((q) => P[I[t + k] * 3 + q])), e = [0, 1, 2].map((k) => b[k] - a[k]), f = [0, 1, 2].map((k) => c[k] - a[k]);
    const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]]; face.push({ n, l: Math.hypot(...n) || 1e-12 });
  }
  const acc = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(doc.getRoot().listBuffers()[0]);
  const plain = !['getBaseColorTexture', 'getNormalTexture', 'getMetallicRoughnessTexture', 'getEmissiveTexture', 'getOcclusionTexture'].some((g) => p.getMaterial()[g]());
  for (const s of p.listSemantics()) {
    if (s === 'NORMAL') continue; if (s === 'TANGENT' || (plain && s.startsWith('TEXCOORD'))) { p.setAttribute(s, null); continue; }
    const A = p.getAttribute(s), n = A.getElementSize(), src = A.getArray(), out = new src.constructor(I.length * n);
    for (let i = 0; i < I.length; i++) for (let k = 0; k < n; k++) out[i * n + k] = src[I[i] * n + k];
    p.setAttribute(s, acc(A.getType(), out).setNormalized(A.getNormalized()));
  }
  const nor = new Float32Array(I.length * 3);
  for (let i = 0; i < I.length; i++) {
    const me = face[(i / 3) | 0], s = [0, 0, 0], k = [0, 1, 2].map((c) => Math.round(P[I[i] * 3 + c] * 1e4)).join();
    for (const j of at.get(k)) { const o = face[j]; if ((me.n[0] * o.n[0] + me.n[1] * o.n[1] + me.n[2] * o.n[2]) / (me.l * o.l) > 0.7) for (let c = 0; c < 3; c++) s[c] += o.n[c]; }
    const l = Math.hypot(...s) || 1; for (let c = 0; c < 3; c++) nor[i * 3 + c] = Math.round((s[c] / l) * 500) / 500;
  }
  p.setIndices(acc('SCALAR', Uint32Array.from(I, (_, i) => i))).setAttribute('NORMAL', acc('VEC3', nor)); weldPrimitive(p);
}

for (const dir of dirs) {
  const doc = await io.read(`${ROOT}/${dir}/lod0.glb`), from = count(doc);
  const whole = WHOLE.includes(dir); if (!whole) await doc.transform(dequantize(), weld());
  const paint = (p) => /^(Paint|Glass|Livery)/.test(p.getMaterial()?.getName() ?? '');
  // Bodywork built of loose triangles is left alone: joined up again, its reflections came out wrong.
  const parts = doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives()).filter((p) => !whole && !(paint(p) && loose(p)));
  for (const p of parts) if (loose(p)) rejoin(doc, p);
  // Panels keep their outlines, or light shows through cracks between them, and keep their shading. A dense car gets a
  // second, looser pass; one that is still heavy after it stays heavy, as pressing on tore wheels and dented doors.
  for (let step = 1; step <= 2 && !whole && count(doc) > TARGET * 1.15; step *= 2) {
    const ratio = TARGET / count(doc);
    for (const p of parts) if (p.getIndices().getCount() > 600) thin(p, Math.min(1, ratio * (paint(p) ? 1.5 : 0.8)), (paint(p) ? 0.001 : 0.004) * step, paint(p) ? 1.5 : 0.4, ['LockBorder']);
  }
  await doc.transform(prune({ keepAttributes: true }), textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [512, 512], quality: 86 }), unpartition(), meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizeNormal: 14 }));
  await io.write(`${ROOT}/${dir}/light.glb`, doc);
  const far = await io.read(`${ROOT}/${dir}/lod2.glb`);
  await far.transform(dequantize(), weld());
  for (let step = 1; step <= 8 && count(far) > MINI * 1.2; step *= 2) {
    const ratio = MINI / count(far);
    for (const p of far.getRoot().listMeshes().flatMap((m) => m.listPrimitives())) if (p.getIndices().getCount() > 120) thin(p, ratio, 0.02 * step, 0.2, ['Permissive', 'Prune']);
  }
  await far.transform(prune({ keepAttributes: true }), unpartition(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  await io.write(`${ROOT}/${dir}/mini.glb`, far);
  console.log(dir === '.' ? 'concept' : dir, from | 0, 'to', count(doc) | 0, 'triangles,', Math.round(statSync(`${ROOT}/${dir}/light.glb`).size / 1024), 'KB, mini', count(far) | 0);
}
