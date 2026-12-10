'use client';

import { useEffect, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/components/auth/auth-provider';
import { withNext } from '@/lib/redirect';

/**
 * Client-side route guard: shows a loading state while the session is restored, and sends
 * signed-out visitors to /login (remembering where they were going). This is only about UX.
 * Real protection is the API, which rejects every request without a valid token.
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { status, signedOutByUser } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (status !== 'unauthenticated') return;
    // After a deliberate sign-out do not remember the page: the next person to sign in on this
    // browser must not be sent to the previous user's page.
    const here = signedOutByUser ? null : window.location.pathname + window.location.search;
    router.replace(withNext('/login', here));
  }, [status, signedOutByUser, router]);

  if (status !== 'authenticated') {
    return (
      <main className="flex min-h-screen items-center justify-center p-4" aria-busy="true">
        <p className="text-muted-foreground text-sm">Loading…</p>
      </main>
    );
  }
  return <>{children}</>;
}
