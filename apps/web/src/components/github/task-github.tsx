'use client';

import { useQuery } from '@tanstack/react-query';
import { describeAuthError } from '@/lib/auth-errors';
import { getTaskGitHub, githubKeys } from '@/lib/github';

const CI_STYLE = {
  success: 'bg-green-100 text-green-800',
  failure: 'bg-red-100 text-red-800',
} as const;

/** One short label for a CI run: result when finished, otherwise its state. */
function ciLabel(ci: { status: string; conclusion: string | null }) {
  return ci.status === 'completed' ? (ci.conclusion ?? 'completed') : ci.status.replace('_', ' ');
}

const PR_STYLE = {
  OPEN: 'bg-green-100 text-green-800',
  MERGED: 'bg-purple-100 text-purple-800',
  CLOSED: 'bg-red-100 text-red-800',
} as const;

/** Commits and pull requests whose message, title or branch mentioned this task's key. */
export function TaskGitHub({
  workspaceId,
  projectId,
  taskId,
}: {
  workspaceId: string;
  projectId: string;
  taskId: string;
}) {
  const links = useQuery({
    queryKey: githubKeys.taskLinks(workspaceId, projectId, taskId),
    queryFn: () => getTaskGitHub(workspaceId, projectId, taskId),
  });
  const { commits = [], pullRequests = [] } = links.data ?? {};

  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">GitHub</h3>
      {links.error && (
        <p role="alert" className="text-destructive text-sm">
          {describeAuthError(links.error)}
        </p>
      )}
      {links.data && commits.length === 0 && pullRequests.length === 0 && (
        <p className="text-muted-foreground text-sm">
          Nothing linked yet. Mention this task&apos;s key in a commit message, PR title or branch
          name.
        </p>
      )}
      <ul className="space-y-1.5 text-sm">
        {pullRequests.map((p) => (
          <li key={`pr-${p.number}`} className="flex items-start gap-2">
            <span className={`rounded px-1.5 py-0.5 text-xs ${PR_STYLE[p.state]}`}>{p.state}</span>
            <a
              href={p.url}
              target="_blank"
              rel="noreferrer"
              className="break-words underline decoration-black/25 underline-offset-4 hover:decoration-current"
            >
              #{p.number} {p.title}
            </a>
            {p.ci && (
              <a
                href={p.ci.url}
                target="_blank"
                rel="noreferrer"
                title={`${p.ci.name}: ${ciLabel(p.ci)}`}
                className={`rounded px-1.5 py-0.5 text-xs ${
                  CI_STYLE[p.ci.conclusion as keyof typeof CI_STYLE] ?? 'bg-muted'
                }`}
              >
                CI {ciLabel(p.ci)}
              </a>
            )}
          </li>
        ))}
        {commits.map((c) => (
          <li key={c.sha} className="flex items-start gap-2">
            <code className="bg-muted text-muted-foreground rounded-md px-1.5 py-0.5 font-mono text-[11px]">
              {c.sha.slice(0, 7)}
            </code>
            <a
              href={c.url}
              target="_blank"
              rel="noreferrer"
              className="break-words underline decoration-black/25 underline-offset-4 hover:decoration-current"
            >
              {c.message.split('\n')[0]}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
