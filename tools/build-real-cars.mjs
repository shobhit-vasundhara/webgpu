// Prepares the licensed real-world cars: one material scheme, separate straight wheels, three levels of detail.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { simplifyPrimitive, weldPrimitive, weld, simplify, join, prune, dedup, meshopt, textureCompress, unpartition } from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import draco3d from 'draco3dgltf';
import sharp from 'sharp';
import { mkdir } from 'node:fs/promises';
import { slim } from './car-slim.mjs';

await Promise.all([MeshoptSimplifier.ready, MeshoptEncoder.ready, MeshoptDecoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder, 'draco3d.decoder': await draco3d.createDecoderModule() });
const MID = (1.485 - 1.31) / 2; // midpoint between the simulated axles

/** `part` returns [group, game material] for a source primitive, or null to leave it out. Groups: body, spin, caliper. */
const CARS = {
  m4: { smooth: true, scale: 1, x: 0, y: 0, part: (node, mat) => {
    if (/P_eng/.test(node)) return null;
    if (/^P_brake/.test(node)) return ['caliper', 'Brake'];
    if (/^P_tyre/.test(node)) return ['spin', 'Tire'];
    if (/^P_disc/.test(node)) return ['spin', 'Disc'];
    if (/^P_wheel/.test(node)) return ['spin', 'Wheel Rim'];
    if (mat === 'Meshespiggrill1Mtl' && !/^P_headlights/.test(node)) return ['body', 'Grille'];
    if (mat === 'Mesheswhite41Mtl' && !/^P_taillights/.test(node)) return ['body', 'Grille'];
    return ['body', { Mesheszx1Mtl: 'Paint 1', Mesheslivery1Mtl: 'Paint 1', Meshesblack161Mtl: 'Paint 2 Black', Meshespillars1Mtl: 'Trim', Mesheswindows1Mtl: 'Glass', Meshesheadlight51Mtl: 'Lens', Meshesredlight1Mtl: 'Brakelight', Meshesled111Mtl: 'Headlight' }[mat]];
  } },
  r35: { smooth: true, scale: 1, x: 0, y: 0, part: (node, mat) => {
    if (mat === 'Plate') return null;
    if (/^DoorStep\.001/.test(node)) return ['body', 'Trim'];
    if (/^Rear Bumper Light|^TailightsGlass_Glass_0/.test(node)) return ['body', 'Brakelight Side'];
    if (/^Brakes_/.test(node)) return /^Material/.test(mat) ? ['caliper', mat === 'Material' ? 'Brake' : 'Brake Dark'] : ['spin', { 'Plastic.001': 'Tire', 'Metal.001': 'Wheel Rim', Metal: 'Disc' }[mat]];
    return ['body', { CarPaint: 'Paint 1', Reflective_Plastic: 'Paint 2 Gloss', Window_Glass: 'Glass Dark', Glass: 'Lens', 'Glass.001': 'Lens', Headlight_Emitter: 'Headlight', Taillight_Emitter: 'Brakelight', Plastic: 'Trim', 'Plastic.001': 'Trim', Window_Shading: 'Trim' }[mat]];
  } },
  p911: { scale: 1, x: 0.015, y: 0.63, part: (node, mat) => {
    if (/^(coat|license)$/.test(mat)) return null;
    if (/^Cylinder/.test(node)) return mat === 'Material.001' ? ['caliper', 'Brake'] : ['spin', { rubber: 'Tire', silver: 'Wheel Silver', plastic: 'Wheel Dark' }[mat]];
    if (mat === 'tex_shiny') return ['body', node.startsWith('Plane.001') ? 'Tail' : 'Decal'];
    return ['body', { paint: 'Paint 1', full_black: 'Trim', plastic: 'Trim Plastic', window: 'Glass Dark', glass: 'Lens', lights: 'Headlight', logo: 'Decal' }[mat]];
  } },
  p930: { scale: 0.92, x: 0, y: 0, skip: (x, y, z) => y > 1.36 || (z > 0.85 && y > 0.98), // aerial
    part: (node, mat) => {
    if (/^(DefaultMaterial|Material\.001|plate|930_stickers)$/.test(mat)) return null;
    if (mat === '930_tire') return ['spin', 'Tire'];
    if (mat === '930_rim') return ['spin', 'Wheel Rim'];
    return ['body', { paint: 'Paint 1', black: 'Trim', glass: 'Glass', '930_lights_refraction': (y) => (y > 0.47 ? 'Headglass' : 'Lens'), '930_lights': (y, z) => (z < 0 ? 'Tail' : y > 0.47 ? 'Headglass' : 'Lamp') }[mat]];
  } },
};
/** Normals averaged across faces that meet at less than about 45 degrees. */
function crease(doc, prim) {
  const P = prim.getAttribute('POSITION').getArray(), I = prim.getIndices().getArray(), face = [], at = new Map();
  for (let t = 0; t < I.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => P.slice(I[t + k] * 3, I[t + k] * 3 + 3)), e = [0, 1, 2].map((k) => b[k] - a[k]), f = [0, 1, 2].map((k) => c[k] - a[k]);
    const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]]; face.push({ n, l: Math.hypot(...n) || 1e-12 });
    for (let k = 0; k < 3; k++) { const l = at.get(I[t + k]); if (l) l.push(t / 3); else at.set(I[t + k], [t / 3]); }
  }
  const pos = new Float32Array(I.length * 3), nor = new Float32Array(I.length * 3);
  for (let i = 0; i < I.length; i++) {
    const me = face[(i / 3) | 0], s = [0, 0, 0];
    for (const j of at.get(I[i])) { const o = face[j]; if ((me.n[0] * o.n[0] + me.n[1] * o.n[1] + me.n[2] * o.n[2]) / (me.l * o.l) > 0.7) for (let k = 0; k < 3; k++) s[k] += o.n[k]; }
    const l = Math.hypot(...s) || 1; for (let k = 0; k < 3; k++) { pos[i * 3 + k] = P[I[i] * 3 + k]; nor[i * 3 + k] = s[k] / l; }
  }
  const buffer = doc.getRoot().listBuffers()[0], acc = (t, a) => doc.createAccessor().setType(t).setArray(a).setBuffer(buffer);
  prim.setIndices(acc('SCALAR', Uint32Array.from(I, (_, i) => i))).setAttribute('POSITION', acc('VEC3', pos)).setAttribute('NORMAL', acc('VEC3', nor));
  weldPrimitive(prim);
}
/** Some sources spend hundreds of thousands of triangles on tread. */
function thinTyres(root) {
  let saved = 0;
  for (const m of root.listMeshes()) for (const p of m.listPrimitives()) if (/^Tire/.test(p.getMaterial().getName())) { const n = p.getIndices().getCount() / 3; if (n > 12000) { simplifyPrimitive(p, { simplifier: MeshoptSimplifier, ratio: 5000 / n, error: 0.01 }); saved += n - p.getIndices().getCount() / 3; } }
  return saved;
}
/** The M4 and R35 files store normals in 8 bits, which shows as ripples in glossy paint. Recompute them from the surface,
 *  weighted by area, wherever the result agrees with the author's shading. */
