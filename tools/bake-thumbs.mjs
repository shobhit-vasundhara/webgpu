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
// One page per worker, loaded once: the garage's own car is then swapped for each in turn. Quality is fixed, as Auto drops
// resolution when several pages share the graphics card, and pixels are doubled for clean edges.
async function worker() {
  const ctx = await b.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2 }), p = await ctx.newPage();
  await p.addInitScript(() => { localStorage.setItem('apex-horizon:settings', JSON.stringify({ onboarded: true, named: true, name: 'Claude Bot Thumbs', version: 7, quality: 'high' })); });
  await p.goto('http://localhost:5173/' + (process.env.QUERY ?? ''));
  const garage = () => [...document.querySelectorAll('button')].find((e) => /^Garage/.test(e.textContent ?? ''));
  await p.waitForFunction(`window.__stage?.screenBox() && (${garage})()`, null, { timeout: 60000 });
  await p.evaluate(`(${garage})().click()`); await p.waitForTimeout(1500);
  await p.addStyleTag({ content: '#ui{display:none!important}' });
  while (queue.length) { const id = queue.shift(); await shoot(p, id).catch((e) => { console.log('failed', id, e.message); process.exitCode = 1; }); }
  await ctx.close();
}
async function shoot(p, id) {
  await p.evaluate(([id, paint]) => window.__stage.show(id, paint), [id, paints[id] ?? 'carmine']); await p.waitForTimeout(500);
  // Ready once the car's box on screen has stopped moving: the camera eases in.
  let box; for (let last = '', same = 0, i = 0; same < 3 && i < 60; i++) { box = await p.evaluate(() => window.__stage.screenBox()); const now = Object.values(box).map(Math.round).join(); same = now === last ? same + 1 : 0; last = now; await p.waitForTimeout(150); }
  const png = await p.screenshot({ type: 'png' });
  // Framed on the car itself: its box, padded, widened to 16:9 and kept inside the frame. A fixed window cut the noses
  // off long cars and left small ones lost in the road.
  let w = (box.x1 - box.x0) * 1.1, h = (box.y1 - box.y0) * 1.25;
  if (w / h < 16 / 9) w = h * 16 / 9; else h = w * 9 / 16;
  w = Math.min(w, 1600); h = Math.min(h, 900);
  const cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2, px = (x) => Math.floor(x * 2);
  const shot = await sharp(png).extract({ left: px(Math.max(0, Math.min(1600 - w, cx - w / 2))), top: px(Math.max(0, Math.min(900 - h, cy - h / 2))), width: px(w), height: px(h) }).png().toBuffer();
  await sharp(shot).resize(1280, 720).jpeg({ quality: 88 }).toFile(`${dir}/check_${id}.jpg`);
  if (!process.env.DRY) await sharp(shot).resize(480, 270).webp({ quality: 82 }).toFile(`public/assets/car/${id}/thumb.webp`);
  console.log('done', id);
}
const queue = [...ids];
await Promise.all([0, 1, 2].map(worker));
await b.close();
