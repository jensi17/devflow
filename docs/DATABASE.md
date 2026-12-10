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
