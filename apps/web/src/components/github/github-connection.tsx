'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { describeAuthError } from '@/lib/auth-errors';
import { disconnectGitHub, getGitHubStatus, githubKeys, startGitHubConnect } from '@/lib/github';

/** What the OAuth callback tells the user, from the `?github=` code in the redirect. */
const RESULT_TEXT: Record<string, { text: string; good: boolean }> = {
  connected: { text: 'GitHub connected.', good: true },
  denied: { text: 'You did not allow access on GitHub, so nothing was connected.', good: false },
  invalid: {
    text: 'That connection attempt expired or came from another browser. Try again.',
    good: false,
  },
  taken: { text: 'That GitHub account is already connected to another DevFlow user.', good: false },
  error: { text: 'Could not finish connecting GitHub. Try again.', good: false },
};

function Result() {
  const code = useSearchParams().get('github');
  const result = code ? RESULT_TEXT[code] : undefined;
  if (!result) return null;
  return (
    <p role="status" className={result.good ? 'text-sm' : 'text-destructive text-sm'}>
      {result.text}
    </p>
  );
}

export function GitHubConnection() {
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: githubKeys.status, queryFn: getGitHubStatus });

  const connect = useMutation({
    mutationFn: startGitHubConnect,
    // Leave the app for GitHub. The API sets a state cookie in this browser before we go.
    onSuccess: ({ url }) => window.location.assign(url),
  });
  const disconnect = useMutation({
    mutationFn: disconnectGitHub,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['github'] }),
  });

  const s = status.data;
  return (
    <Card>
      <CardHeader>
        <CardTitle>GitHub</CardTitle>
        <CardDescription>
          Connect your account to link a repository to a project. Commits and pull requests that
          mention a task key (like DEV-12) then show up on that task.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Suspense>
          <Result />
        </Suspense>
        {status.isPending && <p className="text-muted-foreground text-sm">Checking…</p>}
        {status.error && (
          <p role="alert" className="text-destructive text-sm">
            {describeAuthError(status.error)}
          </p>
        )}
        {s && !s.configured && (
          <p className="text-muted-foreground text-sm">
            GitHub is not set up on this server yet (AWAITING CONFIG). The rest of DevFlow works
            without it.
          </p>
        )}
        {s?.configured && s.connected && (
          <div className="flex items-center justify-between gap-2 text-sm">
            <span>
              Connected as <strong>{s.login}</strong>
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={disconnect.isPending}
              onClick={() => {
                if (window.confirm('Disconnect GitHub? Your stored token is deleted.')) {
                  disconnect.mutate();
                }
              }}
            >
              Disconnect
            </Button>
          </div>
        )}
        {s?.configured && !s.connected && (
          <Button onClick={() => connect.mutate()} disabled={connect.isPending}>
            Connect GitHub
          </Button>
        )}
        {(connect.error || disconnect.error) && (
          <p role="alert" className="text-destructive text-sm">
            {describeAuthError(connect.error ?? disconnect.error)}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
