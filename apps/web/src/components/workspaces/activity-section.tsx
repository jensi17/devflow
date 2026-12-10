'use client';

import { useQuery } from '@tanstack/react-query';
import type { ActivityDto } from '@devflow/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { describeAuthError } from '@/lib/auth-errors';
import { listActivity, workspaceKeys } from '@/lib/workspaces';

/** Turns an audit entry into a sentence. Unknown actions fall back to the raw action name. */
function describe(a: ActivityDto): string {
  const who = a.actor?.name ?? 'Someone';
  const meta = a.meta ?? {};
  switch (a.action) {
    case 'WORKSPACE_CREATED':
      return `${who} created the workspace`;
    case 'WORKSPACE_RENAMED':
      return `${who} renamed it from "${String(meta.from)}" to "${String(meta.to)}"`;
    case 'MEMBER_ROLE_CHANGED':
      return `${who} changed a member's role from ${String(meta.from)} to ${String(meta.to)}`;
    case 'MEMBER_REMOVED':
      return `${who} removed a member`;
    case 'MEMBER_LEFT':
      return `${who} left the workspace`;
    case 'INVITATION_CREATED':
      return `${who} created a ${String(meta.role)} invitation`;
    case 'INVITATION_REVOKED':
      return `${who} revoked an invitation`;
    case 'INVITATION_ACCEPTED':
      return `${who} joined as ${String(meta.role)}`;
    default:
      return `${who}: ${a.action}`;
  }
}

/** Audit log. Shown to managers and admins only (the API enforces the same rule). */
export function ActivitySection({ workspaceId }: { workspaceId: string }) {
  const activity = useQuery({
    queryKey: workspaceKeys.activity(workspaceId),
    queryFn: () => listActivity(workspaceId),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Activity</CardTitle>
        <CardDescription>Recent changes to this workspace.</CardDescription>
      </CardHeader>
      <CardContent>
        {activity.isPending && <p className="text-muted-foreground text-sm">Loading…</p>}
        {activity.error && (
          <p role="alert" className="text-destructive text-sm">
            {describeAuthError(activity.error)}
          </p>
        )}
        <ul className="space-y-2 text-sm">
          {activity.data?.activity.map((a) => (
            <li key={a.id} className="flex justify-between gap-4">
              <span>{describe(a)}</span>
              <time className="text-muted-foreground shrink-0" dateTime={a.createdAt}>
                {new Date(a.createdAt).toLocaleString()}
              </time>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
