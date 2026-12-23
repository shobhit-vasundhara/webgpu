import type { Engine } from '../render/engine';
import { serverUrl } from '../net/client';

/** What the game is doing, for each second of the recording. */
export interface PerfContext { screen: string; track: string; race: boolean; online: boolean; speed: number; cars: number; quality: string; fpsCap: number; physicsMs: number;
  /** The Quality setting, and what Auto settled on. */
  chosen: string; tier?: unknown; scale: number }

/** Longest recording, seconds: about 30 minutes, a few hundred kilobytes. */
const MAX_SECONDS = 1800;
/** A frame this long, ms, is a stutter: listed one by one with what was happening. */
const STUTTER_MS = 50;

/** Records frame times and what was on screen, to find out why the game is slow on someone's computer. F8 starts and
 *  stops it, as does `?perf` in the address (from page load, so loading freezes are caught too). On stop the report
 *  goes to the game server (saved under logs/perf on the host) and is also downloaded as a file. */
export class PerfRecorder {
  readonly el: HTMLElement;
  private on = false; private started = 0; private sec: number[] = []; private cpuSec: number[] = []; private secStart = 0;
  private rows: Record<string, unknown>[] = []; private stutters: Record<string, unknown>[] = []; private tasks: { at: number; ms: number }[] = [];
  private hist = new Array(12).fill(0); private observer?: PerformanceObserver; private loads: Record<string, unknown>[] = [];

  constructor(private engine: Engine, private ctx: () => PerfContext, private name: () => string) {
    this.el = document.createElement('div'); this.el.className = 'perf-rec'; this.el.hidden = true;
    addEventListener('keydown', (e) => { if (e.code === 'F8' && !e.repeat) { e.preventDefault(); if (this.on) void this.stop(); else this.start(); } });
    if (new URLSearchParams(location.search).has('perf')) this.start();
  }
  get recording() { return this.on; }

  start() {
    this.on = true; this.started = performance.now(); this.secStart = this.started; this.sec = []; this.cpuSec = []; this.rows = []; this.stutters = []; this.tasks = []; this.loads = []; this.hist.fill(0);
    try { this.observer = new PerformanceObserver((l) => { for (const e of l.getEntries()) if (this.tasks.length < 2000) this.tasks.push({ at: Math.round(e.startTime - this.started), ms: Math.round(e.duration) }); }); this.observer.observe({ type: 'longtask', buffered: false }); } catch { /* not supported */ }
    this.el.hidden = false; this.el.textContent = '● REC  F8 to stop and send';
  }

  /** Call once per rendered frame. */
  frame(ms: number, cpu: number) {
    if (!this.on) return;
    const now = performance.now(); this.sec.push(ms); this.cpuSec.push(cpu);
    this.hist[Math.min(11, Math.floor(ms / 8.34))]++;
    if (ms > STUTTER_MS && this.stutters.length < 500) { const c = this.ctx(); this.stutters.push({ at: Math.round(now - this.started), ms: Math.round(ms), cpu: +cpu.toFixed(1), screen: c.screen, track: c.track, speed: Math.round(c.speed * 3.6) }); }
    if (now - this.secStart >= 1000) {
      const s = [...this.sec].sort((a, b) => a - b), n = s.length, avg = s.reduce((a, b) => a + b, 0) / n, c = this.ctx(), r = this.engine.renderer, i = r.info.render as { drawCalls?: number; calls?: number; triangles?: number };
      const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
      this.rows.push({ t: Math.round((now - this.started) / 1000), fps: Math.round(n * 1000 / (now - this.secStart)), avg: +avg.toFixed(1), p99: +s[Math.min(n - 1, Math.floor(n * 0.99))].toFixed(1), max: +s[n - 1].toFixed(1),
        cpu: +(this.cpuSec.reduce((a, b) => a + b, 0) / n).toFixed(2), draws: i.drawCalls ?? i.calls ?? 0, tris: i.triangles ?? 0, w: r.domElement.width, h: r.domElement.height,
        physics: +c.physicsMs.toFixed(2), screen: c.screen, track: c.track, race: c.race, online: c.online, kmh: Math.round(c.speed * 3.6), cars: c.cars, q: c.quality, heapMB: mem ? Math.round(mem.usedJSHeapSize / 1048576) : undefined });
      this.sec = []; this.cpuSec = []; this.secStart = now;
      const t = Math.round((now - this.started) / 1000); this.el.textContent = `● REC ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}  ${this.rows.at(-1)!.fps} fps  F8 to stop and send`;
      if (t >= MAX_SECONDS) void this.stop();
    }
  }
  /** A loading step that froze the page, from the app: what was loaded and for how long. */
  load(what: string, ms: number) { if (this.on && this.loads.length < 200) this.loads.push({ at: Math.round(performance.now() - this.started), what, ms: Math.round(ms) }); }

  async stop() {
    if (!this.on) return; this.on = false; this.observer?.disconnect();
    const q = this.engine.quality, nav = navigator as Navigator & { deviceMemory?: number; userAgentData?: { platform?: string } };
    const fps = this.rows.map((r) => r.fps as number).sort((a, b) => a - b);
    const report = {
      kind: 'apex-horizon perf', version: 1, when: new Date().toISOString(), name: this.name(), seconds: this.rows.length,
      summary: { fpsMedian: fps[Math.floor(fps.length / 2)] ?? 0, fpsLow1: fps[Math.floor(fps.length * 0.01)] ?? 0, stutters: this.stutters.length, longTasks: this.tasks.length,
        frameHistogramMs: Object.fromEntries(this.hist.map((n, k) => [k === 11 ? '92+' : `${Math.round(k * 8.34)}-${Math.round((k + 1) * 8.34)}`, n])) },
      device: { ua: navigator.userAgent, platform: nav.userAgentData?.platform ?? navigator.platform, cores: navigator.hardwareConcurrency, memoryGB: nav.deviceMemory, dpr: devicePixelRatio,
        screen: `${screen.width}x${screen.height}`, window: `${innerWidth}x${innerHeight}`, backend: this.engine.backend, gpu: this.engine.gpu, software: this.engine.software },
      quality: q, context: this.ctx(), rows: this.rows, stutters: this.stutters, longTasks: this.tasks, loads: this.loads,
    };
    const body = JSON.stringify(report), file = `perf-${report.when.slice(0, 19).replace(/[:T]/g, '-')}.json`;
    let sent = false;
    try { const r = await fetch(`${serverUrl()}/perf`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body }); sent = r.ok; } catch { /* server unreachable */ }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([body], { type: 'application/json' })); a.download = file; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    this.el.textContent = sent ? `Report sent (${this.rows.length} s) and saved as ${file}` : `Report saved as ${file} (server not reached: send the file)`;
    setTimeout(() => { if (!this.on) this.el.hidden = true; }, 8000);
  }
}
