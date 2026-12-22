import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const target = process.env.API_PROXY_TARGET ?? 'http://localhost:4000';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api': target,
      '/health': target,
      '/metrics': target,
    },
  },
  preview: {
    host: true,
    port: 5173,
    proxy: {
      '/api': target,
      '/health': target,
      '/metrics': target,
    },
  },
});
