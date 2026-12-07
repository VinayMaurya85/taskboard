import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const host = env.VITE_HOST || '0.0.0.0';
  const port = Number(env.VITE_PORT || 5173);
  const apiUrl = env.VITE_API_URL;
  const wsUrl = env.VITE_WS_URL;

  const proxy = {};
  if (apiUrl) {
    proxy['/api'] = {
      target: apiUrl,
      changeOrigin: true,
    };
  }
  if (wsUrl) {
    proxy['/ws'] = {
      target: wsUrl,
      ws: true,
    };
  }

  return {
    plugins: [react(), tailwindcss()],
    server: {
      host,
      port,
      ...(Object.keys(proxy).length > 0 ? { proxy } : {}),
    },
  };
});
