import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export function resolvePorts(env) {
  return {
    apiPort: Number(env.PORT || 3001),
    webPort: Number(env.VITE_PORT || 5173)
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const ports = resolvePorts(env);
  return {
    root: 'client',
    plugins: [react()],
    server: {
      host: '127.0.0.1',
      port: ports.webPort,
      headers: {
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
      },
      proxy: { '/api': `http://127.0.0.1:${ports.apiPort}` },
      fs: { allow: ['..'] }
    }
  };
});
