import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 9080,
    strictPort: true,
    // Proxy API + SSE to the backend so the app can use same-origin relative URLs
    // in dev exactly as it does in production (no CORS, no hardcoded host).
    proxy: {
      '/api': {
        target: process.env.VITE_PROXY_TARGET || 'http://localhost:8090',
        changeOrigin: true,
      },
    },
  },
});
