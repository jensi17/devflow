'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { WORKSPACE_ROLES, type WorkspaceRoleName } from '@devflow/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { describeAuthError } from '@/lib/auth-errors';
import { changeMemberRole, listMembers, removeMember, workspaceKeys } from '@/lib/workspaces';

interface Props {
  workspaceId: string;
  myUserId: string;
  myRole: WorkspaceRoleName;
  /** Called after the current user leaves, so the page can navigate away. */
  onLeft: () => void;
}

export function MembersSection({ workspaceId, myUserId, myRole, onLeft }: Props) {
  const queryClient = useQueryClient();
  const isAdmin = myRole === 'ADMIN';
  const members = useQuery({
    queryKey: workspaceKeys.members(workspaceId),
    queryFn: () => listMembers(workspaceId),
  });

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: workspaceKeys.detail(workspaceId) });

  const roleChange = useMutation({
    mutationFn: (v: { userId: string; role: WorkspaceRoleName }) =>
      changeMemberRole(workspaceId, v.userId, v.role),
    onSettled: refresh,
  });

  const remove = useMutation({
    mutationFn: (userId: string) => removeMember(workspaceId, userId),
    onSuccess: async (_data, userId) => {
      if (userId === myUserId) {
        await queryClient.invalidateQueries({ queryKey: workspaceKeys.all });
        onLeft();
      }
    },
    onSettled: refresh,
  });

  const error = roleChange.error ?? remove.error ?? members.error;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Members</CardTitle>
        <CardDescription>
          {isAdmin ? 'You can change roles and remove people.' : 'Only admins can change roles.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {members.isPending && <p className="text-muted-foreground text-sm">Loading…</p>}
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {describeAuthError(error)}
          </p>
        )}
        <ul className="divide-y divide-black/[0.06] overflow-hidden rounded-xl ring-1 ring-black/[0.06]">
          {members.data?.members.map((m) => {
            const isMe = m.userId === myUserId;
            return (
              <li key={m.userId} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">
                    {m.name}
                    {isMe && <span className="text-muted-foreground font-normal"> (you)</span>}
                  </p>
                  <p className="text-muted-foreground truncate">{m.email}</p>
                </div>
                {isAdmin ? (
                  <select
                    aria-label={`Role for ${m.name}`}
                    value={m.role}
                    disabled={roleChange.isPending}
                    onChange={(e) =>
                      roleChange.mutate({
                        userId: m.userId,
                        role: e.target.value as WorkspaceRoleName,
                      })
                    }
                    className="border-input bg-card h-8 rounded-[10px] border px-2.5 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25"
                  >
                    {WORKSPACE_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r.charAt(0) + r.slice(1).toLowerCase()}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-muted-foreground">
                    {m.role.charAt(0) + m.role.slice(1).toLowerCase()}
                  </span>
                )}
                {(isAdmin || isMe) && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={remove.isPending}
                    onClick={() => {
                      const msg = isMe ? 'Leave this workspace?' : `Remove ${m.name}?`;
                      if (window.confirm(msg)) remove.mutate(m.userId);
                    }}
                  >
                    {isMe ? 'Leave' : 'Remove'}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
