# Projects and tasks (Phase 4)

## Concepts

- A **project** belongs to one workspace and has a short unique **key** (`DEV`, 2–10 chars, `A-Z0-9`, starts with a letter). The key cannot be edited, and stays reserved even after the project is soft-deleted.
- A **task** has a per-project number, so its public id is `DEV-123`. This is what GitHub commits and PRs will mention in Phase 5.
- Tasks have a status (Backlog, To do, In progress, In review, Done), priority, optional assignee, due date, labels, comments and an activity history.

## Visibility and permissions

| Action                                    | Developer                                                  | Manager / Admin    |
| ----------------------------------------- | ---------------------------------------------------------- | ------------------ |
| See a project                             | Only projects they are a member of                         | All                |
| Create project, manage members and labels | No                                                         | Yes                |
| Create task, comment, move a card         | Yes (in their projects)                                    | Yes                |
| Edit a task                               | Only if they created it, are assigned, or it is unassigned | Any                |
| Assign                                    | Only themselves (or nobody)                                | Any project member |
| Delete a task                             | Only their own created tasks                               | Any                |
| Delete a comment                          | Own comments                                               | Any                |

`requireProjectAccess` runs on every project route. The project must belong to the workspace in the URL, must not be deleted, and a Developer must be a project member. Otherwise the answer is the same 404 as for a project that does not exist, so ids cannot be probed.

## Design decisions

**Task numbers.** `nextTaskNumber` is incremented inside the create transaction, so the row lock serialises concurrent creators. Numbers are never reused, even after a delete.

**Board order: a float `position`.** Each task has `position`. Moving a card between neighbours A and B sets `position = (A + B) / 2`, so only one row is written. Alternatives were considered:

- Integer positions would mean renumbering a whole column on every move.
- Floats can run out of precision after many inserts in the same spot. When the gap to a neighbour drops under `1e-6`, the column is renumbered in steps of 1024 inside the same transaction.
- The project row is locked (`FOR UPDATE`) while creating or moving, so two simultaneous moves cannot compute positions from stale neighbours.

The same rule lives in `packages/shared/src/board.ts` (`computeDrop`, `applyMove`), so the browser's optimistic update matches what the server will store. It is unit-tested in `apps/api/tests/board.test.ts`.

**Move endpoint.** Status and position change only through `POST .../tasks/:id/move` with `{ status, afterTaskId? }` (omitted = bottom, `null` = top). `PATCH` cannot change them, so there is one path to reason about.

**Assignee must be a project member: service layer, not a composite foreign key.** A composite FK would need the project id on every task/member pair and makes unassign-on-removal awkward. Instead the service checks membership on assign, and removing a workspace or project member unassigns their tasks in the same transaction. Labels are validated to belong to the same project in the same way. The trade-off: the database alone does not prevent a bad row if someone bypasses the service. Tests cover the service rules.

**Soft delete.** Projects and tasks use `deletedAt`, so history and future GitHub links are not orphaned.

**Activity.** One `TaskActivity` row per real field change (not per request), written in the same transaction as the change.

## Frontend

- Board built with dnd-kit. A 6px movement threshold lets a click open the task instead of starting a drag; keyboard dragging is supported and announcements are readable.
- Drags are optimistic: the card moves at once and snaps back if the server refuses. Drag is disabled while a filter is active, because hidden neighbours would make the position wrong.
- The task panel mirrors the server's edit rule only to disable controls; the API is what enforces it.

## Known limits

- The board loads at most 500 tasks per project.
- No subtasks UI, attachments or drag between projects yet.
- The merged-PR rule (`onPrMergedStatus`) is stored and editable, but only applied once GitHub webhooks exist (Phases 5–6).
