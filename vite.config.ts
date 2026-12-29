import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import http from 'node:http';

const keepAliveAgent = new http.Agent({
  keepAlive: true,
  maxSockets: 8,
  keepAliveMsecs: 30000,
});

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: '127.0.0.1',
    strictPort: false,
    watch: {
      ignored: ['**/bin/**', '**/exports/**'],
    },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
        agent: keepAliveAgent,
        timeout: 0,
        proxyTimeout: 0,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          midi: ['@tonejs/midi'],
          react: ['react', 'react-dom'],
        },
      },
    },
  },
});
