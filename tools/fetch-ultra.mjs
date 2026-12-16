// Downloads the higher-resolution CC0 sources for the /ultra route from Poly Haven into assets-src/ultra/raw (git-ignored).
// Then: node tools/build-ultra.mjs, node tools/bake-impostors.mjs ultra.
import { mkdir, writeFile, access, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const ROOT = new URL('../assets-src/ultra/raw/', import.meta.url).pathname;
const UA = { 'User-Agent': 'asset-fetch/1.0' };
const TEXTURES = ['asphalt_04', 'leafy_grass', 'aerial_grass_rock', 'rock_face_03', 'gravel_floor_02', 'coast_sand_rocks_02', 'concrete_wall_008', 'snow_02'];
const HDRIS = ['qwantani_sunset_puresky', 'table_mountain_2_puresky', 'kloofendal_48d_partly_cloudy_puresky', 'qwantani_night_puresky'];
const MODELS = ['grass_medium_01', 'grass_medium_02', 'grass_bermuda_01', 'fir_tree_01'];

const exists = (p) => access(p).then(() => true, () => false);
async function save(url, rel) {
  const out = join(ROOT, rel);
  if (await exists(out)) return;
  await mkdir(dirname(out), { recursive: true });
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  const buf = Buffer.from(await r.arrayBuffer());
  await writeFile(out + '.part', buf); await rename(out + '.part', out); // a broken download never looks finished
  console.log(rel, (buf.length / 1e6).toFixed(1) + ' MB');
}
const files = async (id) => (await fetch(`https://api.polyhaven.com/files/${id}`, { headers: UA })).json();

for (const id of TEXTURES) {
  const f = await files(id);
  for (const [key, name] of [['Diffuse', 'diff'], ['nor_gl', 'nor']]) await save(f[key]['2k'].jpg.url, `tex/${id}/${name}.jpg`);
}
for (const id of HDRIS) await save((await files(id)).hdri['8k'].hdr.url, `hdri/${id}.hdr`);
for (const id of MODELS) {
  const g = (await files(id)).gltf['1k'].gltf;
  await save(g.url, `models/${id}/model.gltf`);
  for (const [p, i] of Object.entries(g.include)) await save(i.url, `models/${id}/${p}`);
}
// Leaf transparency ships as a separate picture, which the glTF files leave out. Trees are rebuilt with it by build-ultra-trees.mjs.
for (const [id, key] of Object.entries({ fir_tree_01: 'twig_alpha', jacaranda_tree: 'leaves_alpha', tree_small_02: 'leaves_alpha', island_tree_01: 'leaves_alpha' })) {
  const f = await files(id), k = f[key] ? key : Object.keys(f).find((n) => /alpha/i.test(n));
  if (k) await save(f[k]['1k'].png.url, `alpha/${id}.png`); else console.log('no alpha for', id, Object.keys(f).join());
}
console.log('done');
