// Simplifies photoscanned boulders into small instanced props, and copies the Basis transcoder.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { weld, simplify, textureCompress, meshopt, prune } from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import { mkdir, cp } from 'node:fs/promises';
await MeshoptSimplifier.ready; await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
await mkdir('public/assets/props', { recursive: true });
for (const [id, tris] of [['namaqualand_boulder_05', 420], ['rock_09', 400]]) {
  const doc = await io.read(`assets-src/raw/models/${id}/model.gltf`);
  let n = 0; for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) n += p.getIndices().getCount() / 3;
  await doc.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: tris / n, error: 0.2 }), prune(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [512, 512], quality: 82 }), meshopt({ encoder: MeshoptEncoder }));
  await io.write(`public/assets/props/${id}.glb`, doc);
}
await cp('node_modules/three/examples/jsm/libs/basis', 'public/basis', { recursive: true });
