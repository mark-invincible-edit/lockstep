import { defineConfig } from 'vite';

// The client talks to the Cloudflare Worker through /api. In development the
// Worker runs under `wrangler dev` on port 8787 and Vite proxies to it
// (including the WebSocket upgrade used for lobby signaling).
export default defineConfig({
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: true,
        ws: true,
      },
    },
  },
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 4000,
  },
});
