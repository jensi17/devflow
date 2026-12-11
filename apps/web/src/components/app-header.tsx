'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/components/auth/auth-provider';
import { NotificationBell } from '@/components/realtime/notification-bell';
import { Button } from '@/components/ui/button';

/** Top bar for signed-in pages: home link and sign-out. */
export function AppHeader() {
  const router = useRouter();
  const { signOut } = useAuth();

  async function onSignOut() {
    await signOut();
    router.replace('/login');
  }

  return (
    <header className="flex items-center justify-between">
      <Link href="/dashboard" className="text-xl font-semibold">
        DevFlow
      </Link>
      <div className="flex items-center gap-2">
        <NotificationBell />
        <Button variant="outline" onClick={onSignOut}>
          Sign out
        </Button>
      </div>
    </header>
  );
}