function smooth(v) {
  const key = (p) => `${Math.round(p[0] * 2e4)},${Math.round(p[1] * 2e4)},${Math.round(p[2] * 2e4)}`, keys = v.map((q) => key(q.pos)), at = new Map(), face = [];
  for (let t = 0; t < v.length; t += 3) {
    const [a, b, c] = [v[t].pos, v[t + 1].pos, v[t + 2].pos], e = b.map((x, k) => x - a[k]), f = c.map((x, k) => x - a[k]), n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
    face.push({ n, l: Math.hypot(...n) || 1e-12 }); for (let k = 0; k < 3; k++) { const l = at.get(keys[t + k]); if (l) l.push(t / 3); else at.set(keys[t + k], [t / 3]); }
  }
  v.forEach((q, i) => {
    const s = [0, 0, 0]; for (const j of at.get(keys[i])) { const o = face[j]; if ((o.n[0] * q.nor[0] + o.n[1] * q.nor[1] + o.n[2] * q.nor[2]) / o.l > 0.8) for (let k = 0; k < 3; k++) s[k] += o.n[k]; }
    const l = Math.hypot(...s); if (l > 1e-14 && (s[0] * q.nor[0] + s[1] * q.nor[1] + s[2] * q.nor[2]) / l > 0.985) q.nor = s.map((x) => x / l);
  });
}
const LODS = [{ name: 'lod0', target: 190000, error: 0.00025 }, { name: 'lod1', target: 26000, error: 0.006, far: true }, { name: 'lod2', target: 9000, error: 0.03, far: true }];

