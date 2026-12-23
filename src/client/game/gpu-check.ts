import type { Engine } from '../render/engine';
import type { QualityName } from '../render/quality';
import { serverUrl } from '../net/client';

/** ?gpucheck in the address: times each part of the picture in the menu, about a minute and a half, and sends the figures to the
 *  game server (logs/perf). It names what a slow graphics card is slow at, which a recording of frame times cannot. */
export async function gpuCheck(engine: Engine, use: (q: QualityName) => Promise<Parameters<Engine['measure']>[0]>, name: string, say: (t: string) => void) {
  let n = 0; const from = performance.now();
  try {
    const costs: Record<string, unknown> = {};
    for (const q of ['lite', 'low', 'medium'] as const) costs[q] = await engine.costs(await use(q), () => { if (n++ % 6 === 0) say('Checking the graphics card. Please wait'); });
    const report = { kind: 'apex-horizon perf', version: 1, check: 'gpu', when: new Date().toISOString(), name, seconds: Math.round((performance.now() - from) / 1000),
      device: { ua: navigator.userAgent, cores: navigator.hardwareConcurrency, dpr: devicePixelRatio, window: `${innerWidth}x${innerHeight}`, backend: engine.backend, gpu: engine.gpu }, costs };
    const r = await fetch(`${serverUrl()}/perf`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(report) });
    say(r.ok ? 'Graphics check done and sent. Thank you!' : 'The graphics check could not be sent. Reload the page in half a minute to try again.');
  } catch (e) { console.error(e); say('The graphics check failed. Reload the page to try again.'); }
}
