// Party modes between real browsers against the dev server: lobby pick, a whole game, results, reactions, no page errors.
// node tools/party-test.mjs <mode> <out dir> [players] [url]. Drivers press real keys (key-driver.mjs).
import { chromium } from 'playwright';
import { driveKeys } from './key-driver.mjs';
const [mode = 'bomb', dir = '.', players = '3', url = 'http://localhost:5173/'] = process.argv.slice(2), t0 = Date.now(), log = (...a) => console.log(mode, ((Date.now() - t0) / 1000).toFixed(1) + 's', ...a);
const NAME = { bomb: 'Hot Bomb', cops: 'Cops and Robbers', knockout: 'Knockout', team: 'Team race', paint: 'Drift painting', mission: 'Secret mission' }[mode], SPAN = { bomb: '15 s', cops: '1 min', knockout: '20 s', paint: '1 min' }[mode];
const settings = { quality: process.env.QUALITY ?? 'low', master: 0, onboarded: true, races: 3, version: 6 }; let errors = 0;
const b = await chromium.launch({ channel: 'chrome', args: ['--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const open = async (name, to) => {
  const p = await (await b.newContext({ viewport: { width: 1280, height: 760 } })).newPage();
  await p.addInitScript((s) => { if (!localStorage['apex-horizon:settings']) localStorage['apex-horizon:settings'] = JSON.stringify(s); }, { ...settings, name });
  p.on('pageerror', (e) => { errors++; log(name, 'PAGEERROR', e.stack?.slice(0, 500)); }); p.on('console', (m) => { if (m.type() === 'error') { errors++; log(name, 'error', m.text().slice(0, 300)); } });
  await p.goto(to); return { p, name, click: (t) => p.getByRole('button', { name: t }).first().click() };
};
const shot = (x, n) => x.p.screenshot({ path: `${dir}/${mode}_${n}.jpg`, type: 'jpeg', quality: 85 });
try {
  const host = await open('Claude Bot Host', url); await host.p.waitForSelector('.menu', { timeout: 60000 }); await host.click(/^Play with friends/); await host.click('Create room');
  await host.p.waitForSelector('.codebar strong', { timeout: 30000 }); const code = await host.p.textContent('.codebar strong');
  const guests = await Promise.all(Array.from({ length: +players - 1 }, async (_, i) => { const g = await open(`Claude Bot ${i + 2}`, `${url}?room=${code}`); await g.p.waitForSelector('.code', { timeout: 60000 }); await g.click('Join room'); await g.p.waitForSelector('.codebar', { timeout: 40000 }); return g; })), all = [host, ...guests];
  await host.p.locator('.modes button', { hasText: NAME }).click(); await guests[0].p.waitForFunction((n) => document.querySelector('.modes .on b')?.textContent === n, NAME); if (process.env.TRACK) { await host.p.locator('.tracks button', { hasText: process.env.TRACK }).click(); await host.p.waitForTimeout(2500); } if (SPAN) await host.p.locator('.rules').getByRole('button', { name: SPAN, exact: true }).click(); else { await host.p.locator('.rules').getByRole('button', { name: '1', exact: true }).click(); if (mode === 'team') await guests[0].p.getByRole('button', { name: 'Blue', exact: true }).click(); }
  for (const g of guests) await g.click(/^Ready$/); await host.p.waitForTimeout(700); await host.p.evaluate(() => document.querySelector('.modes').scrollIntoView({ block: 'center' })); await shot(host, 'lobby'); await host.click(/^Start/);
  await Promise.all(all.map((x) => x.p.waitForSelector('.hud', { timeout: 60000 }))); for (const x of all) x.stop = driveKeys(x.p); await host.p.waitForTimeout(4500); await shot(host, 'grid');
  const seen = new Set(); let over = false, n = 0; const until = Date.now() + 280000;
  while (!over && Date.now() < until) {
    await host.p.waitForTimeout(700); n++;
    const st = await Promise.all(all.map((x) => x.p.evaluate(() => ({ call: document.querySelector('.pcall.on')?.textContent ?? '', line: document.querySelector('.ptop>span')?.textContent ?? '', clock: document.querySelector('.ptop>b')?.textContent ?? '', watch: !!document.querySelector('.pwatch.on'), res: !!document.querySelector('.results'), replay: !!document.querySelector('.replay'), fin: document.querySelector('.finale .words')?.innerText.replace(/\s+/g, ' ') ?? '' }))));
    for (const [i, s] of st.entries()) for (const [k, v] of Object.entries(s)) {
      const key = k === 'call' ? v && `${all[i].name}: ${v}` : k === 'fin' ? v && `${all[i].name} FINALE ${v}` : (k === 'watch' || k === 'replay') && v ? `${all[i].name} ${k}` : ''; if (!key || seen.has(key)) continue; seen.add(key); log(key, `[${s.clock}] ${s.line}`); if (seen.size < 26) await shot(all[i], `${String(seen.size).padStart(2, '0')}_${k}`);
    }
    if (n === 8) { await guests[0].p.keyboard.press('Digit2'); await host.p.keyboard.press('Digit3'); await host.p.waitForTimeout(500); log('reactions seen by host', await host.p.locator('.react-air div').count()); await shot(host, 'react'); }
    // Out: put something on the road. Secret mission: guess, each player differently.
    for (const [i, x] of all.entries()) {
      if (await x.p.locator('.pkit.on:not(.rest)').count()) { await x.p.keyboard.press(['KeyQ', 'KeyW', 'KeyE'][n % 3]); await x.p.waitForTimeout(350); log(x.name, 'dropped', await x.p.evaluate(() => JSON.stringify(window.__app.race.session.party.traps.map((t) => [t.kind, t.by, t.hit])))); await shot(x, `drop${n}`); }
      if (!x.guessed && await x.p.locator('.guess:not([hidden]) .card').count()) { x.guessed = true; const cards = x.p.locator('.guess .card'); for (let k = 0; k < await cards.count(); k++) await cards.nth(k).locator('button').nth((i + k) % 3).click(); log(x.name, 'guessed'); await shot(x, `guess${i}`); }
    }
    if (mode === 'paint' && n % 25 === 0) log('road shares', (await Promise.all(all.map((x) => x.p.evaluate(() => { const g = window.__app.race?.session.party; return g ? [...g.paint.counts].slice(1, 4).join('/') + ' vs ' + [...g.cars.values()].map((c) => c.score).join('/') : ''; })))).join('  '));
    over = st.every((s) => s.res);
  }
  if (!over) throw Error('no results'); for (const x of all) await x.stop(); await host.p.waitForTimeout(1500); await shot(host, 'replay1'); await host.p.waitForTimeout(2600); await shot(host, 'replay2');
  for (const x of all) { await x.p.waitForTimeout(600); await x.p.mouse.click(700, 500); } await host.p.waitForTimeout(700); await shot(host, 'results');
  const boards = await Promise.all(all.map((x) => x.p.evaluate(() => [...document.querySelectorAll('.results .order li')].map((l) => l.innerText.replace(/\s+/g, ' ')).join(' | ')))); boards.forEach((t, i) => log(all[i].name, t)); if (new Set(boards).size !== 1) throw Error('results differ');
  await host.click('Rematch'); await Promise.all(all.map((x) => x.p.waitForSelector('.codebar', { timeout: 30000 }))); log('rematch ok, errors:', errors);
} catch (e) { log('FAILED', e.message); process.exitCode = 1; } finally { await b.close(); }
