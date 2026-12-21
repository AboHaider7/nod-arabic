import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  root: '/tmp/nod-arabic/harness',
  plugins: [react()],
  build: { outDir: '/tmp/harness-dist', emptyOutDir: true, target: 'chrome110', minify: false },
});
