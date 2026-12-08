// Downloads CC0 source assets from Poly Haven into assets-src/raw (git-ignored).
import { mkdir, writeFile, access } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const ROOT = new URL('../assets-src/raw/', import.meta.url).pathname;
const UA = { 'User-Agent': 'asset-fetch/1.0' };

const TEXTURES = {
  asphalt_02: '2k', asphalt_04: '1k', aerial_grass_rock: '2k', rock_face_03: '2k', leafy_grass: '1k',
  coast_sand_rocks_02: '1k', forest_ground_04: '1k', concrete_wall_008: '1k', snow_02: '1k', gravel_floor_02: '1k',
};
const HDRIS = ['qwantani_sunset_puresky', 'table_mountain_2_puresky', 'kloofendal_48d_partly_cloudy_puresky', 'qwantani_night_puresky'];
const MODELS = ['jacaranda_tree', 'tree_small_02', 'island_tree_01', 'fir_sapling_medium', 'searsia_lucida', 'shrub_04',
  'namaqualand_boulder_05', 'rock_09'];

const exists = (p) => access(p).then(() => true, () => false);
async function save(url, rel) {
  const out = join(ROOT, rel);
  if (await exists(out)) return;
  await mkdir(dirname(out), { recursive: true });
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  const buf = Buffer.from(await r.arrayBuffer());
  await writeFile(out, buf);
  console.log(rel, (buf.length / 1e6).toFixed(1) + ' MB');
}
const files = async (id) => (await fetch(`https://api.polyhaven.com/files/${id}`, { headers: UA })).json();

const only = process.argv[2];
if (!only || only === 'tex') for (const [id, res] of Object.entries(TEXTURES)) {
  const f = await files(id);
  for (const [key, name] of [['Diffuse', 'diff'], ['nor_gl', 'nor'], ['arm', 'arm']])
    if (f[key]) await save(f[key][res].jpg.url, `tex/${id}/${name}.jpg`);
}
if (!only || only === 'hdri') for (const id of HDRIS) {
  const f = await files(id);
  await save(f.hdri['4k'].hdr.url, `hdri/${id}.hdr`);
}
if (!only || only === 'models') for (const id of MODELS) {
  const g = (await files(id)).gltf['1k'].gltf;
  await save(g.url, `models/${id}/model.gltf`);
  await Promise.all(Object.entries(g.include).map(([p, i]) => save(i.url, `models/${id}/${p}`)));
}
