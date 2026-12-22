// Robustness checks in Chrome against the dev server: leaks across races and tracks, resize, gamepad, asset failure, full solo race.
import { chromium } from 'playwright';
import { driveKeys } from './key-driver.mjs';
const dir = process.argv[2] ?? '.', args = ['--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--mute-audio', '--js-flags=--expose-gc'];
const b = await chromium.launch({ channel: 'chrome', args }), url = 'http://localhost:5173/', page = async (init, arg) => { const p = await (await b.newContext({ viewport: { width: 1600, height: 900 } })).newPage(); p.on('pageerror', (e) => console.log('PAGEERROR', e.stack?.slice(0, 500))); if (init) await p.addInitScript(init, arg); return p; };
const seed = (s) => { if (!localStorage['apex-horizon:settings']) localStorage['apex-horizon:settings'] = JSON.stringify(s); };
{ // Asset failure
  const p = await page(); await p.route('**/assets/car/lod0.glb', (r) => r.abort()); await p.goto(url); await p.waitForSelector('.fatal', { timeout: 30000 }); console.log('asset failure:', await p.textContent('.fatal p')); await p.close(); }
{ // Gamepad: drive, steer, unplug
  const p = await page(() => { window.pad = { id: 'Test Pad', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) }; navigator.getGamepads = () => [window.pad]; });
  const press = (i, v) => p.evaluate(([i, v]) => { window.pad.buttons[i] = { pressed: v > 0.5, value: v }; }, [i, v]), tap = async (i) => { await press(i, 1); await p.waitForTimeout(120); await press(i, 0); await p.waitForTimeout(250); };
  await p.goto(url); await p.waitForSelector('.menu', { timeout: 60000 }); await p.waitForTimeout(600); await tap(0); if (!(await p.$('.seg'))) { await tap(13); await tap(0); } console.log('pad opened:', await p.textContent('.panel h1'));
  await p.getByRole('button', { name: 'Start race' }).click(); await p.waitForSelector('.hud'); await p.waitForTimeout(6500); await press(7, 0.5); await p.waitForTimeout(2500); const half = await p.textContent('.dial b'); await press(7, 1); await p.waitForTimeout(1500);
  await p.evaluate(() => { window.pad.axes[0] = 0.5; }); await p.waitForTimeout(350); const steer = await p.evaluate(() => window.__app.race.view.local.car.input.steer); console.log('half trigger km/h', half, 'full', await p.textContent('.dial b'), 'steer at half stick right', steer.toFixed(2));
  await p.evaluate(() => { navigator.getGamepads = () => [null]; window.dispatchEvent(new Event('gamepaddisconnected')); }); await p.waitForTimeout(400); console.log('unplugged: paused =', !!(await p.$('.paused'))); await p.close(); }
{ // Leaks and resize
  const p = await page(seed, { quality: 'high', master: 0 }); await p.goto(url); await p.waitForSelector('.menu', { timeout: 60000 });
  for (let i = 0; i < 9; i++) {
    await p.evaluate(async (t) => { await window.__app.setTrack(t); await window.__app.startSolo(); }, ['coastal', 'city', 'mountain'][i % 3]); await p.setViewportSize(i % 2 ? { width: 1280, height: 720 } : { width: 1600, height: 900 }); await p.waitForTimeout(1500);
    console.log('race', i + 1, JSON.stringify(await p.evaluate(() => { window.gc(); const r = window.__app.engine.renderer, m = r.info.memory; return { track: window.__app.track, canvas: r.domElement.width + 'x' + r.domElement.height, gpuMB: Math.round(m.total / 1048576), textures: m.textures, geometries: m.geometries, programs: m.programs, jsMB: Math.round(performance.memory.usedJSHeapSize / 1048576) }; })));
  } await p.close(); }
{ // Whole solo race, driven with keys
  const p = await page(seed, { quality: 'medium', master: 0, name: 'Claude Bot QA', onboarded: true, races: 1, version: 6 }); await p.goto(url); await p.waitForSelector('.menu', { timeout: 60000 }); await p.getByRole('button', { name: 'Race' }).first().click(); await p.getByRole('button', { name: 'Falken Pass' }).click(); await p.waitForTimeout(5000); await p.screenshot({ path: `${dir}/qa_setup.jpg`, type: 'jpeg' });
  await p.getByRole('button', { name: 'Start race' }).click(); await p.waitForSelector('.hud'); const stop = driveKeys(p); await p.waitForSelector('.results', { timeout: 300000 }); await stop(); await p.waitForTimeout(1200); console.log(await p.evaluate(() => document.querySelector('.results').innerText.replace(/\n+/g, ' / '))); await p.screenshot({ path: `${dir}/qa_results.jpg`, type: 'jpeg' }); }
await b.close();
