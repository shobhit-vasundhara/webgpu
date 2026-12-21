// Visual benchmark: ?bench[&t=seconds][&auto]. Exposes window.__bench for automated screenshots and measurements.
import { initPhysics } from '../shared/sim';
import { DEFAULT_TRACK } from '../shared/tracks';
import { InputSystem } from './game/input';
import { RaceView } from './game/race-view';
import { LocalSession } from './game/session';
import { loadSettings } from './game/settings';
import { Assets } from './render/assets';
import { Engine } from './render/engine';
import { chooseScenery, type QualityName } from './render/quality';

export async function bench(canvas: HTMLCanvasElement) {
  const q = new URLSearchParams(location.search), settings = loadSettings(); chooseScenery();
  const engine = new Engine(canvas, (q.get('q') as QualityName) ?? 'high', q.has('webgl'));
  await Promise.all([engine.init(), initPhysics()]);
  engine.auto = false;
  const assets = new Assets(engine.renderer, () => engine.quality.anisotropy), input = new InputSystem(settings);
  const t0 = performance.now();
  const session = new LocalSession(q.get('track') ?? DEFAULT_TRACK, { name: 'Bench', car: q.get('car') ?? 'm4', paint: q.get('paint') ?? 'carmine' }, +(q.get('rivals') ?? 3), 0.9);
  session.driveSelf = q.has('auto');
  session.sim.startTick = 1;
  const view = await RaceView.create(engine, assets, session, settings);
  view.update(1 / 60, false); await engine.warm(view.world.scene);
  const loadMs = performance.now() - t0;
  for (let i = 0; i < +(q.get('t') ?? 0) * 60; i++) session.update(1 / 60 + 1e-6, () => input.sample());
  const frames: number[] = [], cpu: number[] = []; let last = performance.now(), paused = false;
  const frame = (dt: number) => { const c = performance.now(); session.update(dt, () => input.sample()); view.update(dt, input.lookBack); engine.render(view.world.scene); cpu.push(performance.now() - c); };
  engine.renderer.setAnimationLoop(() => {
    const n = performance.now(), dt = (n - last) / 1000; last = n;
    if (paused) return;
    frame(Math.min(dt, 0.1)); frames.push(dt * 1000); if (frames.length > 600) { frames.shift(); cpu.shift(); }
  });
  input.onAction = (a) => { if (a === 'camera') view.camera.cycle(); };
  (window as any).__bench = {
    engine, view, session, frame,
    spot: (f: number, lat = 0) => { // Parks the player at a fraction of the lap for screenshots.
      paused = true; const c = view.local.car, t = session.sim.track, p = t.pose(f * t.length, lat, 0.44);
      c.body.setTranslation(p.pos, true); c.body.setRotation(p.rot, true); c.body.setLinvel({ x: p.fwd.x * 45, y: p.fwd.y * 45, z: p.fwd.z * 45 }, true); c.body.setAngvel({ x: 0, y: 0, z: 0 }, true); c.state.hint = t.locate(p.pos.x, p.pos.z);
      view.local.capture(); view.local.capture(); view.camera.snap();
      for (let i = 0; i < 12; i++) { view.local.model.sky.value = view.world.sky[c.state.hint]; frame(1 / 60); }
    }, pause: (p: boolean) => { paused = p; },
    stats: () => { const s = [...frames].sort((a, b) => a - b), c = [...cpu].sort((a, b) => a - b), i = engine.renderer.info.render as any; return { backend: engine.backend, loadMs: Math.round(loadMs), fps: Math.round(1000 / (frames.reduce((a, b) => a + b, 0) / frames.length)), p50: s[s.length >> 1], p99: s[Math.floor(s.length * 0.99)], cpu50: c[c.length >> 1], cpu99: c[Math.floor(c.length * 0.99)], draws: i.drawCalls, tris: i.triangles, physicsMs: session.physicsMs, size: [canvas.width, canvas.height], mem: engine.renderer.info.memory }; },
  };
  // For browsers without automation: post the result to a local listener.
  const report = q.get('report');
  if (report) setTimeout(() => void fetch(`http://localhost:${Number(report)}`, { method: 'POST', mode: 'no-cors', body: JSON.stringify({ ua: navigator.userAgent, ...(window as any).__bench.stats() }) }).catch(() => undefined).finally(() => { engine.renderer.setAnimationLoop(null); location.replace('/?parked'); }), 14000);
}
