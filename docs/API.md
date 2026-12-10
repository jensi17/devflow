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
