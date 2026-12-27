'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { describeAuthError } from '@/lib/auth-errors';
import { connectGitHubToken } from '@/lib/github';

/**
 * Connect GitHub with a personal access token. The token lives only in this component's state
 * while typing: it is sent once to the API (which asks GitHub to verify it, then stores it
 * encrypted) and is cleared from the page afterwards. Nothing goes to localStorage or the URL.
 */
export function GitHubTokenForm({ onConnected }: { onConnected?: () => void }) {
  const queryClient = useQueryClient();
  const [token, setToken] = useState('');

  const connect = useMutation({
    mutationFn: () => connectGitHubToken(token),
    onSuccess: async () => {
      setToken('');
      await queryClient.invalidateQueries({ queryKey: ['github'] });
      onConnected?.();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (token.trim().length > 0) connect.mutate();
  };

  return (
    <form onSubmit={submit} className="space-y-2" aria-label="Connect GitHub with a token">
      <label htmlFor="github-token" className="text-sm font-medium">
        Personal access token
      </label>
      <div className="flex flex-wrap gap-2">
        <Input
          id="github-token"
          name="github-token"
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="ghp_… or github_pat_…"
          className="min-w-0 flex-1"
        />
        <Button type="submit" disabled={connect.isPending || token.trim().length === 0}>
          {connect.isPending ? 'Checking…' : 'Connect'}
        </Button>
      </div>
      <p className="text-muted-foreground text-xs">
        Create one at GitHub, Settings, Developer settings, Personal access tokens. Give it read
        access to the repositories you want to link (the <code>repo</code> scope for a classic
        token). It is checked with GitHub, stored encrypted, and only ever used for your own syncs.
        Other members cannot see it.
      </p>
      {connect.error && (
        <p role="alert" className="text-destructive text-sm">
          {describeAuthError(connect.error)}
        </p>
      )}
    </form>
  );
}

/**
 * For someone connected through OAuth: opens the token form in place. Saving a token replaces the
 * stored OAuth token, so there is no moment where the account is disconnected.
 */
export function SwitchToToken() {
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        Use a token instead
      </Button>
    );
  }
  return (
    <div className="w-full space-y-2">
      <GitHubTokenForm onConnected={() => setOpen(false)} />
      <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
        Cancel
      </Button>
    </div>
  );
}
