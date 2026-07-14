import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { apiMiddleware } from './server/api.js';

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'fab-kpi-api',
      configureServer(server) {
        server.middlewares.use('/api', apiMiddleware);
      },
    },
  ],
  server: { port: 5173 },
});
