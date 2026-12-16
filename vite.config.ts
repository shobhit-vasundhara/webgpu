import { defineConfig, type Plugin } from 'vite';
import { spawn } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

/** Drop a car's .glb into cars-inbox while the dev server runs: it is measured, built and added to the game, one at a time. */
function carsInbox(): Plugin {
  const dir = resolve('cars-inbox'), queue: string[] = [];
  let busy = false;
  const next = () => {
    const file = queue.shift(); if (!file || busy) return;
    busy = true; console.log(`\n[cars] importing ${file}`);
    const p = spawn('node', ['tools/import-car.mjs', file], { stdio: 'inherit' });
    p.on('exit', () => { busy = false; next(); });
  };
  // A download is still growing while the browser writes it: wait for its size to settle.
  const settle = (file: string, last = -1) => {
    let size = -2; try { size = statSync(file).size; } catch { return; }
    if (size === last && size > 0) { if (!queue.includes(file)) queue.push(file); next(); } else setTimeout(() => settle(file, size), 1500);
  };
  return {
    name: 'cars-inbox',
    apply: 'serve',
    configureServer(server) {
      mkdirSync(resolve(dir, 'failed'), { recursive: true });
      server.watcher.add(dir);
      server.watcher.on('add', (file) => { if (file.startsWith(dir + '/') && !file.includes('/failed/') && /\.glb$/i.test(file)) settle(file); });
    },
  };
}

export default defineConfig(({ isSsrBuild }) => ({
  plugins: [carsInbox()],
  server: { host: true, port: 5173, watch: { ignored: ['**/assets-src/**', '**/dist/**'] }, proxy: { '/matchmake': 'http://localhost:2567', '/health': 'http://localhost:2567' } },
  build: { copyPublicDir: !isSsrBuild, target: 'es2022', outDir: 'dist/client', chunkSizeWarningLimit: 6000,
    // Two pages from one code base: the game at /, and the same game with the src/ultra renderer at /ultra.
    ...(!isSsrBuild && { rollupOptions: { input: { index: resolve('index.html'), ultra: resolve('ultra.html') } } }) },
  optimizeDeps: { entries: ['index.html', 'ultra.html'] },
}));
