import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const target = (port: number) => `http://127.0.0.1:${port}`;

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api/app': { target: target(4001), changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/app/, '') },
      '/api/exam': { target: target(4002), changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/exam/, '') },
      '/api/eval': { target: target(4003), changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/eval/, '') },
      '/api/notify': { target: target(4004), changeOrigin: true, rewrite: (p) => p.replace(/^\/api\/notify/, '') },
    },
  },
  build: { outDir: 'dist' },
});
