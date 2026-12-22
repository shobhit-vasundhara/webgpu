// A full three-round series between two separate Chrome processes against a running game:
// race, drift battle with collisions and pickups off, race. Checks that both players see the same
// points after every round, that the table adds up, and that the last round crowns a champion.
// Usage: node tools/series-test.mjs [url] [screenshot dir]
import { chromium } from 'playwright';
import { driveKeys } from './key-driver.mjs';
const [url = 'http://localhost:5173/', dir = '.'] = process.argv.slice(2), t0 = Date.now(), log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1) + 's', ...a);
const POINTS = [10, 8];
const open = async (name, to) => {
  const b = await chromium.launch({ channel: 'chrome', args: ['--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--mute-audio'] });
  const p = await (await b.newContext({ viewport: { width: 1100, height: 800 } })).newPage();
  const settings = JSON.stringify({ quality: 'low', master: 0, name, onboarded: true, races: 3, version: 6 });
  await p.addInitScript((s) => { if (!localStorage['apex-horizon:settings']) localStorage['apex-horizon:settings'] = s; }, settings);
  p.on('pageerror', (e) => log(name, 'PAGEERROR', e.stack?.slice(0, 500)));
  await p.goto(to); return { b, p, name, click: (t) => p.getByRole('button', { name: t }).first().click() };
};
const shot = (x, n) => x.p.screenshot({ path: `${dir}/series_${n}_${x.name.replaceAll(' ', '')}.jpg`, type: 'jpeg', quality: 85 });
const table = (x) => x.p.evaluate(() => [...document.querySelectorAll('.standings li')].map((l) => [l.children[1].textContent, +l.children[4].textContent]));

const host = await open('Claude Bot Host', url); await host.p.waitForSelector('.menu', { timeout: 60000 });
await host.click(/^Play with friends/); await host.click('Create room'); await host.p.waitForSelector('.codebar strong', { timeout: 20000 });
const code = await host.p.textContent('.codebar strong'); log('room', code);
const guest = await open('Claude Bot Guest', `${url}?room=${code}`); await guest.p.waitForSelector('.code', { timeout: 60000 }); await guest.click('Join room'); await guest.p.waitForSelector('.codebar');
const all = [host, guest];

// Shortest lap, one lap a round, three rounds.
await host.p.getByRole('button', { name: /Hairpin Ridge/ }).click();
await host.p.locator('.row', { hasText: 'Laps' }).getByRole('button', { name: '1', exact: true }).click();
await host.p.locator('.row', { hasText: 'Series' }).getByRole('button', { name: '3 rounds' }).click();
await guest.p.waitForFunction(() => [...document.querySelectorAll('.row')].some((r) => /Series\s*3 rounds/.test(r.textContent)), null, { timeout: 15000 });
log('series settings reached guest');

let expected = { 'Claude Bot Host': 0, 'Claude Bot Guest': 0 };
const round = async (n, drift) => {
  await guest.click(/^Ready$/); await host.p.waitForFunction(() => !document.querySelector('.actions .primary')?.disabled, null, { timeout: 15000 });
  const label = await host.p.textContent('.actions .primary'); log(`round ${n}: host button "${label}"`);
  if (label !== `Start round ${n} of 3`) throw Error('unexpected start label ' + label);
  await host.p.click('.actions .primary'); await Promise.all(all.map((x) => x.p.waitForSelector('.hud', { timeout: 60000 })));
  log(`round ${n}: on grid, intro "${await host.p.textContent('.hud .brief b')}"`);
  const stops = all.map((x) => driveKeys(x.p));
  // In the drift battle the guest throws the car sideways now and then; the host just drives.
  let flick;
  if (drift) {
    await guest.p.waitForTimeout(9000);
    flick = setInterval(async () => { try { await guest.p.keyboard.down('KeyA'); await guest.p.keyboard.down('Space'); await guest.p.waitForTimeout(350); await guest.p.keyboard.up('Space'); await guest.p.waitForTimeout(500); await guest.p.keyboard.up('KeyA'); } catch { /* page moved on */ } }, 4500);
    await host.p.waitForTimeout(12000); await shot(guest, `r${n}_hud`);
    log(`round ${n}: guest board`, await guest.p.evaluate(() => [...document.querySelectorAll('.board li')].map((l) => l.innerText.replace(/\s+/g, ' ')).join(' | ')));
  }
  await Promise.all(all.map((x) => x.p.waitForSelector('.results', { timeout: 300000 }))); clearInterval(flick);
  await Promise.all(stops.map((stop) => stop()));
  await host.p.waitForTimeout(1200);
  const rows = await Promise.all(all.map((x) => x.p.evaluate(() => [...document.querySelectorAll('.results > ol li')].map((l) => l.innerText.replace(/\s+/g, ' ')))));
  const tables = await Promise.all(all.map(table));
  log(`round ${n}: results`, rows[0].join(' | ')); log(`round ${n}: table host`, JSON.stringify(tables[0]), 'guest', JSON.stringify(tables[1]));
  if (JSON.stringify(rows[0]) !== JSON.stringify(rows[1]) || JSON.stringify(tables[0]) !== JSON.stringify(tables[1])) throw Error('players see different results');
  // Points for this round from the round's own order: a race pays finishers, a drift pays anyone who scored.
  rows[0].forEach((r, i) => { const who = /Host/.test(r) ? 'Claude Bot Host' : 'Claude Bot Guest', scored = drift ? !/ 0 pts$/.test(r) : !/DNF$/.test(r); if (scored) expected[who] += POINTS[i]; });
  for (const [name, pts] of tables[0]) if (expected[name] !== pts) throw Error(`${name} has ${pts}, expected ${expected[name]}`);
  await Promise.all(all.map((x) => shot(x, `r${n}`)));
};

await round(1, false);
await host.click(/^Next: round 2 of 3/); await Promise.all(all.map((x) => x.p.waitForSelector('.codebar', { timeout: 30000 })));
log('lobby after round 1:', await guest.p.textContent('.grid-head'), '|', await guest.p.evaluate(() => [...document.querySelectorAll('.drivers li')].map((l) => l.innerText.replace(/\s+/g, ' ')).join(' | ')));
await host.p.locator('.row', { hasText: 'Mode' }).getByRole('button', { name: 'Drift battle' }).click();
await host.p.locator('.row', { hasText: 'Pickups' }).getByRole('button', { name: 'Off' }).click();
await host.p.locator('.row', { hasText: 'Collisions' }).getByRole('button', { name: 'Off' }).click();
await guest.p.waitForFunction(() => /Drift battle/.test(document.querySelector('.lobby').textContent), null, { timeout: 15000 }); await shot(guest, 'lobby_r2');
await round(2, true);
await host.click(/^Next: round 3 of 3/); await Promise.all(all.map((x) => x.p.waitForSelector('.codebar', { timeout: 30000 })));
await host.p.locator('.row', { hasText: 'Mode' }).getByRole('button', { name: 'Race' }).click();
await round(3, false);
const champ = await Promise.all(all.map((x) => x.p.textContent('.champion'))); log('champion', champ);
if (!champ[0] || champ[0].replace(/You won the series|Series champion/, '') !== champ[1].replace(/You won the series|Series champion/, '')) throw Error('champion banner differs');
if (!(await host.p.getByRole('button', { name: 'New series' }).count())) throw Error('no New series button');
log('series complete, expected table', JSON.stringify(expected));
for (const x of all) await x.b.close();
