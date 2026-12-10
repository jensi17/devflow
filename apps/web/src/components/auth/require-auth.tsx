'use client';

import { useEffect, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/components/auth/auth-provider';

/**
 * Client-side route guard: shows a loading state while the session is restored, and sends
 * signed-out visitors to /login. This is only about UX. Real protection is the API, which
 * rejects every request without a valid token.
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login');
  }, [status, router]);

  if (status !== 'authenticated') {
    return (
      <main className="flex min-h-screen items-center justify-center p-4" aria-busy="true">
        <p className="text-muted-foreground text-sm">Loading…</p>
      </main>
    );
  }
  return <>{children}</>;
}
