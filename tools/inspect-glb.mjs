// Prints the node tree, bounds, triangle counts and materials of a GLB.
import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(process.argv[2]);
const f = (v) => v.map((x) => +x.toFixed(2)).join(',');
const walk = (n, d) => {
  const m = n.getMesh();
  let s = '  '.repeat(d) + n.getName() + ' t=' + f(n.getTranslation());
  if (m) {
    const b = getBounds(n);
    s += ` [${f(b.min)} .. ${f(b.max)}] ` + m.listPrimitives().map((p) =>
      `${p.getMaterial()?.getName()}:${(p.getIndices() ?? p.getAttribute('POSITION')).getCount() / 3}`).join(' ');
  }
  console.log(s);
  n.listChildren().forEach((c) => walk(c, d + 1));
};
doc.getRoot().listScenes().forEach((s) => s.listChildren().forEach((c) => walk(c, 0)));
for (const m of doc.getRoot().listMaterials())
  console.log('MAT', m.getName(), f(m.getBaseColorFactor()), 'r', m.getRoughnessFactor(), 'm', m.getMetallicFactor(), m.getAlphaMode(),
    m.getBaseColorTexture()?.getName() ?? '-', m.listExtensions().map((e) => e.extensionName.replace('KHR_materials_', '')).join(','));
for (const t of doc.getRoot().listTextures()) console.log('TEX', t.getName(), t.getSize()?.join('x'), t.getMimeType(), t.getImage().byteLength);
