// Frame statistics per track, preset and backend, with vsync off. The car drives itself with three rivals.
import { chromium } from 'playwright';
const rows = [], only = process.argv[2];
for (const [track, q, gl] of [['coastal', 'low'], ['coastal', 'medium'], ['coastal', 'high'], ['coastal', 'ultra'], ['city', 'low'], ['city', 'medium'], ['city', 'high'], ['city', 'ultra'], ['mountain', 'high'], ['mountain', 'ultra'], ['coastal', 'medium', 1], ['city', 'medium', 1], ['mountain', 'medium', 1]]) {
  if (only && only !== track) continue;
  const b = await chromium.launch({ channel: 'chrome', args: ['--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'] });
  const p = await b.newPage({ viewport: { width: 1920, height: 1080 } }), errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text().slice(0, 200)));
  await p.addInitScript(() => { const k = 'apex-horizon:settings', s = JSON.parse(localStorage.getItem(k) ?? '{}'); if (!/^Claude Bot/.test(s.name ?? '')) localStorage.setItem(k, JSON.stringify({ ...s, name: 'Claude Bot Perf' })); }); // test players never use a default name
  await p.goto(`http://localhost:5173/?bench&auto&t=1&track=${track}&q=${q}${gl ? '&webgl' : ''}`);
  try {
    await p.waitForFunction(() => window.__bench, null, { timeout: 60000 }); await p.waitForTimeout(8000);
    rows.push(await p.evaluate(async ([track, q]) => { const t = []; await new Promise((d) => { let l = performance.now(), n0 = l; const f = (n) => { t.push(n - l); l = n; n - n0 < 8000 ? requestAnimationFrame(f) : d(); }; requestAnimationFrame(f); }); t.shift(); const s = [...t].sort((a, b) => a - b), avg = s.reduce((a, b) => a + b) / s.length; return { track, q, size: document.querySelector('canvas').width + 'x' + document.querySelector('canvas').height, fps: Math.round(1000 / avg), p50: +s[s.length >> 1].toFixed(1), p99: +s[Math.floor(s.length * 0.99)].toFixed(1), max: +s.at(-1).toFixed(0) }; }, [track, q]));
    rows.at(-1).backend = gl ? 'WebGL2' : 'WebGPU';
  } catch (e) { rows.push({ track, q, backend: gl ? 'WebGL2' : 'WebGPU', error: e.message.slice(0, 60) }); }
  if (errs.length) console.log(track, q, gl, errs.slice(0, 2));
  if (gl) await p.screenshot({ path: `${process.env.OUT ?? '.'}/gl_${track}.jpg`, type: 'jpeg' });
  await b.close();
}
console.table(rows);
