'use client';

import { Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { RequireAuth } from '@/components/auth/require-auth';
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
    <main className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle className="text-xl">Join a workspace</CardTitle>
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
            className="text-muted-foreground block text-center text-sm underline"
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
