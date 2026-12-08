import { defineConfig } from 'vite';
export default defineConfig(({ isSsrBuild }) => ({
  server: { host: true, port: 5173, watch: { ignored: ['**/assets-src/**', '**/dist/**'] }, proxy: { '/matchmake': 'http://localhost:2567', '/health': 'http://localhost:2567' } },
  build: { copyPublicDir: !isSsrBuild, target: 'es2022', outDir: 'dist/client', chunkSizeWarningLimit: 6000 },
  optimizeDeps: { entries: ['index.html'] },
}));
