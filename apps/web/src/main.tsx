import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router-dom';
import { AuthProvider } from './app/auth';
import { router } from './app/router';
import { OverlayProvider } from './components/overlay';
import { ApiError } from './lib/api';
import './styles/index.css';

// The canvas (Excalidraw) loads its fonts, Excalifont the hand-drawn default among them, from
// this path: /fonts/<Family>/… on our own origin, copied there by scripts/copy-excalidraw-fonts.mjs.
// Unset, it uses esm.sh, which the CSP blocks. Set before the lazy canvas chunk ever loads.
window.EXCALIDRAW_ASSET_PATH = '/';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: true,
      // Do not hammer the API on auth/permission errors; retry only transient failures.
      retry: (count, err) => count < 2 && !(err instanceof ApiError && err.status >= 400 && err.status < 500),
    },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <OverlayProvider>
          <RouterProvider router={router} />
        </OverlayProvider>
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);
