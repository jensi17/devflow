# Authentication

Code: `apps/api/src/modules/auth/` (session logic) and `apps/api/src/modules/rbac/` (roles). Web client: `apps/web/src/lib/api.ts`, `apps/web/src/components/auth/`.

## The two tokens

|                | Access token                                            | Refresh token                                       |
| -------------- | ------------------------------------------------------- | --------------------------------------------------- |
| Format         | JWT (HS256), claims: `sub` = user id, `iss` = `devflow` | 256-bit random string (opaque, not a JWT)           |
| Lifetime       | 15 minutes (`ACCESS_TOKEN_TTL_SECONDS`)                 | 7 days (`REFRESH_TOKEN_TTL_DAYS`)                   |
| Where it lives | JavaScript memory only (never `localStorage`)           | `httpOnly` cookie `devflow_rt`, `Path=/api/v1/auth` |
| Server storage | none (stateless)                                        | only a SHA-256 hash, with a family id               |
| Used for       | `Authorization: Bearer` on API calls                    | getting a new access token                          |

Why this split: the access token is short-lived so a leak is brief, and because it is only in memory a script cannot read it from storage. The long-lived refresh token is `httpOnly`, so JavaScript (and therefore XSS) can never read it.

## Flows

**Register / login** → server verifies, creates a new token _family_, returns `{ user, accessToken }` in the body and sets the refresh cookie.

**Page load** → no token in memory, so the web app calls `POST /auth/refresh`. The cookie is sent automatically and a new access token comes back.

**Refresh (rotation)**

```mermaid
sequenceDiagram
  participant C as Client
  participant S as API
  participant D as DB
  C->>S: POST /auth/refresh (cookie = token A)
  S->>D: find hash(A)
  alt A is active
    S->>D: retire A, create B (same family), A.replacedById = B  (one transaction)
    S-->>C: new access token + cookie B
  else A already retired (replay / race)
    S->>D: revoke every token in the family
    S-->>C: 401 INVALID_REFRESH_TOKEN
  end
```

The retire step is a compare-and-swap (`UPDATE ... WHERE id = A AND revokedAt IS NULL`). If two requests present the same token at once, exactly one wins and the loser is treated as reuse.

**Logout** → revokes the current family only (other devices keep working), clears the cookie. Idempotent.

## Password handling

- Argon2id (library defaults). Policy (shared with the web forms in `packages/shared`): 10 to 128 characters with a lowercase letter, an uppercase letter and a digit.
- Emails are trimmed and lowercased, enforced again by a database CHECK constraint.
- Login returns the same `INVALID_CREDENTIALS` for an unknown email and a wrong password, and runs a dummy hash check for unknown emails so timing does not reveal which accounts exist.

## CSRF

`/auth/refresh` and `/auth/logout` authenticate with a cookie, so they need CSRF protection. They require the header `X-DevFlow-Client: web`. A cross-site page cannot send a custom header without a CORS preflight, and our CORS policy allows only `FRONTEND_ORIGIN`. Cookies are `SameSite=Lax` locally and `Secure; SameSite=None` in production (Vercel and Render are different sites), which is why the header check matters.

## Authorization (RBAC foundation)

Roles are per workspace: `ADMIN` > `MANAGER` > `DEVELOPER` (each includes the powers below it). `requireWorkspaceRole(prisma, minimumRole)` is middleware for routes shaped `/workspaces/:workspaceId/...`:

1. The user id comes from the verified access token, never from the request.
2. The role is read from `WorkspaceMember` for exactly that (workspace, user) pair on every request, so role changes and removals apply immediately.
3. A non-member gets **404**, the same body as a workspace that does not exist. 403 would reveal that the workspace exists (IDOR protection). A member with too low a role gets 403.

Applying it to real routes happens in Phase 3. It is tested now with a throwaway app in `tests/rbac.test.ts`.

## Deliberate trade-offs

- **Access tokens are stateless**, so a logged-out user's access token stays valid for up to 15 minutes. Accepted for simplicity; the lifetime is short on purpose.
- **A refresh race counts as theft.** Two simultaneous refreshes with one cookie sign the user out. The web client prevents this by sharing one in-flight refresh request. A grace window would soften it at the cost of weaker reuse detection.
- **Sign-up reveals whether an email is registered** (`EMAIL_TAKEN`). That is standard UX; the rate limiter slows enumeration.
- **Rate limits** use Upstash Redis when configured (shared across instances) and fall back to in-memory (per process) when it is missing or down; see `ANALYTICS_AND_CI.md`. Limits are per IP: 20 login/register and 60 refresh attempts per 15 minutes by default.
- **Not built yet** (deferred by the brief): email verification and password reset.

## Configuration

See `.env.example`: `JWT_ACCESS_SECRET` (at least 32 characters, required), `ACCESS_TOKEN_TTL_SECONDS`, `REFRESH_TOKEN_TTL_DAYS`, `AUTH_RATE_LIMIT_MAX`, `TRUST_PROXY`. The server refuses to start with a weak or missing secret, and the error never prints the secret value.
