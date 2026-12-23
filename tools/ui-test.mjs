// A new player's path in Chrome: welcome, coached first race, stars, career, track atlas, garage, friend room. Saves screenshots.
import { chromium } from 'playwright';
const dir = process.argv[2], url = process.argv[3] ?? 'http://localhost:5173/';
const b = await chromium.launch({ channel: 'chrome', args: ['--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const p = await b.newPage({ viewport: { width: 1600, height: 900 } });
p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) console.log(m.type(), m.text().slice(0, 300)); });
p.on('pageerror', (e) => console.log('PAGEERROR', e.stack?.slice(0, 600)));
const shot = (n) => p.screenshot({ path: `${dir}/ui_${n}.jpg`, type: 'jpeg', quality: 85 }), click = (t) => p.getByRole('button', { name: t }).first().click();
await p.addInitScript(() => { const k = 'apex-horizon:settings', s = JSON.parse(localStorage.getItem(k) ?? '{}'); if (!/^Claude Bot/.test(s.name ?? '')) localStorage.setItem(k, JSON.stringify({ ...s, name: 'Claude Bot UI' })); }); // test players never use a default name
await p.goto(url); await p.waitForSelector('.welcome', { timeout: 60000 }); await click('Azure paint'); await p.waitForTimeout(2000); await shot('welcome');
await click('Start first race'); await p.waitForSelector('.hud', { timeout: 60000 }); await p.waitForTimeout(1200); await shot('brief'); await p.waitForTimeout(3500); await p.keyboard.down('KeyW');
const seen = new Set(), pops = new Set(), t0 = Date.now(); let n = 0;
while (!(await p.$('.results')) && Date.now() - t0 < 150000) {
  const s = await p.evaluate(() => ({ c: document.querySelector('.coach p')?.textContent, pops: [...document.querySelectorAll('.pops div')].map((x) => x.textContent), air: window.__app.race?.view.local.car.state.air ?? 0 }));
  if (s.c && !seen.has(s.c)) { seen.add(s.c); await shot('coach' + seen.size); } for (const x of s.pops) if (!pops.has(x.replace(/[\d.+%]+/g, ''))) { pops.add(x.replace(/[\d.+%]+/g, '')); await shot('pop' + pops.size); }
  if (s.c?.startsWith('Burn')) { await p.keyboard.down('ShiftLeft'); } else await p.keyboard.up('ShiftLeft');
  if (s.air > 0.35 && n++ === 0) await shot('air'); await p.waitForTimeout(80);
}
console.log('lessons', seen.size, 'callouts', [...pops]); await p.waitForTimeout(1200); await shot('results'); console.log((await p.innerText('.results')).replace(/\n+/g, ' / '));
await click('All events'); await p.waitForSelector('.career'); await p.waitForTimeout(1500); await shot('career'); await click('Back'); await p.waitForTimeout(700); await shot('menu');
await click('Tracks'); await p.waitForTimeout(3500); await shot('tracks'); await p.locator('.atlas .track').nth(2).click(); await p.waitForFunction(() => document.querySelector('.atlas h1')?.textContent === 'Falken Pass', null, { timeout: 30000 }); await p.waitForTimeout(6000); await shot('tracks2'); await click('Back');
await click('Garage'); await p.waitForTimeout(1500); await shot('garage'); await click('Back');
await click('Play with friends'); await p.waitForTimeout(600); await shot('online'); await click('Create room'); await p.waitForSelector('.codebar'); await p.waitForTimeout(800); await shot('lobby'); console.log('invite:', await p.textContent('.link'));
// Racing in a room takes two players: tools/mp-test.mjs covers that.
if (!(await p.getByRole('button', { name: 'Waiting for friends to join' }).isDisabled())) throw Error('a room must not start with one player');
await click('Leave room'); await p.waitForSelector('.menu'); console.log('all screens passed'); await b.close();
