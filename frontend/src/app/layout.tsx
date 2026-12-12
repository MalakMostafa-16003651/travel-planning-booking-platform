import type { Metadata } from 'next';
import { Suspense } from 'react';
import '@fontsource/fraunces/500.css';
import '@fontsource/fraunces/600.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/manrope/600.css';
import '@fontsource/manrope/700.css';
import './globals.css';
import { PublicContentNavigation } from '@/features/public-content/boundary';
import { AppHeader } from '@/components/layout/app-header';
import { Footer } from '@/components/layout/footer';
import { ToastProvider } from '@/components/ui/toast';
import { SessionProvider } from '@/features/auth/session-provider';
import { SessionActions } from '@/features/auth/session-actions';
import { HeaderAccount } from '@/features/auth/header-account';
import { NotificationBell } from '@/features/notifications';

// Absolute link-preview URLs (og:image) need the public origin; it is set on the host as FRONTEND_ORIGIN.
function siteOrigin(): URL {
  try { return new URL(process.env.FRONTEND_ORIGIN || 'http://localhost:3001'); } catch { return new URL('http://localhost:3001'); }
}

export const metadata: Metadata = { metadataBase: siteOrigin(), title: { default: 'Travel Planning & Booking', template: '%s | Travel Planning' }, description: 'Plan thoughtful journeys with the Travel Planning and Booking Platform.' };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <SessionProvider>
          <ToastProvider>
            <AppHeader notificationSlot={<NotificationBell />} accountSlot={<HeaderAccount />} />
            <SessionActions />
            <PublicContentNavigation />
            <main id="main-content" className="page-container page-content">
              <Suspense fallback={<p role="status">Loading...</p>}>{children}</Suspense>
            </main>
            <Footer />
          </ToastProvider>
        </SessionProvider>
      </body>
    </html>
  );
}
