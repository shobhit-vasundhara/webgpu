// Photographs each car on the garage turntable for the showroom cards: public/assets/car/<id>/thumb.webp (480x270), plus a
// full frame in the given folder for checking. Needs the dev server on 5173. Usage: node tools/bake-thumbs.mjs <checkdir> [id ...]
import { chromium } from 'playwright';
import sharp from 'sharp';
import { readFileSync } from 'node:fs';
const [dir = '.', ...only] = process.argv.slice(2);
const src = readFileSync('src/shared/cars.ts', 'utf8').split('// Retired')[0];
const ids = only.length ? only : [...src.matchAll(/^\s+id: '([a-z0-9-]+)'/gm)].map((m) => m[1]).concat(JSON.parse(readFileSync('src/shared/cars-auto.json', 'utf8')).map((c) => c.id));
// Each car in its own factory colour, as the garage shows it when picked.
const paints = Object.fromEntries([...src.matchAll(/id: '([a-z0-9-]+)',[^\n]*?paint: '([a-z0-9-]+)'/g)].map((m) => [m[1], m[2]]).concat(JSON.parse(readFileSync('src/shared/cars-auto.json', 'utf8')).filter((c) => c.paint).map((c) => [c.id, c.paint])));
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] });
async function shoot(id) {
  const paint = paints[id] ?? 'carmine';
  const ctx = await b.newContext({ viewport: { width: 1600, height: 900 } }), p = await ctx.newPage();
  await p.addInitScript(([car, paint]) => { localStorage.setItem('apex-horizon:settings', JSON.stringify({ onboarded: true, named: true, name: 'Claude Bot Thumbs', version: 7, car, paint })); }, [id, paint]);
  await p.goto('http://localhost:5173/'); await p.waitForTimeout(8000);
  await p.evaluate(() => [...document.querySelectorAll('button')].find((e) => /^Garage/.test(e.textContent ?? ''))?.click());
  await p.waitForTimeout(3500);
  await p.addStyleTag({ content: '#ui{display:none!important}' }); await p.waitForTimeout(300);
  const png = await p.screenshot({ type: 'png' });
  await sharp(png).jpeg({ quality: 80 }).toFile(`${dir}/check_${id}.jpg`);
  // The turntable shot puts the car right of centre.
  await sharp(png).extract({ left: 700, top: 250, width: 880, height: 495 }).resize(480, 270).webp({ quality: 78 }).toFile(`public/assets/car/${id}/thumb.webp`);
  await ctx.close(); console.log('done', id);
}
const queue = [...ids];
await Promise.all([0, 1, 2, 3].map(async () => { while (queue.length) await shoot(queue.shift()).catch((e) => console.log('failed', e.message)); }));
await b.close();
