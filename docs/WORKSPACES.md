# Workspaces, members and invitations

Code: `apps/api/src/modules/workspaces/` (routes, controller, service, repository) and `apps/api/src/modules/rbac/`. Web: `apps/web/src/components/workspaces/`, `apps/web/src/app/workspaces/`, `apps/web/src/app/invite/`.

A **workspace** is the tenant boundary. Projects, tasks and GitHub data (later phases) all belong to exactly one workspace, and a user can only see a workspace they are a member of.

## Permissions

| Action                                                                     | Developer | Manager | Admin |
| -------------------------------------------------------------------------- | :-------: | :-----: | :---: |
| View workspace and member list                                             |    yes    |   yes   |  yes  |
| Leave the workspace                                                        |    yes    |   yes   |  yes  |
| Create and revoke invitations, view pending invitations, view activity log |           |   yes   |  yes  |
| Invite someone to a role above your own                                    |           |   no    |  yes  |
| Rename workspace, change roles, remove other members                       |           |         |  yes  |

Any signed-in user can create a workspace and becomes its Admin.

## How isolation works

1. The user id comes from the verified access token, never from the request.
2. `requireWorkspaceRole` looks up `WorkspaceMember` for exactly (workspace in the URL, that user) on every request. The role is never cached in the token, so removals and role changes apply immediately.
3. No membership returns **404**, with a body identical to a workspace that does not exist. 403 would confirm the workspace exists. A member whose role is too low gets 403.
4. Repository queries that take ids from the URL are additionally scoped by the verified `workspaceId` (for example revoking an invitation), so a valid id from another workspace matches nothing.
5. Listing workspaces joins through `WorkspaceMember`, so it can only return the caller's own.

`tests/workspaces.test.ts` sends every workspace route as an outsider and compares the response with the one for a non-existent workspace.

## Invariants and how they are enforced

- **A workspace always has an admin.** Demoting or removing the last admin returns 409 `LAST_ADMIN`. Two admins demoting each other at the same moment would both see "2 admins" and both succeed, so the repository locks the workspace row (`SELECT ... FOR UPDATE`) inside the transaction; the second request then sees the true count. A test hammers this repeatedly.
- **Invitations are single use.** Accepting runs `UPDATE ... WHERE acceptedAt IS NULL AND revokedAt IS NULL AND expiresAt > now()` and checks that exactly one row changed, then adds the member in the same transaction. Two people racing for one link cannot both win, and a failed accept rolls back so it never burns the link.
- **Tokens are never stored.** The invite token is 256 bits of randomness, returned once at creation; only its SHA-256 hash is stored, so a database leak cannot be used to join workspaces. The pending list never includes it.
- **No privilege escalation by invitation.** You cannot create an invitation for a role above your own.
- **Generic failure.** Unknown, expired, revoked, already used and wrong-recipient links all return the same 400 `INVALID_INVITATION`, so the response reveals nothing about which case it was. An existing member gets 409 `ALREADY_MEMBER` without consuming the link.
- **Email-restricted invites.** If an email is set, only the account with that email can accept; any other account gets the generic error and does not consume the link.
- **Creator is admin atomically.** Workspace, first membership and audit entry are created in one transaction.
- Removing a member also removes their project memberships through the composite foreign key's cascade (Phase 1).

## Audit log

Every change writes an `ActivityLog` row in the same transaction as the change: `WORKSPACE_CREATED`, `WORKSPACE_RENAMED`, `MEMBER_ROLE_CHANGED`, `MEMBER_REMOVED`, `MEMBER_LEFT`, `INVITATION_CREATED`, `INVITATION_REVOKED`, `INVITATION_ACCEPTED`. Managers and admins can read the latest 50 entries.

## Web flow

- `/dashboard` lists your workspaces (with your role) and creates new ones.
- `/workspaces/:id` shows members, and for managers and admins invitations and activity. Controls you are not allowed to use are hidden, but that is only UX; the API enforces everything.
- An invitation link looks like `/invite?token=...`. If you are signed out you are sent to login and returned to the link afterwards (`?next=`, accepted only if it is a same-site path, which blocks open redirects). Opening a link never joins you automatically; you click **Accept invitation**.

## Known limits

- Invitation links are shared manually (copy and paste). No email is sent.
- Workspace deletion and ownership transfer are not built.
- The activity log shows the latest 50 entries without paging.
- Role checks happen before the transaction, so a request from someone demoted a split second earlier can still reach the transaction; the last-admin lock keeps the result safe.
