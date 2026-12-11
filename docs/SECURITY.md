# Security

A living checklist. Status is updated each phase; the full review happens in Phase 9.

| Control                                                                                 | Status                                                                                          |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Helmet security headers (strict CSP everywhere except the Swagger UI route)             | Done                                                                                            |
| CORS limited to `FRONTEND_ORIGIN`, credentials allowed                                  | Done                                                                                            |
| Request body limit (100 KB)                                                             | Done                                                                                            |
| Zod validation on all inputs so far (auth)                                              | Done, continues per module                                                                      |
| Safe error responses (no stack traces or internals)                                     | Done                                                                                            |
| Secrets redacted from logs (auth headers, cookies, token fields)                        | Done                                                                                            |
| Secrets never in git; `.env` ignored, `.env.example` only                               | Done                                                                                            |
| Environment validation: refuses weak or missing JWT secret, never echoes values         | Done                                                                                            |
| Argon2id password hashing, password policy                                              | Done                                                                                            |
| Login does not reveal whether an email exists (message and timing)                      | Done                                                                                            |
| Short-lived access tokens, algorithm pinned to HS256                                    | Done                                                                                            |
| Refresh token rotation, hashed storage, family revocation on reuse                      | Done                                                                                            |
| httpOnly + Secure + SameSite refresh cookie, path-scoped                                | Done                                                                                            |
| CSRF header check on cookie-authenticated routes                                        | Done                                                                                            |
| Auth rate limiting (Upstash Redis, in-memory fallback)                                  | Done                                                                                            |
| Workspace role checked from the database on every request, 404 for non-members          | Done, applied to all workspace routes                                                           |
| Workspace isolation tests on real endpoints                                             | Done for workspaces; each later module must add its own                                         |
| Invitation tokens: 256-bit random, hashed at rest, single use, expiring                 | Done                                                                                            |
| No privilege escalation (invite role capped at inviter's role, last admin kept)         | Done                                                                                            |
| Open-redirect-safe post-login redirect (`next`)                                         | Done                                                                                            |
| Project isolation: developers reach only their projects; cross-workspace ids give 404   | Done; tested on every project route                                                             |
| Assignees and labels validated against the project, not trusted from the client         | Done (service layer)                                                                            |
| Sign-out does not leave the previous user's page as the next login destination          | Done                                                                                            |
| Webhook HMAC verification on raw body, constant-time, uniform 401                       | Done                                                                                            |
| GitHub token encryption at rest (AES-256-GCM, random IV, tamper-detecting)              | Done                                                                                            |
| OAuth `state`: signed, expiring, bound to a same-browser cookie (login-CSRF defence)    | Done                                                                                            |
| GitHub repository chosen by the client is verified with GitHub using the caller's token | Done                                                                                            |
| Audit log for admin actions                                                             | Done for workspace changes; extended per module                                                 |
| Dependency and build-script review                                                      | Ongoing: install scripts are denied by default in `pnpm-workspace.yaml` and approved one by one |

## Reporting

This is a portfolio project. Please open a GitHub issue for security concerns.

## Real-time (Phase 7)

- Sockets authenticate with the access token at connect time and are bound to that user id; a client cannot change it.
- Joining a project room uses the same membership and visibility check as the REST API; denial is indistinguishable from "does not exist".
- Messages are ids only, never content; the client refetches through authorised REST calls.
- Sockets are cut when the access token expires, so changed rights take effect within the token lifetime.
- Incoming socket messages are capped at 10 kB and validated with Zod.

## Hardening (Phase 9)

- Production refuses to start with http origins, no trusted proxy or a placeholder JWT secret.
- Every API response is `Cache-Control: no-store`; every request has a server-generated `X-Request-Id`.
- A broad per-IP limit covers the whole API (health probes and the GitHub webhook are exempt by mount order); strict limits still protect login, register and refresh.
- Production dependencies audited clean in CI (`pnpm audit --prod --audit-level=high`).
- Readiness errors never reveal why the database is unreachable.
