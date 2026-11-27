import { ReactNode } from 'react';
import { BrandHeader } from '../components/Logo';

/** Centered narrow card layout for sign-in, sign-up and onboarding. */
export function AuthLayout({ children, maxWidth = 448, chip = 'GEHU' }: { children: ReactNode; maxWidth?: number; chip?: string }) {
  return (
    <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '40px 16px' }}>
      <div style={{ width: '100%', maxWidth }}>
        <BrandHeader chip={chip} />
        {children}
      </div>
    </main>
  );
}
