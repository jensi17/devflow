# Real-time updates and notifications (Phase 7)

Two features share one Socket.IO server: **live boards** (a card moved by someone else appears without a reload) and **notifications** (a bell with unread count).

## Design in one paragraph

The socket only carries **hints**: "task X in project Y changed" or "you have a new notification". It never carries titles, descriptions or other content. The browser reacts by refetching through the normal REST API (TanStack Query `invalidateQueries`). So every permission check stays in one place (REST), and a socket can never reveal anything the REST API would refuse.

## Connecting and rooms

- The browser connects with its access token in the Socket.IO handshake (`auth.token`). The server verifies it once; the socket is then bound to that user id. Missing, malformed, forged or expired tokens get `UNAUTHENTICATED`.
- Each user joins `user:<id>` automatically (for notifications).
- Joining `project:<id>` is an explicit `project.subscribe {workspaceId, projectId}`. It is authorised by the **same rule as REST** (workspace membership, then project visibility: developers only see projects they belong to). A denial is the same `{ok:false}` whether the project exists or not.
- Access tokens last 15 minutes but sockets live longer, so the server **disconnects a socket when its token expires**. The client refreshes its token and reconnects, which re-runs all checks and re-joins its rooms. This bounds how long a removed member could keep receiving hints.

## Events

| Event (server to client) | Room           | Payload                                                                                                                                        |
| ------------------------ | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `task.changed`           | `project:<id>` | `{ projectId, taskId, change: created/updated/moved/deleted, actorId }` (`actorId` is null for webhook changes; a client ignores its own echo) |
| `notification.created`   | `user:<id>`    | `{ id }`                                                                                                                                       |

Services depend on a small `RealtimeBus` interface, not on Socket.IO. Tests inject a recorder; with no socket server the bus does nothing and the app still works.

## Notifications

Stored in the `Notification` table first, pushed second: the row is the truth, the socket message just tells an open browser to refetch. A missed push is harmless; the bell shows it on the next load (and the bell polls every 60 s as a fallback).

| Type             | Who is told               | When                                                                                   |
| ---------------- | ------------------------- | -------------------------------------------------------------------------------------- |
| `TASK_ASSIGNED`  | the new assignee          | assignee actually changes (not on saving the same assignee, never for your own action) |
| `TASK_COMMENTED` | task assignee and creator | someone else comments                                                                  |
| `PR_MERGED`      | assignee                  | a merged PR moved their task (webhook rule)                                            |
| `PR_REVIEW`      | assignee                  | a linked PR is approved or has changes requested (not plain comments or dismissals)    |

- `(userId, dedupeKey)` is unique, so a retried webhook job cannot notify twice. A duplicate in a batch is skipped without aborting the rest.
- Creating notifications never throws into the caller: a failed notification must not fail a task update or a webhook.
- API: `GET /notifications` (latest 50 + unread count), `POST /notifications/:id/read`, `POST /notifications/read-all`. Always scoped to the signed-in user; someone else's id is a 404.

## Known limits

- A webhook that moves a task is delivered live, but if the worker crashes after moving it and before notifying, the retry sees the PR already merged and does not notify (best effort).
- Hints are not buffered: a client that was offline refetches everything on reconnect instead of replaying missed events.
- One API process only. Running several would need the Socket.IO Redis adapter (Upstash is already planned for Phase 8; not wired yet).
