'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createInvitationSchema,
  toFieldErrors,
  WORKSPACE_ROLES,
  type WorkspaceRoleName,
} from '@devflow/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { describeAuthError } from '@/lib/auth-errors';
import {
  atLeast,
  createInvitation,
  listInvitations,
  revokeInvitation,
  workspaceKeys,
} from '@/lib/workspaces';

interface Props {
  workspaceId: string;
  myRole: WorkspaceRoleName;
}

/** Shown to managers and admins. A manager can only offer roles up to their own. */
export function InvitationsSection({ workspaceId, myRole }: Props) {
  const queryClient = useQueryClient();
  const [role, setRole] = useState<WorkspaceRoleName>('DEVELOPER');
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState<string>();
  const [link, setLink] = useState<string>();
  const [copied, setCopied] = useState(false);

  const pending = useQuery({
    queryKey: workspaceKeys.invitations(workspaceId),
    queryFn: () => listInvitations(workspaceId),
  });

  const create = useMutation({
    mutationFn: (input: { role: WorkspaceRoleName; email?: string }) =>
      createInvitation(workspaceId, input),
    onSuccess: async ({ invitation }) => {
      // The raw token exists only in this response. After this it cannot be shown again.
      setLink(`${window.location.origin}/invite?token=${encodeURIComponent(invitation.token)}`);
      setCopied(false);
      setEmail('');
      await queryClient.invalidateQueries({ queryKey: workspaceKeys.invitations(workspaceId) });
      await queryClient.invalidateQueries({ queryKey: workspaceKeys.activity(workspaceId) });
    },
  });

  const revoke = useMutation({
    mutationFn: (id: string) => revokeInvitation(workspaceId, id),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: workspaceKeys.invitations(workspaceId) }),
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const parsed = createInvitationSchema.safeParse({ role, email: email.trim() || undefined });
    if (!parsed.success) {
      setEmailError(toFieldErrors(parsed.error).email);
      return;
    }
    setEmailError(undefined);
    setLink(undefined);
    create.mutate(parsed.data);
  }

  async function copy() {
    if (!link) return;
    await navigator.clipboard.writeText(link);
    setCopied(true);
  }

  const error = create.error ?? revoke.error ?? pending.error;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Invitations</CardTitle>
        <CardDescription>
          Links work once and expire after 7 days. Add an email to restrict a link to that person.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={onSubmit} noValidate className="space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1.5">
              <Label htmlFor="invite-role">Role</Label>
              <select
                id="invite-role"
                value={role}
                onChange={(e) => setRole(e.target.value as WorkspaceRoleName)}
                className="border-input bg-card h-9 rounded-[10px] border px-2.5 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25"
              >
                {WORKSPACE_ROLES.filter((r) => atLeast(myRole, r)).map((r) => (
                  <option key={r} value={r}>
                    {r.charAt(0) + r.slice(1).toLowerCase()}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-48 flex-1 space-y-1.5">
              <Label htmlFor="invite-email">Email (optional)</Label>
              <Input
                id="invite-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-invalid={emailError ? true : undefined}
              />
            </div>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? 'Creating…' : 'Create link'}
            </Button>
          </div>
          {emailError && <p className="text-destructive text-sm">{emailError}</p>}
        </form>

        {link && (
          <div className="bg-muted space-y-2 rounded-md p-3 text-sm">
            <p className="font-medium">Copy this link now. It will not be shown again.</p>
            <div className="flex gap-2">
              <Input
                readOnly
                value={link}
                aria-label="Invitation link"
                onFocus={(e) => e.target.select()}
              />
              <Button type="button" variant="outline" onClick={copy}>
                {copied ? 'Copied' : 'Copy'}
              </Button>
            </div>
          </div>
        )}

        {error && (
          <p role="alert" className="text-destructive text-sm">
            {describeAuthError(error)}
          </p>
        )}

        <div className="space-y-2">
          <h3 className="text-sm font-medium">Pending</h3>
          {pending.data?.invitations.length === 0 && (
            <p className="text-muted-foreground text-sm">No pending invitations.</p>
          )}
          <ul className="divide-y divide-black/[0.06] overflow-hidden rounded-xl ring-1 ring-black/[0.06] empty:hidden">
            {pending.data?.invitations.map((i) => (
              <li key={i.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="truncate">
                    {i.email ?? 'Anyone with the link'} ·{' '}
                    {i.role.charAt(0) + i.role.slice(1).toLowerCase()}
                  </p>
                  <p className="text-muted-foreground">
                    Expires {new Date(i.expiresAt).toLocaleDateString()}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={revoke.isPending}
                  onClick={() => revoke.mutate(i.id)}
                >
                  Revoke
                </Button>
              </li>
            ))}
          </ul>
        </div>
      </CardContent>
    </Card>
  );
}
