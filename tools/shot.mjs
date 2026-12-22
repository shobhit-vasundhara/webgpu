// Opens the game in real Chrome with the GPU, then screenshots and reports. Usage: shot.mjs <out.jpg> <query> [seconds] [extra js]
import { chromium } from 'playwright';
const [out, query, secs = '3', js] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'chrome', headless: process.env.HEAD ? false : true, args: ['--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', ...(process.env.UNCAP ? ['--disable-frame-rate-limit', '--disable-gpu-vsync'] : [])] });
const p = await b.newPage({ viewport: { width: +(process.env.W ?? 1920), height: +(process.env.H ?? 1080) } });
const seen = new Set();
p.on('console', (m) => { const t = m.text().slice(0, 700); if (['error', 'warning'].includes(m.type()) && !seen.has(t) && seen.size < 12) { seen.add(t); console.log(m.type(), t); } });
p.on('pageerror', (e) => console.log('PAGEERROR', e.stack?.slice(0, 900)));
await p.addInitScript(() => { const k = 'apex-horizon:settings', s = JSON.parse(localStorage.getItem(k) ?? '{}'); if (!/^Claude Bot/.test(s.name ?? '')) localStorage.setItem(k, JSON.stringify({ ...s, name: 'Claude Bot Shot' })); }); // test players never use a default name
await p.goto(`http://localhost:5173/${query}`);
const ok = await p.waitForFunction(() => window.__bench, null, { timeout: 60000 }).then(() => 1, () => 0);
await p.waitForTimeout(+secs * 1000);
if (ok) { if (js) console.log(JSON.stringify(await p.evaluate(js))); console.log(JSON.stringify(await p.evaluate(() => window.__bench.stats()))); }
for (const s of (process.env.SPOTS ?? '').split(',').filter(Boolean)) { await p.evaluate((f) => window.__bench.spot(+f), s); await p.waitForTimeout(250); await p.screenshot({ path: out.replace('.jpg', `_${s}.jpg`), type: 'jpeg', quality: 85 }); }
if (!process.env.SPOTS) await p.screenshot({ path: out, type: 'jpeg', quality: 88 });
await b.close();
