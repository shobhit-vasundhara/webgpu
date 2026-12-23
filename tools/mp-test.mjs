// Full multiplayer race between separate Chrome processes against the dev server: invite, lobby, race, reload mid-race, results, rematch.
// Drivers press real keys (key-driver.mjs), so inputs travel the same path as a person's.
import { chromium } from 'playwright';
import { driveKeys } from './key-driver.mjs';
const [url = 'http://localhost:5173/', dir = '.', players = '2'] = process.argv.slice(2), log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1) + 's', ...a), t0 = Date.now();
const settings = JSON.stringify({ quality: 'low', master: 0, onboarded: true, races: 3, version: 6 }); // straight to the menu, no coach
const open = async (name, to) => {
  const b = await chromium.launch({ channel: 'chrome', args: ['--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--mute-audio'] });
  const p = await (await b.newContext({ viewport: { width: 1000, height: 640 } })).newPage();
  await p.addInitScript(([s, n]) => { if (!localStorage['apex-horizon:settings']) localStorage['apex-horizon:settings'] = JSON.stringify({ ...JSON.parse(s), name: n }); }, [settings, name]);
  p.on('pageerror', (e) => log(name, 'PAGEERROR', e.stack?.slice(0, 500))); p.on('console', (m) => m.type() === 'error' && log(name, 'error', m.text().slice(0, 300)));
  await p.goto(to); return { b, p, name, click: (t) => p.getByRole('button', { name: t }).first().click() };
};
const host = await open('Claude Bot Host', url); await host.p.waitForSelector('.menu', { timeout: 60000 });
await host.click(/^Play with friends/); await host.p.fill('.code', 'ZZZZZ'); await host.click('Join room'); await host.p.waitForFunction(() => document.querySelector('.error')?.textContent); log('wrong code:', await host.p.textContent('.error'));
await host.click('Create room'); await host.p.waitForSelector('.codebar strong', { timeout: 20000 }); const code = await host.p.textContent('.codebar strong'); log('room', code);
const guests = []; for (let i = 1; i < +players; i++) { const g = await open('Claude Bot ' + (i + 1), `${url}?room=${code}`); await g.p.waitForSelector('.code', { timeout: 60000 }); if ((await g.p.inputValue('.code')) !== code) throw Error('invite link did not fill in the code'); await g.click('Join room'); await g.p.waitForSelector('.codebar'); guests.push(g); }
await host.p.getByRole('button', { name: 'Neon District' }).click(); await guests[0].p.waitForFunction(() => document.querySelector('.track.on b')?.textContent === 'Neon District', null, { timeout: 30000 }); log('track change reached guest');
for (const g of guests) await g.click(/^Ready$/); await host.p.waitForTimeout(800); await host.p.screenshot({ path: `${dir}/mp_lobby.jpg`, type: 'jpeg' });
await host.click('Start race'); const all = [host, ...guests]; await Promise.all(all.map((x) => x.p.waitForSelector('.hud', { timeout: 60000 }))); log('all on grid');
const drive = (x) => { x.stop?.(); x.stop = driveKeys(x.p); }; await Promise.all(all.map(drive)); await host.p.keyboard.press('Backquote'); await host.p.waitForTimeout(16000);
await Promise.all(all.map((x) => x.p.screenshot({ path: `${dir}/mp_${x.name.replaceAll(' ', '')}.jpg`, type: 'jpeg' })));
const stats = () => host.p.evaluate(() => document.querySelector('.perf').textContent); log('\n' + await stats());
const g = guests[0], before = await g.p.textContent('.hud .time'); await g.p.reload(); await g.p.waitForSelector('.hud', { timeout: 28000 }); await drive(g); await g.p.waitForTimeout(1500); log('reload mid-race:', before, 'then', await g.p.textContent('.hud .time'));
await g.p.waitForTimeout(30000); log('\n' + await stats());
await Promise.all(all.map((x) => x.p.waitForSelector('.results', { timeout: 260000 }))); const boards = await Promise.all(all.map((x) => x.p.evaluate(() => [...document.querySelectorAll('.results .order li')].map((l) => l.innerText.replace(/\s+/g, ' ')).join(' | '))));
boards.forEach((b, i) => log(all[i].name, b)); await host.p.waitForTimeout(900); await host.p.screenshot({ path: `${dir}/mp_results.jpg`, type: 'jpeg' }); if (new Set(boards).size !== 1) throw Error('results differ');
await host.click('Rematch'); await Promise.all(all.map((x) => x.p.waitForSelector('.codebar', { timeout: 30000 }))); log('rematch lobby reached by all');
await g.click('Leave room'); await g.p.waitForSelector('.menu'); await host.p.waitForFunction((n) => document.querySelectorAll('.drivers li').length === n, +players - 1); log('leave seen by host'); for (const x of all) { x.stop?.(); await x.b.close(); }
