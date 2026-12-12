'use client';

import { Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { RequireAuth } from '@/components/auth/require-auth';
import { Wordmark } from '@/components/brand/logo-mark';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { describeAuthError } from '@/lib/auth-errors';
import { acceptInvitation, workspaceKeys } from '@/lib/workspaces';

function InviteContent() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const token = useSearchParams().get('token');

  // Joining is an explicit click, never automatic on page load: opening a link must not change anything.
  const accept = useMutation({
    mutationFn: acceptInvitation,
    onSuccess: async ({ workspace }) => {
      await queryClient.invalidateQueries({ queryKey: workspaceKeys.all });
      router.replace(`/workspaces/${workspace.id}`);
    },
  });

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 p-4">
      <Wordmark className="text-lg" />
      <Card className="w-full max-w-sm shadow-lift [--card-spacing:--spacing(6)]">
        <CardHeader>
          <CardTitle className="text-[22px] tracking-[-0.02em]">Join a workspace</CardTitle>
          <CardDescription>You have been invited to collaborate on DevFlow.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!token ? (
            <p role="alert" className="text-destructive text-sm">
              This invitation link is incomplete. Ask for a new one.
            </p>
          ) : (
            <Button
              className="w-full"
              disabled={accept.isPending}
              onClick={() => accept.mutate(token)}
            >
              {accept.isPending ? 'Joining…' : 'Accept invitation'}
            </Button>
          )}
          {accept.error && (
            <p role="alert" className="text-destructive text-sm">
              {describeAuthError(accept.error)}
            </p>
          )}
          <Link
            href="/dashboard"
            className="text-primary block text-center text-sm font-medium hover:underline"
          >
            Back to dashboard
          </Link>
        </CardContent>
      </Card>
    </main>
  );
}

export default function InvitePage() {
  return (
    <RequireAuth>
      <Suspense>
        <InviteContent />
      </Suspense>
    </RequireAuth>
  );
}
