# API

Base path `/api/v1`. Interactive docs (Swagger UI): `http://localhost:4000/api/docs`. Raw spec: `/api/v1/openapi.json`. The spec lives in `apps/api/src/docs/openapi.ts`; request bodies are generated from the same Zod schemas the server validates with. Every new endpoint must be added there.

## Response shape

```jsonc
// success
{ "success": true, "message": "Signed in", "data": { /* ... */ } }
// failure
{ "success": false, "message": "Invalid input", "error": { "code": "VALIDATION_ERROR", "fields": { "password": "Use at least 10 characters" } } }
```

`error.fields` appears only for validation errors.

## Endpoints

| Method | Path             | Auth                                     | Purpose                                |
| ------ | ---------------- | ---------------------------------------- | -------------------------------------- |
| GET    | `/health`        | none                                     | Liveness                               |
| POST   | `/auth/register` | none                                     | Create account, start session          |
| POST   | `/auth/login`    | none                                     | Sign in                                |
| POST   | `/auth/refresh`  | refresh cookie + `X-DevFlow-Client: web` | Rotate refresh token, new access token |
| POST   | `/auth/logout`   | refresh cookie + `X-DevFlow-Client: web` | Revoke session (idempotent)            |
| GET    | `/auth/me`       | Bearer access token                      | Current user                           |

Workspace endpoints all need a Bearer access token. "Min role" is the lowest workspace role allowed (see `docs/WORKSPACES.md`).

| Method | Path                                                 | Min role                          | Purpose                                  |
| ------ | ---------------------------------------------------- | --------------------------------- | ---------------------------------------- |
| POST   | `/workspaces`                                        | any user                          | Create a workspace (you become Admin)    |
| GET    | `/workspaces`                                        | any user                          | Your workspaces with your role           |
| GET    | `/workspaces/:workspaceId`                           | Developer                         | Workspace details                        |
| PATCH  | `/workspaces/:workspaceId`                           | Admin                             | Rename                                   |
| GET    | `/workspaces/:workspaceId/members`                   | Developer                         | List members                             |
| PATCH  | `/workspaces/:workspaceId/members/:userId`           | Admin                             | Change role (409 `LAST_ADMIN`)           |
| DELETE | `/workspaces/:workspaceId/members/:userId`           | Developer (self) / Admin (others) | Leave or remove (409 `LAST_ADMIN`)       |
| POST   | `/workspaces/:workspaceId/invitations`               | Manager                           | Create invite link (token returned once) |
| GET    | `/workspaces/:workspaceId/invitations`               | Manager                           | Pending invitations                      |
| DELETE | `/workspaces/:workspaceId/invitations/:invitationId` | Manager                           | Revoke                                   |
| POST   | `/invitations/accept`                                | any user                          | Join using a token                       |
| GET    | `/workspaces/:workspaceId/activity`                  | Manager                           | Latest 50 audit entries                  |

Project and task endpoints are all under `/workspaces/:workspaceId/projects` (shortened to `/p` below). A Developer only reaches projects they belong to (otherwise 404). Details in `docs/PROJECTS.md`.

| Method | Path                                   | Min role  | Purpose                                             |
| ------ | -------------------------------------- | --------- | --------------------------------------------------- |
| POST   | `/p`                                   | Manager   | Create project (409 if key taken)                   |
| GET    | `/p`                                   | Developer | Visible projects                                    |
| GET    | `/p/:projectId`                        | Developer | Project details                                     |
| PATCH  | `/p/:projectId`                        | Manager   | Rename, merged-PR rule                              |
| DELETE | `/p/:projectId`                        | Manager   | Soft delete                                         |
| GET    | `/p/:projectId/members`                | Developer | Project members                                     |
| POST   | `/p/:projectId/members`                | Manager   | Add a workspace member                              |
| DELETE | `/p/:projectId/members/:userId`        | Manager   | Remove (their tasks become unassigned)              |
| GET    | `/p/:projectId/labels`                 | Developer | Labels                                              |
| POST   | `/p/:projectId/labels`                 | Manager   | Create label                                        |
| DELETE | `/p/:projectId/labels/:labelId`        | Manager   | Delete label                                        |
| GET    | `/p/:projectId/tasks`                  | Developer | Tasks (`status`, `assigneeId`, `q`; max 500)        |
| POST   | `/p/:projectId/tasks`                  | Developer | Create task                                         |
| GET    | `/p/:projectId/tasks/:taskId`          | Developer | Task details                                        |
| PATCH  | `/p/:projectId/tasks/:taskId`          | Developer | Edit fields (not status/position; rule in PROJECTS) |
| DELETE | `/p/:projectId/tasks/:taskId`          | Developer | Soft delete (manager or creator)                    |
| POST   | `/p/:projectId/tasks/:taskId/move`     | Developer | Change status and position                          |
| GET    | `/p/:projectId/tasks/:taskId/comments` | Developer | Comments                                            |
| POST   | `/p/:projectId/tasks/:taskId/comments` | Developer | Add comment                                         |
| PATCH  | `/p/:projectId/comments/:commentId`    | Developer | Edit own comment                                    |
| DELETE | `/p/:projectId/comments/:commentId`    | Developer | Delete (author or manager)                          |
| GET    | `/p/:projectId/tasks/:taskId/activity` | Developer | Task history                                        |

GitHub endpoints (see `docs/GITHUB_INTEGRATION.md`). `/p` is `/workspaces/:workspaceId/projects/:projectId`. The first group is about your own account and needs only a Bearer token.

