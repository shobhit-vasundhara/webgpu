// Screenshot of the garage, optionally with a car chosen. Needs the dev server on 5173. Usage: node tools/garage-shot.mjs out.jpg [car]
import { chromium } from 'playwright';
const [out, car = ''] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: +(process.env.W ?? 1600), height: +(process.env.H ?? 900) } });
p.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await p.addInitScript((car) => { const k = 'apex-horizon:settings'; const s = JSON.parse(localStorage.getItem(k) ?? '{}'); Object.assign(s, { onboarded: true, named: true, name: 'Claude Bot Garage', version: 7, ...(car ? { car } : {}) }); localStorage.setItem(k, JSON.stringify(s)); }, car);
await p.goto('http://localhost:5173/');
await p.waitForTimeout(9000);
await p.evaluate(() => [...document.querySelectorAll('button, .item')].find((e) => /Garage/.test(e.textContent))?.click());
await p.waitForTimeout(4500);
await p.screenshot({ path: out, type: 'jpeg', quality: 85 });
await b.close();
