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

## Error codes

| Status | Code                              | Meaning                                                     |
| ------ | --------------------------------- | ----------------------------------------------------------- |
| 400    | `VALIDATION_ERROR`                | Body failed validation; see `error.fields`                  |
| 401    | `UNAUTHENTICATED`                 | No or malformed `Authorization` header                      |
| 401    | `INVALID_TOKEN` / `TOKEN_EXPIRED` | Bad signature or expired access token                       |
| 401    | `INVALID_CREDENTIALS`             | Wrong email or password (same answer for both)              |
| 401    | `INVALID_REFRESH_TOKEN`           | Refresh token unknown, expired, revoked or reused           |
| 403    | `CSRF_CHECK_FAILED`               | Missing `X-DevFlow-Client` header                           |
| 403    | `FORBIDDEN`                       | Authenticated but role too low                              |
| 404    | `NOT_FOUND`                       | Unknown route, or a resource the caller may not know exists |
| 400    | `INVALID_INVITATION`              | Invitation unknown, expired, revoked, used or not for you   |
| 409    | `EMAIL_TAKEN`                     | Email already registered                                    |
| 409    | `LAST_ADMIN`                      | Would leave a workspace without an admin                    |
| 409    | `ALREADY_MEMBER`                  | You already belong to that workspace                        |
| 413    | `PAYLOAD_TOO_LARGE`               | Body over 100 KB                                            |
| 429    | `RATE_LIMITED`                    | Too many attempts                                           |
| 500    | `INTERNAL_ERROR`                  | Unexpected; details are logged, never returned              |
