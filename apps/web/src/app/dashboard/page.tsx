'use client';

import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import type { UserDto } from '@devflow/shared';
import { useAuth } from '@/components/auth/auth-provider';
import { RequireAuth } from '@/components/auth/require-auth';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { apiRequest } from '@/lib/api';
import { describeAuthError } from '@/lib/auth-errors';

function DashboardContent() {
  const router = useRouter();
  const { signOut } = useAuth();

  // A real authenticated call: sends the access token and refreshes it transparently if expired.
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => apiRequest<{ user: UserDto }>('/auth/me', { auth: true }),
  });

  async function onSignOut() {
    await signOut();
    router.replace('/login');
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col gap-6 p-6">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">DevFlow</h1>
        <Button variant="outline" onClick={onSignOut}>
          Sign out
        </Button>
      </header>

      <Card>
        <CardHeader>
          <CardTitle>Your account</CardTitle>
          <CardDescription>Signed in with a short-lived access token.</CardDescription>
        </CardHeader>
        <CardContent>
          {me.isPending && <p className="text-muted-foreground text-sm">Loading your account…</p>}
          {me.error && (
            <p role="alert" className="text-destructive text-sm">
              {describeAuthError(me.error)}
            </p>
          )}
          {me.data && (
            <dl className="space-y-1 text-sm">
              <div className="flex gap-2">
                <dt className="text-muted-foreground w-14">Name</dt>
                <dd>{me.data.user.name}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-muted-foreground w-14">Email</dt>
                <dd>{me.data.user.email}</dd>
              </div>
            </dl>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Workspaces</CardTitle>
          <CardDescription>
            Workspace management is the next phase, so nothing is listed here yet.
          </CardDescription>
        </CardHeader>
      </Card>
    </main>
  );
}

export default function DashboardPage() {
  return (
    <RequireAuth>
      <DashboardContent />
    </RequireAuth>
  );
}
