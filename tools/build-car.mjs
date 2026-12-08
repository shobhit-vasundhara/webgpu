// Prepares the CC BY 4.0 "Car Concept" model for the game:
// strips logos and variants, splits body / spinning wheel / static caliper, merges by material, builds LODs.
import { NodeIO, Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { weld, simplify, join, prune, dedup, flatten, meshopt, textureCompress, unpartition } from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import { slim } from './car-slim.mjs';
import { mkdir } from 'node:fs/promises';

await MeshoptSimplifier.ready; await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const SRC = 'assets-src/car/CarConcept.glb', OUT = 'public/assets/car/';
await mkdir(OUT, { recursive: true });

const DROP = /License|Emblem|Wipers$|Pedal|Floormats|Engine$/;
const DROP_FAR = /^Interior(?!Cage|Rear|Seats|Floor|Dash)|Wipers|Gasket|Handle|Underside|Axles|BrakePad|HoodInterior|InteriorSeatsFrame/;

const LODS = [
  { name: 'lod0', ratio: 0.82, error: 0.0004 },
  { name: 'lod1', ratio: 0.16, error: 0.006, far: true },
  { name: 'lod2', ratio: 0.03, error: 0.03, far: true },
];
for (const lod of LODS) {
  const doc = await io.read(SRC);
  const root = doc.getRoot(), scene = root.listScenes()[0];
  for (const e of root.listExtensionsUsed()) if (/variants/.test(e.extensionName)) e.dispose();

  // Bake every mesh into one of nine flat groups, keeping wheel pivots.
  const groups = {};
  const group = (name, pivot) => (groups[name] ??= doc.createNode(name).setTranslation(pivot ?? [0, 0, 0]));
  const wheels = {}, frames = {};
  for (const n of root.listNodes()) if (/^Wheel(Front|Rear)[LR]$/.test(n.getName())) {
    const m = n.getWorldMatrix(); wheels[n.getName()] = [m[12], m[13], m[14]]; frames[n.getName()] = m.slice();
  }
  const all = [];
  const walk = (n, wheel, killed) => {
    const name = n.getName();
    if (/^Wheel(Front|Rear)[LR]$/.test(name)) wheel = name;
    const dead = DROP.test(name) || (lod.far && DROP_FAR.test(name));
    if (n.getMesh() && !dead) all.push({ n, wheel, matrix: n.getWorldMatrix(), name });
    n.listChildren().forEach((c) => walk(c, wheel, killed));
  };
  scene.listChildren().forEach((c) => walk(c, null));
  // Tyre artwork carries logos: drop it from the shipped files.
  for (const m of root.listMaterials()) if (/^Tire/.test(m.getName())) { m.setBaseColorTexture(null); if (/side/i.test(m.getName())) m.setNormalTexture(null); }
  for (const { n, wheel, matrix, name } of all) {
    const isStatic = wheel && /BrakePad/.test(name);
    const g = wheel ? group(wheel + (isStatic ? '_caliper' : '_spin'), wheels[wheel]) : group('Body');
    const m = matrix.slice();
    if (wheel) {
      m[12] -= wheels[wheel][0]; m[13] -= wheels[wheel][1]; m[14] -= wheels[wheel][2];
      // The source was saved mid-corner: undo the steering angle of the front pair, or the wheels wobble as they spin.
      const x = [frames[wheel][0], frames[wheel][2]], yaw = Math.atan(x[1] / x[0]), c = Math.cos(yaw), k = Math.sin(yaw);
      if (wheel.includes('Front')) for (let i = 0; i < 4; i++) { const a = m[i * 4], b = m[i * 4 + 2]; m[i * 4] = a * c + b * k; m[i * 4 + 2] = b * c - a * k; }
      if (wheel === 'WheelRearL' && /Disc|Rotor/i.test(name + n.getMesh().listPrimitives()[0].getMaterial()?.getName())) m[12] -= 0.095; // modelled outside its caliper
    }
    g.addChild(doc.createNode(name).setMesh(n.getMesh()).setMatrix(m));
  }
  scene.listChildren().forEach((c) => scene.removeChild(c));
  Object.values(groups).forEach((g) => scene.addChild(g));
  await doc.transform(prune(), dedup(), weld());
  await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: lod.ratio, error: lod.error, lockBorder: false }));
  if (lod.far) slim(doc);
  await doc.transform(join({ keepNamed: false, keepMeshes: false, filter: undefined }), prune({ keepAttributes: false }));
  await doc.transform(textureCompress({ encoder: sharp, targetFormat: 'webp', resize: lod.far ? [256, 256] : [1024, 1024], quality: 88 }));
  await doc.transform(unpartition(), meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizeNormal: 14 }));
  await io.write(`${OUT}${lod.name}.glb`, doc);
  let tris = 0, prims = 0;
  for (const n of root.listNodes()) for (const p of n.getMesh()?.listPrimitives() ?? []) { tris += p.getIndices().getCount() / 3; prims++; }
  console.log(lod.name, 'triangles', tris | 0, 'draws', prims);
}
