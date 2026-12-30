# GitHub integration (Phase 5)

Goal: show, on each task, the commits and pull requests that mention its key (`DEV-12`).

**Status.** Verified against real GitHub on 18 Dec 2026 (local OAuth app): connect, repository list, link to a project, sync (50 commits, 20 PRs) and a pull request linked to a task by its branch name (`V1-1-link-test` -> `V1-1`). Automated tests still use a fake GitHub. Live updates need a public API URL, so they stay off on localhost.

Not in this phase: webhooks (live updates, review status, CI runs). Those are Phase 6, because they need a public URL.

## Setup (owner, once)

1. Generate an encryption key and put it in `apps/api/.env`:
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` -> `TOKEN_ENCRYPTION_KEY=`
2. GitHub -> Settings -> Developer settings -> OAuth Apps -> New. Callback URL: `http://localhost:4000/api/v1/github/callback` (production: the deployed API URL + the same path).
3. Put the client id and secret in `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`. Set `API_PUBLIC_URL` if the API is not on `http://localhost:4000`.
4. Restart the API. `GET /api/v1/github/status` now says `configured: true`.

Losing or changing `TOKEN_ENCRYPTION_KEY` makes stored tokens unreadable; users are asked to reconnect (they are not corrupted or leaked).

## Connecting with a personal access token (PAT)

Every user can connect their own GitHub account by pasting a personal access token, with no OAuth app needed. Only `TOKEN_ENCRYPTION_KEY` has to be set on the server. The form is in the project settings (GitHub repository) and on the Home page.

```
Browser ──PUT /github/token {token}──▶ API
API: Zod shape check, GET api.github.com/user with the token (GitHub decides if it is valid),
     encrypt (AES-256-GCM), store in GitHubAccount (scopes = "personal-access-token")
```

- **One storage, two ways in.** A PAT is saved in the same `GitHubAccount` row as an OAuth token, so repository listing, linking and sync did not change. `status.method` says `oauth` or `token`.
- **Validated before it is saved.** A token GitHub rejects gives 422 `GITHUB_TOKEN_REJECTED` and nothing is stored. The same GitHub account cannot be linked to two users (409 `GITHUB_ACCOUNT_TAKEN`).
- **Private to its owner.** The token is encrypted at rest, never returned by any endpoint, never logged, never put in the URL, and the web app keeps it only in component state while typing (cleared after sending; no localStorage). Sync and "list my repositories" use the signed-in caller's own token, so other workspace members never use or see it.
- **GitHub's real permissions apply.** Repository lists and sync run with the user's own token, so GitHub shows only what that token may read. For a classic token, `repo` covers private repositories; a fine-grained token needs read access to Contents and Pull requests (and Administration to register webhooks).
- **Switching from OAuth.** A person connected through OAuth can choose "Use a token instead". Saving the token replaces the stored OAuth token in the same row, so linked repositories keep working.
- **Disconnect** deletes the stored token (revoke it on GitHub too if the user wants it gone there).

## How it works

```
Browser ──POST /github/connect──▶ API  (signs state, sets nonce cookie, returns GitHub URL)
Browser ──────────────────────▶ github.com  (user approves)
github.com ──302 ?code&state──▶ API /github/callback
API: verify state + cookie, exchange code (server to server), fetch viewer,
     encrypt token (AES-256-GCM), store  ──302──▶ frontend /dashboard?github=connected
```

Then a manager picks a repository for a project. The API asks GitHub (with the manager's token) for that repository, stores GitHub's answer, and **syncs**: reads the 50 most recent commits and pull requests, stores them, and creates links to tasks whose key appears in a commit message, PR title or PR branch name.

## Decisions (interview material)

**OAuth `state` is signed, expiring and bound to a cookie.** Without it, an attacker could make a victim's browser finish the attacker's authorisation and attach the attacker's GitHub to the victim ("login CSRF"). The state carries the user id and expiry and is HMAC-signed (constant-time compare). Its nonce must match an httpOnly cookie set in the same browser, so a copied link fails elsewhere. The callback has no Authorization header (it is a browser redirect), so identity comes from the signed state.

**Tokens are encrypted, not hashed.** Unlike passwords we must send the token back to GitHub, so it has to be recoverable. AES-256-GCM gives confidentiality and tamper detection; each value has a random IV and a `v1.` prefix for future key rotation. The token is never returned by the API, never logged, and only sent in an `Authorization` header.

**Scope `repo read:user`.** `repo` is broad (it includes write access) but classic OAuth apps have no read-only scope for private repositories. A GitHub App with fine-grained permissions would be tighter; it is a larger setup, so it is a documented trade-off. Webhooks later will need an extra scope or a different mechanism.

**The client says which repo; the server asks GitHub what it is.** Only `owner` and `name` are accepted. The numeric id, casing and URL come from GitHub, using the caller's token, so nobody can attach a repository they cannot see.

**Linking rules.** A reference only counts if its project key equals this project's key, the task exists in this project, and it is not deleted. So `UTF-8`, `OTHER-5`, a deleted task, or the same key in another workspace never link. Matching is case-sensitive and boundary-aware (`DEV-1a`, `XDEV-1` do not match).

**Sync is idempotent and ordered.** Commits are immutable (existing ones skipped); a PR is only overwritten by data with a newer GitHub `updated_at`, so stale answers cannot roll it back (this matters again when webhooks arrive out of order). It all runs in one transaction. Links use `createMany(skipDuplicates)` on unique `(taskId, commitId)` / `(taskId, pullRequestId)`.

**One repository per project, one project per repository.** Both are database unique constraints (`projectId`, `githubRepoId`), so two simultaneous "connect" requests cannot both win; the loser gets 409.

**Whose token syncs?** The manager who presses connect or "Sync now". Nothing runs in the background yet. Phase 6 webhooks will not need a user token to receive events.

## Error codes added

| Status | Code                                                     | Meaning                                                     |
| ------ | -------------------------------------------------------- | ----------------------------------------------------------- |
| 503    | `GITHUB_NOT_CONFIGURED`                                  | Server has no OAuth credentials or key                      |
| 409    | `GITHUB_NOT_CONNECTED`                                   | The caller has not connected GitHub                         |
| 409    | `GITHUB_TOKEN_INVALID`                                   | Revoked or undecryptable token: reconnect                   |
| 409    | `REPOSITORY_ALREADY_CONNECTED` / `_IN_USE` / `_CONFLICT` | Project already has one / repo used elsewhere / lost a race |
| 429    | `GITHUB_RATE_LIMITED`                                    | GitHub throttled us                                         |
| 502    | `GITHUB_UNAVAILABLE`                                     | GitHub unreachable or erroring                              |

## Known limits

- Only the 50 most recent commits and PRs are read; no paging yet.
- Commits are read from the repository's **default branch only** (`/commits` without a branch). A commit on a feature branch links after it reaches the default branch, or through its pull request (title or branch name). Found in the real-GitHub test: an empty commit on a feature branch mentioning the task key did not link.
- Commit branch names are not captured by the list API, so only PR branches are searched for keys.
- Disconnecting GitHub deletes our stored token but does not revoke it on GitHub (revoke it under GitHub settings -> Applications).
- Review status and CI are Phase 6 and 8.
