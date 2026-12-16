// Encodes tiling PBR textures to KTX2 and packs HDR skies into a compact 8-bit format.
// build-textures.mjs [tex|sky] [ultra]: `ultra` builds the sharper set for the /ultra page from tools/fetch-ultra.mjs.
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import sharp from 'sharp';
import { encodeToKTX2 } from 'ktx2-encoder';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { FloatType } from 'three';

const ULTRA = process.argv.includes('ultra');
const RAW = new URL(ULTRA ? '../assets-src/ultra/raw/' : '../assets-src/raw/', import.meta.url).pathname;
const OUT = new URL(ULTRA ? '../public/assets/ultra/' : '../public/assets/', import.meta.url).pathname;
await mkdir(OUT + 'tex', { recursive: true });
await mkdir(OUT + 'sky', { recursive: true });

const imageDecoder = async (buf) => {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data), width: info.width, height: info.height };
};
const mode = process.argv[2] === 'ultra' ? undefined : process.argv[2];

if (!mode || mode === 'tex') for (const id of await readdir(RAW + 'tex')) {
  if (id.startsWith('.')) continue;
  for (const kind of ULTRA ? ['diff', 'nor'] : ['diff', 'nor', 'arm']) {
    const src = sharp(await readFile(`${RAW}tex/${id}/${kind}.jpg`));
    const size = kind === 'diff' ? Math.min(2048, (await src.metadata()).width) : ULTRA ? 2048 : 1024;
    const png = await src.resize(size, size).png().toBuffer();
    const normal = kind === 'nor';
    const ktx = await encodeToKTX2(new Uint8Array(png), {
      isUASTC: normal, generateMipmap: true, imageDecoder, qualityLevel: 200, compressionLevel: 2,
      isNormalMap: normal, isPerceptual: kind === 'diff', isSetKTX2SRGBTransferFunc: kind === 'diff',
      needSupercompression: normal, enableRDO: normal, rdoQualityLevel: 1.2,
    });
    await writeFile(`${OUT}tex/${id}_${kind}.ktx2`, ktx);
    console.log(id, kind, size, (ktx.length / 1024) | 0, 'KB');
  }
}

// Sky encoding: e = (c / (c + 1)) ^ (1/2.2) per channel, upper hemisphere plus a small band below the horizon.
// Also records the brightest direction so that the sun light can match the picture.
if (!mode || mode === 'sky') {
  const meta = {};
  for (const f of await readdir(RAW + 'hdri')) {
    if (!f.endsWith('.hdr')) continue;
    const id = f.slice(0, -4);
    const buf = await readFile(RAW + 'hdri/' + f);
    const { width: w, height: h, data } = new HDRLoader().setDataType(FloatType)
      .parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
    const rows = h / 2 + 64;
    const px = Buffer.alloc(w * rows * 3);
    let best = 0, sx = 0, sy = 0, sw = 0, max = 0;
    for (let y = 0; y < rows; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, o = (y * w + x) * 3;
      const lum = data[i] * 0.21 + data[i + 1] * 0.72 + data[i + 2] * 0.07;
      if (lum > max && y < h / 2) { max = lum; best = y * w + x; }
      for (let c = 0; c < 3; c++) { const v = Math.max(0, data[i + c]); px[o + c] = Math.round(255 * (v / (v + 1)) ** (1 / 2.2)); }
    }
    const bx = best % w, by = (best / w) | 0;
    for (let y = Math.max(0, by - 40); y < Math.min(rows, by + 40); y++) for (let x = bx - 40; x < bx + 40; x++) {
      const i = (y * w + ((x + w) % w)) * 4, l = data[i + 1];
      if (l > max * 0.3) { sx += x * l; sy += y * l; sw += l; }
    }
    const u = sx / sw / w, v = sy / sw / h;
    const hz = [0, 0, 0];
    for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) hz[c] += data[((h / 2 - 40) * w + x) * 4 + c] / w;
    meta[id] = { rows: rows / h, sunU: +u.toFixed(4), sunElevation: +((0.5 - v) * 180).toFixed(2), peak: +max.toFixed(1), horizon: hz.map((c) => +c.toFixed(3)) };
    const out = await sharp(px, { raw: { width: w, height: rows, channels: 3 } }).webp({ quality: 97, smartSubsample: true }).toFile(`${OUT}sky/${id}.webp`);
    console.log(id, (out.size / 1024) | 0, 'KB', JSON.stringify(meta[id]));
  }
  await writeFile(OUT + 'sky/meta.json', JSON.stringify(meta, null, 1));
}
