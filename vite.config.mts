import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' makes the built renderer loadable from file:// inside Electron.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: { outDir: 'dist/renderer', emptyOutDir: true },
  server: { port: 5173, strictPort: true },
});
