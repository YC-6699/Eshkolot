import { defineConfig } from 'vite';
import { fillName } from '../scripts/apply-name.mjs';

// the program's name comes from app.json (see scripts/apply-name.mjs)
const appName = { name: 'app-name', enforce: 'pre', transformIndexHtml: html => fillName(html), transform(code, id) { return /[\\/]ui[\\/]src[\\/]/.test(id) && code.includes('@@APP_') ? fillName(code) : null; } };

export default defineConfig({
  base: './',
  clearScreen: false,
  plugins: [appName],
  build: { target: 'es2022', outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 3000, rollupOptions: { input: { search: 'search.html', write: 'write.html' } } },
  server: { port: 5173, strictPort: true },
});
