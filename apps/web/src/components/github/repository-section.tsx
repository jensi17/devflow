'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { GitHubTokenForm, SwitchToToken } from '@/components/github/github-token-form';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { describeAuthError } from '@/lib/auth-errors';
import {
  connectProjectRepository,
  disconnectGitHub,
  disconnectProjectRepository,
  getGitHubStatus,
  getProjectRepository,
  githubKeys,
  listGitHubRepos,
  registerProjectWebhook,
  syncProjectRepository,
} from '@/lib/github';

/** Managers link one GitHub repository to a project and can re-sync it. */
export function RepositorySection({
  workspaceId,
  projectId,
}: {
  workspaceId: string;
  projectId: string;
}) {
  const queryClient = useQueryClient();
  const [picked, setPicked] = useState('');
  const [note, setNote] = useState<string | null>(null);

  const status = useQuery({ queryKey: githubKeys.status, queryFn: getGitHubStatus });
  const repository = useQuery({
    queryKey: githubKeys.repository(workspaceId, projectId),
    queryFn: () => getProjectRepository(workspaceId, projectId),
  });
  const canPick = Boolean(status.data?.connected) && repository.data?.repository === null;
  const repos = useQuery({
    queryKey: githubKeys.repos,
    queryFn: listGitHubRepos,
    enabled: canPick,
  });

  // Linked tasks change after a sync, so refresh everything under this project.
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ['workspaces', workspaceId, 'projects', projectId] });

  const connect = useMutation({
    mutationFn: (fullName: string) => {
      const [owner, name] = fullName.split('/');
      return connectProjectRepository(workspaceId, projectId, { owner: owner!, name: name! });
    },
    onSuccess: async (res) => {
      setNote(
        res.sync
          ? `Linked. Read ${res.sync.commits} commits and ${res.sync.pullRequests} pull requests; made ${res.sync.linksCreated} task links.`
          : 'Linked.',
      );
      setPicked('');
      await refresh();
    },
  });
  const sync = useMutation({
    mutationFn: () => syncProjectRepository(workspaceId, projectId),
    onSuccess: async (res) => {
      setNote(`Synced. ${res.linksCreated} new task links.`);
      await refresh();
    },
  });
  const registerHook = useMutation({
    mutationFn: () => registerProjectWebhook(workspaceId, projectId),
    onSuccess: async () => {
      setNote('Webhook registered. GitHub will now send events here.');
      await refresh();
    },
  });
  const disconnect = useMutation({
    mutationFn: () => disconnectProjectRepository(workspaceId, projectId),
    onSuccess: async () => {
      setNote(null);
      await refresh();
    },
  });

  const disconnectAccount = useMutation({
    mutationFn: disconnectGitHub,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['github'] }),
  });

  const repo = repository.data?.repository;
  const error =
    connect.error ??
    sync.error ??
    registerHook.error ??
    disconnect.error ??
    disconnectAccount.error ??
    repos.error;

  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">GitHub repository</h3>
      {status.data && !status.data.configured && (
        <p className="text-muted-foreground text-sm">GitHub is not set up on this server yet.</p>
      )}
      {status.data?.configured && !status.data.connected && (
        <div className="space-y-3 rounded-2xl bg-white/60 p-4">
          <p className="text-muted-foreground text-sm">
            Connect your own GitHub account first. Your token is private to you: other members of
            this workspace never see it.
          </p>
          <GitHubTokenForm />
          {status.data.oauthAvailable && (
            <p className="text-muted-foreground text-xs">
              Prefer to sign in with GitHub? Use the button on the{' '}
              <Link
                href="/dashboard"
                className="underline decoration-black/25 underline-offset-4 hover:decoration-current"
              >
                dashboard
              </Link>
              .
            </p>
          )}
        </div>
      )}
      {status.data?.connected && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>
            Your GitHub: <strong>{status.data.login}</strong>{' '}
            <span className="text-muted-foreground">
              ({status.data.method === 'token' ? 'personal access token' : 'OAuth'})
            </span>
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={disconnectAccount.isPending}
            onClick={() => {
              if (window.confirm('Disconnect your GitHub account? Your stored token is deleted.')) {
                disconnectAccount.mutate();
              }
            }}
          >
            Disconnect GitHub
          </Button>
        </div>
      )}

      {status.data?.connected && status.data.method === 'oauth' && <SwitchToToken />}

      {repo && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl p-3.5 text-sm ring-1 ring-black/[0.08]">
          <div>
            <a href={repo.url} target="_blank" rel="noreferrer" className="font-medium underline">
              {repo.owner}/{repo.name}
            </a>
            <p className="text-muted-foreground text-xs">
              {repo.commitCount} commits and {repo.pullRequestCount} pull requests stored
            </p>
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={sync.isPending}
              onClick={() => sync.mutate()}
            >
              {sync.isPending ? 'Syncing…' : 'Sync now'}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={disconnect.isPending}
              onClick={() => {
                if (
                  window.confirm('Unlink this repository? Its commit and PR links are removed.')
                ) {
                  disconnect.mutate();
                }
              }}
            >
              Unlink
            </Button>
          </div>
        </div>
      )}

      {repo && (
        <div className="space-y-1 rounded-xl p-3.5 text-sm ring-1 ring-black/[0.08]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Live updates: <strong>{repo.webhook.registered ? 'on' : 'off'}</strong>
            </span>
            {!repo.webhook.registered && repo.webhook.publicUrlConfigured && (
              <Button
                variant="outline"
                size="sm"
                disabled={registerHook.isPending}
                onClick={() => registerHook.mutate()}
              >
                {registerHook.isPending ? 'Registering…' : 'Register webhook'}
              </Button>
            )}
          </div>
          {!repo.webhook.registered && !repo.webhook.publicUrlConfigured && (
            <p className="text-muted-foreground text-xs">
              GitHub cannot reach this server (it is not on a public https address), so live updates
              are off. Use Sync now, or set API_PUBLIC_URL to a public address.
            </p>
          )}
          {repo.webhook.registered && (
            <p className="text-muted-foreground text-xs">
              {repo.webhook.lastEventAt
                ? `Last event ${new Date(repo.webhook.lastEventAt).toLocaleString()}.`
                : 'No events received yet.'}{' '}
              {repo.webhook.pendingEvents > 0 &&
                `${repo.webhook.pendingEvents} waiting to be processed. `}
              {repo.webhook.failedEvents > 0 && (
                <span className="text-destructive">{repo.webhook.failedEvents} failed.</span>
              )}
            </p>
          )}
        </div>
      )}

      {canPick && (
        <div className="flex items-center gap-2">
          <NativeSelect
            aria-label="Repository to link"
            value={picked}
            onChange={(e) => setPicked(e.target.value)}
          >
            <option value="">
              {repos.isPending ? 'Loading repositories…' : 'Choose a repository…'}
            </option>
            {repos.data?.repositories.map((r) => (
              <option key={r.id} value={r.fullName}>
                {r.fullName}
                {r.private ? ' (private)' : ''}
              </option>
            ))}
          </NativeSelect>
          <Button
            variant="outline"
            disabled={!picked || connect.isPending}
            onClick={() => connect.mutate(picked)}
          >
            {connect.isPending ? 'Linking…' : 'Link'}
          </Button>
        </div>
      )}

      {note && (
        <p role="status" className="text-sm">
          {note}
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {describeAuthError(error)}
        </p>
      )}
      <p className="text-muted-foreground text-xs">
        Sync reads the 50 most recent commits and pull requests. With live updates on, new ones
        arrive as they happen.
      </p>
    </section>
  );
}