| Method | Path                      | Min role  | Purpose                                                                    |
| ------ | ------------------------- | --------- | -------------------------------------------------------------------------- |
| GET    | `/github/status`          | any user  | Configured? Connected? Your GitHub login                                   |
| POST   | `/github/connect`         | any user  | Returns the GitHub authorise URL, sets the state cookie                    |
| GET    | `/github/callback`        | (browser) | OAuth redirect target; always redirects to the frontend                    |
| DELETE | `/github/connection`      | any user  | Delete your stored token                                                   |
| GET    | `/github/repos`           | any user  | Repositories your GitHub account can access                                |
| GET    | `/p/github`               | Developer | The project's repository, or `null`                                        |
| PUT    | `/p/github`               | Manager   | Link a repository `{ owner, name }` and run a first sync                   |
| DELETE | `/p/github`               | Manager   | Unlink (removes its commits, PRs and links)                                |
| POST   | `/p/github/sync`          | Manager   | Re-sync; idempotent                                                        |
| POST   | `/p/github/webhook`       | Manager   | (Re)register the GitHub webhook; 409 `WEBHOOK_URL_NOT_PUBLIC` on localhost |
| GET    | `/p/tasks/:taskId/github` | Developer | Commits and PRs linked to a task                                           |

## Error codes

| Status | Code                                                                         | Meaning                                                     |
| ------ | ---------------------------------------------------------------------------- | ----------------------------------------------------------- |
| 400    | `VALIDATION_ERROR`                                                           | Body failed validation; see `error.fields`                  |
| 401    | `UNAUTHENTICATED`                                                            | No or malformed `Authorization` header                      |
| 401    | `INVALID_TOKEN` / `TOKEN_EXPIRED`                                            | Bad signature or expired access token                       |
| 401    | `INVALID_CREDENTIALS`                                                        | Wrong email or password (same answer for both)              |
| 401    | `INVALID_REFRESH_TOKEN`                                                      | Refresh token unknown, expired, revoked or reused           |
| 403    | `CSRF_CHECK_FAILED`                                                          | Missing `X-DevFlow-Client` header                           |
| 403    | `FORBIDDEN`                                                                  | Authenticated but role too low                              |
| 404    | `NOT_FOUND`                                                                  | Unknown route, or a resource the caller may not know exists |
| 400    | `INVALID_INVITATION`                                                         | Invitation unknown, expired, revoked, used or not for you   |
| 409    | `EMAIL_TAKEN`                                                                | Email already registered                                    |
| 409    | `LAST_ADMIN`                                                                 | Would leave a workspace without an admin                    |
| 409    | `ALREADY_MEMBER`                                                             | You already belong to that workspace                        |
| 413    | `PAYLOAD_TOO_LARGE`                                                          | Body over 100 KB                                            |
| 429    | `RATE_LIMITED`                                                               | Too many attempts                                           |
| 500    | `INTERNAL_ERROR`                                                             | Unexpected; details are logged, never returned              |
| 503    | `GITHUB_NOT_CONFIGURED`                                                      | Server has no GitHub OAuth credentials or encryption key    |
| 409    | `GITHUB_NOT_CONNECTED` / `GITHUB_TOKEN_INVALID`                              | Caller has no usable GitHub connection                      |
| 409    | `REPOSITORY_ALREADY_CONNECTED` / `REPOSITORY_IN_USE` / `REPOSITORY_CONFLICT` | Project has a repo / repo used elsewhere / lost a race      |
| 429    | `GITHUB_RATE_LIMITED`                                                        | GitHub throttled the request                                |
| 502    | `GITHUB_UNAVAILABLE`                                                         | GitHub unreachable or erroring                              |

## Webhook receiver (Phase 6)

`POST /api/v1/webhooks/github/:repositoryId`, called by GitHub only. Headers `X-Hub-Signature-256`, `X-GitHub-Event`, `X-GitHub-Delivery`; body is raw JSON.

| Status | Code                     | Meaning                                                                |
| ------ | ------------------------ | ---------------------------------------------------------------------- |
| 202    |                          | Saved and queued                                                       |
| 200    |                          | Already received (same delivery id)                                    |
| 400    | `BAD_WEBHOOK`            | Missing headers or invalid JSON                                        |
| 401    | `INVALID_SIGNATURE`      | Unknown repository, no secret or wrong signature (same answer for all) |
| 415    | `UNSUPPORTED_MEDIA_TYPE` | Not `application/json`                                                 |
| 503    | `GITHUB_NOT_CONFIGURED`  | No `TOKEN_ENCRYPTION_KEY`                                              |

New GitHub error codes: `GITHUB_FORBIDDEN` (403, e.g. no admin rights to create a hook), `GITHUB_REJECTED` (422). Repository DTOs now include `webhook: { registered, publicUrlConfigured, pendingEvents, failedEvents, lastEventAt }`.

## Notifications (Phase 7)

| Method | Path                      | Auth     | Purpose                                           |
| ------ | ------------------------- | -------- | ------------------------------------------------- |
| GET    | `/notifications`          | any user | Latest 50 of your notifications and `unreadCount` |
| POST   | `/notifications/:id/read` | any user | Mark one read (404 if not yours)                  |
| POST   | `/notifications/read-all` | any user | Mark all read                                     |

Socket.IO is served from the same origin at `/socket.io`; see `REALTIME.md`.

## Analytics (Phase 8)

| Method | Path                                    | Auth                       | Purpose                                                     |
| ------ | --------------------------------------- | -------------------------- | ----------------------------------------------------------- |
| GET    | `/workspaces/:ws/projects/:p/analytics` | Developer (project member) | Task, throughput, lead-time, PR and CI numbers; cached 60 s |

Linked pull requests in `GET /p/tasks/:taskId/github` now carry `ci` (latest run on the PR's branch, or `null`). New notification type: `CI_FAILED`.
