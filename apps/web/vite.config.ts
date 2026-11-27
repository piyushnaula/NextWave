import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => {
  // Read VITE_* from the monorepo root .env (only VITE_-prefixed values reach the browser).
  const env = loadEnv(mode, fileURLToPath(new URL('../..', import.meta.url)), 'VITE_');
  // The e2e run starts its own API on another port (and database); dev uses :3000.
  const apiTarget = process.env.API_PROXY_TARGET ?? 'http://localhost:3000';
  return {
    envDir: '../..',
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
        // Use package sources directly in dev/build: faster HMR, one TS pipeline.
        '@nextwave/shared': fileURLToPath(
          new URL('../../packages/shared/src/index.ts', import.meta.url),
        ),
        '@nextwave/canvas-core': fileURLToPath(
          new URL('../../packages/canvas-core/src/index.ts', import.meta.url),
        ),
      },
    },
    define: { __DEMO__: JSON.stringify(env.VITE_DEMO === '1') },
    server: {
      port: 5173,
      strictPort: true,
      // Same-origin in dev: the refresh cookie and sockets work without CORS gymnastics.
      proxy: {
        '/api': { target: apiTarget, changeOrigin: false },
        '/socket.io': { target: apiTarget, ws: true },
      },
    },
    build: { sourcemap: true, chunkSizeWarningLimit: 1500 },
    test: {
      globals: true,
      environment: 'jsdom',
      setupFiles: ['./src/test-setup.ts'],
      css: false,
      // Excalidraw's ESM build imports JSON without an import attribute, which Node refuses when
      // the package is externalised; let Vite transform it for tests that call restoreElements.
      server: { deps: { inline: [/@excalidraw\/excalidraw/] } },
    },
  };
});
