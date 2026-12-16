import type { Engine } from '../render/engine';
import type { Session } from '../game/session';
import type { NetSession } from '../net/session';
import { h } from './dom';

/** Developer overlay, toggled with the backquote key. */
export class Perf {
  readonly el = h('pre.perf', { hidden: true }); private frames: number[] = []; private at = 0; private cpu = 0; private gpu = 0;
  constructor(private engine: Engine) { addEventListener('keydown', (e) => { if (e.code === 'Backquote') this.el.hidden = !this.el.hidden; }); }
  frame(ms: number, cpu: number, session: Session | undefined, rtt: number) {
    this.frames.push(ms); if (this.frames.length > 240) this.frames.shift(); this.cpu += (cpu - this.cpu) * 0.05; this.at += ms;
    if (this.el.hidden || this.at < 400) return; this.at = 0;
    const r = this.engine.renderer, i = r.info.render as any, s = [...this.frames].sort((a, b) => a - b), avg = s.reduce((a, b) => a + b, 0) / s.length, mem = (performance as any).memory, n = session?.online ? (session as NetSession).stats : undefined;
    if ((r.backend as any).trackTimestamp) void r.resolveTimestampsAsync().then((t) => { this.gpu = t ?? 0; });
    this.el.textContent = [`${(1000 / avg).toFixed(0)} FPS  ${avg.toFixed(1)} ms  p99 ${s[Math.floor(s.length * 0.99)].toFixed(1)} ms`, `cpu ${this.cpu.toFixed(1)} ms  physics ${(session?.physicsMs ?? 0).toFixed(2)} ms/tick  gpu ${this.gpu ? this.gpu.toFixed(1) + ' ms' : 'add ?gputime'}`,
      `${this.engine.backend}  ${this.engine.quality.name}  ${r.domElement.width}x${r.domElement.height} of ${Math.round(innerWidth * devicePixelRatio)}x${Math.round(innerHeight * devicePixelRatio)}`, this.engine.gpu, `draws ${i.drawCalls}  triangles ${(i.triangles / 1e6).toFixed(2)}M`, `gpu memory ${((r.info.memory as any).total / 1048576).toFixed(0)} MB${mem ? `  js ${(mem.usedJSHeapSize / 1048576).toFixed(0)} MB` : ''}`,
      ...(n ? [`rtt ${rtt.toFixed(0)} ms  lead margin ${n.margin.toFixed(1)}  correction ${(n.correction * 100).toFixed(1)} cm  replay ${n.replay.toFixed(2)} ms`, `in ${n.inRate.toFixed(0)}/s ${(n.inBytes / 1024).toFixed(1)} KB/s  out ${n.outRate.toFixed(0)}/s`] : [])].join('\n');
  }
}
