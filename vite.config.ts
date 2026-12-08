import { defineConfig } from 'vite';
export default defineConfig({
  server: { host: true, port: 5173, watch: { ignored: ['**/assets-src/**', '**/dist/**'] }, proxy: { '/matchmake': 'http://localhost:2567', '/health': 'http://localhost:2567' } },
  build: { target: 'es2022', outDir: 'dist/client', chunkSizeWarningLimit: 2500 },
  optimizeDeps: { entries: ['index.html'] },
});