for (const [id, car] of Object.entries(CARS)) if (!process.argv[2] || process.argv[2] === id) for (const lod of LODS) {
  const doc = await io.read(`assets-src/cars/${id}.glb`), root = doc.getRoot(), scene = root.listScenes()[0], chunks = new Map();
  for (const e of root.listExtensionsUsed()) if (/draco/.test(e.extensionName)) e.dispose();
  // Every triangle goes into a bucket by destination part and material, in car space.
  for (const n of root.listNodes()) for (const p of n.getMesh()?.listPrimitives() ?? []) {
    const src = p.getMaterial(), to = car.part(n.getName() || n.getParentNode()?.getName() || '', src.getName()); if (!to) continue;
    const m = n.getWorldMatrix(), P = p.getAttribute('POSITION'), N = p.getAttribute('NORMAL'), U = p.getAttribute('TEXCOORD_0'), I = p.getIndices(), e = [];
    const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
    const v = (i) => {
      P.getElement(i, e); const pos = [0, 1, 2].map((k) => (m[k] * e[0] + m[4 + k] * e[1] + m[8 + k] * e[2] + m[12 + k]) * car.scale); pos[0] += car.x; pos[1] += car.y;
      N.getElement(i, e); const nor = [0, 1, 2].map((k) => m[k] * e[0] + m[4 + k] * e[1] + m[8 + k] * e[2]), l = Math.hypot(...nor) || 1;
      return { pos, nor: nor.map((x) => x / l), uv: U ? U.getElement(i, []) : [0, 0] };
    };
    const count = I ? I.getCount() : P.getCount();
    for (let i = 0; i < count; i += 3) {
      const t = [0, 1, 2].map((k) => v(I ? I.getScalar(i + k) : i + k)); if (det < 0) t.reverse();
      const x = (t[0].pos[0] + t[1].pos[0] + t[2].pos[0]) / 3, z = (t[0].pos[2] + t[1].pos[2] + t[2].pos[2]) / 3;
      if (car.skip && t.some((q) => car.skip(...q.pos))) continue;
      const name = typeof to[1] === 'function' ? to[1]((t[0].pos[1] + t[1].pos[1] + t[2].pos[1]) / 3, z) : to[1] ?? src.getName();
      const group = to[0] === 'body' ? 'Body' : `Wheel${z > 0 ? 'Front' : 'Rear'}${x > 0 ? 'L' : 'R'}_${to[0]}`, key = `${group}|${name}|${root.listMaterials().indexOf(src)}`;
      let c = chunks.get(key); if (!c) chunks.set(key, (c = { group, name, src, v: [] })); c.v.push(...t);
    }
  }
  if (car.smooth && !lod.far) for (const c of chunks.values()) if (c.name !== 'Tire') smooth(c.v);
  // Wheel centres from the tyres. A steered display pose is undone: a tyre is thinnest along its axle.
  const hubs = {};
  for (const c of chunks.values()) if (c.name === 'Tire') {
    const lo = [9, 9, 9], hi = [-9, -9, -9]; for (const { pos } of c.v) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], pos[k]); hi[k] = Math.max(hi[k], pos[k]); }
    const at = lo.map((a, k) => (a + hi[k]) / 2); let xx = 0, zz = 0, xz = 0;
    for (const { pos } of c.v) { const x = pos[0] - at[0], z = pos[2] - at[2]; xx += x * x; zz += z * z; xz += x * z; }
    let yaw = 0.5 * Math.atan2(2 * xz, zz - xx); // angle of the thin axis away from X
    if (Math.abs(yaw) < 0.02) yaw = 0;
    hubs[c.group.split('_')[0]] = { at, yaw, r: (hi[1] - lo[1]) / 2 };
  }
  const mean = (k) => (hubs[`Wheel${k}L`].at[2] + hubs[`Wheel${k}R`].at[2]) / 2, shift = MID - (mean('Front') + mean('Rear')) / 2;
  for (const k of ['Front', 'Rear']) { const l = hubs[`Wheel${k}L`], r = hubs[`Wheel${k}R`], x = (l.at[0] - r.at[0]) / 2, y = (l.at[1] + r.at[1]) / 2, z = mean(k); l.home = [x, y, z]; r.home = [-x, y, z]; }
  if (!lod.far) console.log(id, 'shift', shift.toFixed(3), Object.entries(hubs).map(([k, h]) => `${k} ${h.at.map((x) => x.toFixed(3))} r${h.r.toFixed(3)} yaw ${(h.yaw * 57.3).toFixed(1)}`).join(' | '));
  for (const n of root.listNodes()) n.dispose();
  for (const m of root.listMeshes()) m.dispose();
  const groups = {}, mats = {}, buffer = root.listBuffers()[0];
  for (const c of chunks.values()) {
    const hub = hubs[c.group.split('_')[0]], k = `${c.name}|${root.listMaterials().indexOf(c.src)}`;
    const mat = (mats[k] ??= (() => { const x = c.src.clone().setName(c.name); if (c.name === 'Tire') x.setBaseColorTexture(null).setNormalTexture(null).setMetallicRoughnessTexture(null); if (c.name.startsWith('Paint') || c.name.startsWith('Glass')) x.setBaseColorTexture(null).setMetallicRoughnessTexture(null).setNormalTexture(null); return x; })());
    const pos = new Float32Array(c.v.length * 3), nor = new Float32Array(c.v.length * 3), uv = new Float32Array(c.v.length * 2);
    c.v.forEach((q, i) => {
      let p = q.pos, n = q.nor;
      if (hub) {
        p = p.map((x, a) => x - hub.at[a]); const s = Math.sin(hub.yaw), o = Math.cos(hub.yaw), turn = (a) => [a[0] * o - a[2] * s, a[1], a[0] * s + a[2] * o];
        p = turn(p); n = turn(n);
      } else p = [p[0], p[1], p[2] + shift];
      pos.set(p, i * 3); nor.set(n, i * 3); uv.set(q.uv, i * 2);
    });
    const acc = (t, a) => doc.createAccessor().setType(t).setArray(a).setBuffer(buffer), g = (groups[c.group] ??= doc.createNode(c.group).setTranslation(hub ? [hub.home[0], hub.home[1], hub.home[2] + shift] : [0, 0, 0]));
    const prim = doc.createPrimitive().setAttribute('POSITION', acc('VEC3', pos)).setAttribute('NORMAL', acc('VEC3', nor)).setMaterial(mat); if (mat.getBaseColorTexture() || mat.getNormalTexture() || mat.getMetallicRoughnessTexture() || mat.getEmissiveTexture()) prim.setAttribute('TEXCOORD_0', acc('VEC2', uv));
    g.addChild(doc.createNode(c.name).setMesh(doc.createMesh(c.name).addPrimitive(prim)));
  }
  Object.values(groups).forEach((g) => scene.addChild(g));
  if (lod.far) {
    for (const n of root.listNodes()) if (/^(Lens|Decal|Brake)$/.test(n.getName()) || /_caliper$/.test(n.getName())) n.dispose();
    slim(doc);
    // Hard edges split the surface and block simplification, so shading normals are rebuilt afterwards.
    for (const m of root.listMeshes()) for (const p of m.listPrimitives()) p.setAttribute('NORMAL', null);
  }
  const total = [...chunks.values()].reduce((a, c) => a + c.v.length / 3, 0);
  await doc.transform(prune(), dedup({ keepUniqueNames: true }), weld());
  const rest = total - thinTyres(root);
  const ratio = Math.min(1, lod.target / rest);
  if (lod.far) await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio, error: lod.error, lockBorder: false }));
  // Up close, painted panels keep every triangle: reflections show the slightest change. Only over-dense ones are thinned.
  else for (const m of root.listMeshes()) for (const p of m.listPrimitives()) { const paint = /^(Paint|Glass)/.test(p.getMaterial().getName()), n = p.getIndices().getCount() / 3; if (!paint || n > 90000) simplifyPrimitive(p, { simplifier: MeshoptSimplifier, ratio: paint ? 90000 / n : ratio, error: paint ? 0.00005 : lod.error }); }
  if (lod.far) for (const m of root.listMeshes()) for (const p of m.listPrimitives()) crease(doc, p);
  await doc.transform(join({ keepNamed: false, keepMeshes: false }), prune({ keepAttributes: false }));
  await doc.transform(textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024], quality: 88 }), unpartition(), meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizeNormal: 14 }));
  await mkdir(`public/assets/car/${id}`, { recursive: true }); await io.write(`public/assets/car/${id}/${lod.name}.glb`, doc);
  let tris = 0, draws = 0; for (const n of root.listNodes()) for (const p of n.getMesh()?.listPrimitives() ?? []) { tris += p.getIndices().getCount() / 3; draws++; }
  console.log(id, lod.name, 'from', total | 0, 'to', tris | 0, 'triangles,', draws, 'draws');
}
