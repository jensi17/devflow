# Database design (approved in Phase 0)

PostgreSQL via Prisma. Implemented in Phase 1; this is the approved design.

## Key decisions

- UUID primary keys, timestamps everywhere.
- `Project.key` (e.g. `DEV`) is unique per workspace. `Task.number` is sequential per project, with `UNIQUE(projectId, number)`. Numbers are assigned in a transaction with `UPDATE Project SET nextTaskNumber = nextTaskNumber + 1 ... RETURNING`; the row lock serializes concurrent creators.
- Soft delete (`deletedAt`) only on `Project` and `Task`.
- Duplicate prevention: webhook `deliveryId`, `(repositoryId, sha)` commits, `(repositoryId, number)` pull requests, `(taskId, commitId)` and `(taskId, pullRequestId)` links, notification `(userId, dedupeKey)`.
- Refresh tokens store only a hash plus a `familyId` for reuse detection.
- GitHub tokens are encrypted (AES-256-GCM, key from environment).

## Condition 2: project members must belong to the project's workspace

Enforced by the database with composite foreign keys:

- `Project` has `UNIQUE(id, workspaceId)`; `WorkspaceMember` has `UNIQUE(workspaceId, userId)`.
- `ProjectMember(projectId, workspaceId, userId)` has FKs `(projectId, workspaceId) → Project(id, workspaceId)` and `(workspaceId, userId) → WorkspaceMember(workspaceId, userId)` with cascade delete.
- A test will confirm a cross-workspace insert is rejected.

## Condition 1: webhook outbox

`GitHubWebhookEvent` has an `enqueuedAt` column and an index on `(status, enqueuedAt)`. See `ARCHITECTURE.md`.

## Implemented in Phase 1

Schema: `apps/api/prisma/schema.prisma`. Migration: `apps/api/prisma/migrations/*_init`. Prisma 7.10.1 (pinned: the `latest` npm tag currently points to a release candidate) with the `pg` driver adapter.

Changes from the Phase 0 sketch:

- `Project.autoMoveOnPrMerge` (boolean) became `Project.onPrMergedStatus` (nullable `TaskStatus`). `null` means the rule is off, otherwise merged PRs move linked tasks to that status. One column says both "enabled?" and "move to what?".
- `GitHubRepository.githubRepoId` is globally unique, so one GitHub repo maps to exactly one project. This keeps webhook routing unambiguous.
- `GitHubPullRequest.githubUpdatedAt` stores GitHub's own `updated_at`, used in Phase 6 to ignore stale out-of-order deliveries.
- `Project.key` stays reserved after a soft delete (the unique index ignores `deletedAt`), so `DEV-12` never refers to two different projects over time.

### Constraints Prisma cannot express (hand-written SQL in the migration)

| Constraint                                | Why                                                                                       |
| ----------------------------------------- | ----------------------------------------------------------------------------------------- |
| `User.email = lower(email)`               | The unique index is case-sensitive; this stops `A@x.dev` and `a@x.dev` being two accounts |
| `Project.key ~ '^[A-Z][A-Z0-9]{1,9}$'`    | Keys must look like `DEV`, because task references are parsed from commit text            |
| `Task.number >= 1`, `parentId <> id`      | No zero or negative numbers, and a task cannot be its own subtask                         |
| `TaskGitHubLink`: commit XOR pull request | A link points at exactly one target                                                       |
| `GitHubWebhookEvent.attempts >= 0`        | The retry counter cannot go negative                                                      |

### Tests

`apps/api/tests/database.test.ts` runs against a separate `devflow_test` database (created and migrated automatically by Jest global setup). It covers duplicate and concurrent task numbering, project-key rules, workspace-scoped project members (including the cross-workspace and mismatched-workspace attempts and cascade removal), duplicate commits, pull requests, webhook deliveries and notifications, the outbox defaults, and the CHECK constraints.

Mutation check: with the `ProjectMember(workspaceId, userId)` foreign key dropped, the cross-workspace test fails, so the test really guards the rule.

### Added in Phase 4

- `Task.position` (float, default 0) with index `(projectId, status, position)` orders cards within a column. See `docs/PROJECTS.md`.

### Added in Phase 5

- `GitHubRepository.projectId` is now unique: one repository per project, enforced by the database (migration `one_repository_per_project`). Together with the existing unique `githubRepoId`, two concurrent "connect" requests cannot both succeed.

### Not enforced by the database yet

- `Task.assigneeId` must be a member of the task's project, and `TaskLabel` should connect a task and label from the same project. Both are validated in the service layer (decided in Phase 4, see `docs/PROJECTS.md`). They could also become composite foreign keys, as was done for `ProjectMember`.

## Entities

Auth: `User`, `RefreshToken`, `GitHubAccount`.
Workspaces: `Workspace`, `WorkspaceMember` (ADMIN, MANAGER, DEVELOPER), `WorkspaceInvitation`.
Work: `Project`, `ProjectMember`, `Task`, `TaskComment`, `Label`, `TaskLabel`, `TaskActivity`.
GitHub: `GitHubRepository`, `GitHubCommit`, `GitHubPullRequest`, `GitHubPullRequestReview`, `GitHubWorkflowRun`, `GitHubWebhookEvent`, `TaskGitHubLink`.
Collaboration: `Notification`, `ActivityLog`.

## ER diagram (core relationships)

```mermaid
erDiagram
  User ||--o{ RefreshToken : has
  User ||--o| GitHubAccount : links
  User ||--o{ WorkspaceMember : joins
  Workspace ||--o{ WorkspaceMember : has
  Workspace ||--o{ WorkspaceInvitation : issues
  Workspace ||--o{ Project : owns
  Project ||--o{ ProjectMember : has
  WorkspaceMember ||--o{ ProjectMember : "composite FK (workspaceId, userId)"
  Project ||--o{ Task : contains
  Task ||--o{ Task : subtasks
  Task ||--o{ TaskComment : has
  Task ||--o{ TaskActivity : logs
  Task ||--o{ TaskLabel : tagged
  Label ||--o{ TaskLabel : applied
  Project ||--o{ GitHubRepository : connects
  GitHubRepository ||--o{ GitHubCommit : has
  GitHubRepository ||--o{ GitHubPullRequest : has
  GitHubRepository ||--o{ GitHubWorkflowRun : has
  GitHubRepository ||--o{ GitHubWebhookEvent : receives
  GitHubPullRequest ||--o{ GitHubPullRequestReview : has
  Task ||--o{ TaskGitHubLink : linked
  GitHubCommit ||--o{ TaskGitHubLink : via
  GitHubPullRequest ||--o{ TaskGitHubLink : via
  User ||--o{ Notification : receives
  Workspace ||--o{ ActivityLog : records
```
