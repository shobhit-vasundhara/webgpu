// Drives tools/bake-page.ts, dilates colours into the transparent border, and writes public/assets/plants.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
const JOBS = [ // id, variant, output, cell size, views
  ['jacaranda_tree', 0, 'broad_a', 512, 8], ['tree_small_02', 0, 'broad_b', 512, 8], ['island_tree_01', 0, 'broad_c', 512, 8],
  ['fir_sapling_medium', 0, 'fir_a', 384, 8], ['fir_sapling_medium', 1, 'fir_b', 384, 8],
  ['searsia_lucida', 1, 'bush_a', 384, 4], ['searsia_lucida', 2, 'bush_b', 384, 4], ['shrub_04', 2, 'bush_c', 256, 4],
];
// node tools/bake-impostors.mjs hd: only the large park tree again at four times the pixels, as broad_a_hd, with its
// canopy shaded darker toward the inside. The shared meta.json is left alone: size and layout are those of broad_a.
const HD = process.argv[2] === 'hd'; if (HD) JOBS.splice(0, JOBS.length, ['jacaranda_tree', 0, 'broad_a_hd', 1024, 8]);
// node tools/bake-impostors.mjs ultra: every plant again at higher resolution for the /ultra page, with full-grown scanned
// firs in place of the saplings. `as` gives the height to bake to, so they stand as tall as the plants they replace.
const ULTRA = process.argv[2] === 'ultra', AS = { fir_a: 8.913, fir_b: 7.831, fir_c: 8.4 };
if (ULTRA) JOBS.splice(0, JOBS.length, ['jacaranda_tree', 0, 'broad_a_hd', 1280, 8], ['tree_small_02', 0, 'broad_b', 1024, 8], ['island_tree_01', 0, 'broad_c', 1024, 8],
  ['fir_tree_01', 0, 'fir_a', 704, 8], ['fir_tree_01', 1, 'fir_b', 704, 8], ['searsia_lucida', 1, 'bush_a', 640, 4], ['searsia_lucida', 2, 'bush_b', 640, 4]);
const OUT = ULTRA ? 'public/assets/ultra/plants/' : 'public/assets/plants/';
await mkdir(OUT, { recursive: true });
const server = await createServer({ configFile: false, server: { port: 5199, watch: null }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal'] });
const meta = {};
for (const [id, index, name, cell, views] of JOBS) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('ERR', e.message));
  await page.goto('http://localhost:5199/tools/bake.html');
  await page.waitForFunction(() => window.ready);
  const res = await page.evaluate((a) => window.bake(...a), [id, index, cell, views, HD || (ULTRA && !name.startsWith('bush')), id === 'fir_tree_01' ? '/assets-src/ultra/raw/models/' : undefined, ULTRA && !name.startsWith('bush') ? `/assets-src/ultra/raw/alpha/${id}.png` : undefined]);
  await page.close();
  if (!res) { console.log('no variant', id, index); continue; }
  const raw = await Promise.all(res.images.map((d) => sharp(Buffer.from(d.split(',')[1], 'base64')).ensureAlpha().raw().toBuffer()));
  for (const px of raw) dilate(px, res.w, res.h);
  await sharp(raw[0], { raw: { width: res.w, height: res.h, channels: 4 } }).webp({ quality: 86, alphaQuality: 90, exact: true }).toFile(OUT + name + '_c.webp');
  await sharp(raw[1], { raw: { width: res.w, height: res.h, channels: 4 } }).removeAlpha().resize(res.w / 2).webp({ quality: 82 }).toFile(OUT + name + '_n.webp');
  if (ULTRA && AS[name]) { res.radius *= AS[name] / res.height; res.height = AS[name]; }
  meta[name === 'broad_a_hd' ? 'broad_a' : name] = { radius: +res.radius.toFixed(3), height: +res.height.toFixed(3), cols: res.cols, rows: res.rows, views };
  console.log(name, res.name, res.w + 'x' + res.h);
}
if (!HD) await writeFile(OUT + 'meta.json', JSON.stringify(meta, null, 1));
await browser.close(); await server.close(); process.exit(0);

/** Un-premultiplies nothing; spreads opaque colour outward so mipmaps do not darken leaf edges. */
function dilate(px, w, h) {
  for (let pass = 0; pass < 12; pass++) {
    const src = Buffer.from(px);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (src[i + 3] > 8 || src[i] | src[i + 1] | src[i + 2] && src[i + 3] === 0) continue;
      let r = 0, g = 0, b = 0, n = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
        const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
        const j = (Y * w + X) * 4;
        if (src[j] | src[j + 1] | src[j + 2]) { r += src[j]; g += src[j + 1]; b += src[j + 2]; n++; }
      }
      if (n) { px[i] = r / n; px[i + 1] = g / n; px[i + 2] = b / n; }
    }
  }
}
