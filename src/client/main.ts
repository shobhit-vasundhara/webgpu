import '@fontsource-variable/saira/wdth.css';
import './ui/style.css';
const canvas = document.querySelector<HTMLCanvasElement>('#view')!, ui = document.querySelector<HTMLElement>('#ui')!;
const fail = (e: unknown) => {
  console.error(e);
  const box = document.createElement('div'); box.className = 'fatal';
  const t = document.createElement('h1'), p = document.createElement('p'), b = document.createElement('button');
  t.textContent = 'The game could not start'; b.textContent = 'Try again'; b.onclick = () => location.reload();
  p.textContent = e instanceof Error && e.message.startsWith('Could not load') ? `${e.message}. Check your connection.` : 'This browser needs WebGPU or WebGL 2 with hardware acceleration switched on.';
  box.append(t, p, b); ui.replaceChildren(box);
};
if (new URLSearchParams(location.search).has('parked')) { ui.innerHTML = '<div class="fatal"><h1>Benchmark finished</h1><p>This tab was an automated test and can be closed.</p><button onclick="location.href=\'/\'">Play the game</button></div>'; }
else if (import.meta.env.DEV && new URLSearchParams(location.search).has('bench')) import('./bench').then((m) => m.bench(canvas)).catch(fail);
else import('./app').then(async ({ App }) => { const app = new App(canvas, ui); if (import.meta.env.DEV) (window as any).__app = app; await app.boot(); }).catch(fail);
