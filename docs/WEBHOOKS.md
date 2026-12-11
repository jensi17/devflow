# GitHub webhook pipeline (Phase 6)

GitHub tells DevFlow about pushes, pull requests and reviews as they happen. This document explains how an event travels from GitHub to a task, and why each step exists.

## The flow

```
GitHub ──POST──▶ receiver ──▶ outbox row ──▶ pg-boss queue ──▶ worker ──▶ commits / PRs / task links
                 (verify)     (RECEIVED)                        (idempotent)   (PROCESSED or FAILED)
                                  ▲
                                  └── sweeper re-queues events that were saved but never queued
```

1. **Receive** `POST /api/v1/webhooks/github/:repositoryId`. The route uses `express.raw()` and is mounted _before_ `express.json()`, because the signature covers the exact bytes GitHub sent; re-serialised JSON would not match.
2. **Verify** `X-Hub-Signature-256` = `sha256=` + HMAC-SHA256(body, per-repository secret). Compared with `crypto.timingSafeEqual`. An unknown repository, a repository without a secret and a wrong signature all return the same `401 INVALID_SIGNATURE`, so callers learn nothing.
3. **Save first.** The event is inserted into `GitHubWebhookEvent` (unique `deliveryId`). A repeated delivery returns `200 Already received` and does nothing else.
4. **Queue second.** The event id is sent to pg-boss and `enqueuedAt` is set. If the queue is down the error is logged and GitHub still gets `202`, because the event is safely stored.
5. **Process.** A worker loads the event and applies it. It is safe to run twice (see below).
6. **Sweep.** Every minute a scheduled job re-queues `RECEIVED` events that were never queued for 30 s, or were queued more than 15 min ago and never finished.

## Why an outbox

Saving and queueing are two systems; either can fail after the other succeeded. Writing the event to Postgres first means the worst case is a delayed event, never a lost one.

## Idempotency (running twice is harmless)

- `PROCESSED` and `FAILED` events are skipped.
- Commits are unique per `(repositoryId, sha)`, PRs per `(repositoryId, number)`, links per `(task, commit)` / `(task, PR)`; all writes are upserts or skip-duplicates.
- A PR is overwritten only by data with a newer `githubUpdatedAt`, so out-of-order deliveries cannot undo newer state.
- The "when a PR is merged" rule fires only on the transition into `MERGED`, so replays and later edits do not move tasks again.

## Retries and failure

- Transient errors increment `attempts` and are rethrown; pg-boss retries with exponential backoff (up to 5 retries). After `MAX_ATTEMPTS` (5) the event is `FAILED`.
- Permanent problems (malformed payload, event for a different repository) are marked `FAILED` immediately, no retry.
- `ping` and unsubscribed events are acknowledged and ignored.

## Events handled

| Event                 | Effect                                                                                                                              |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `push`                | Stores commits with their branch; links tasks by key in the message. Branch deletions are ignored.                                  |
| `pull_request`        | Upserts the PR; links by title, branch and body; applies the merged-PR rule once.                                                   |
| `pull_request_review` | Stores the review; status = latest decision per reviewer (CHANGES_REQUESTED > APPROVED > COMMENTED). Dismissed reviews are removed. |

`workflow_run` (CI runs) is handled in Phase 8; see `ANALYTICS_AND_CI.md`.

## Merged-PR rule

If the project's `onPrMergedStatus` is set, linked live tasks that are not already in that column and not `DONE` move to the bottom of it, under the project row lock, with a system activity entry (`actorId` null, `via: github_pull_request`). A manual sync records history but never applies the rule.

## Registration and AWAITING CONFIG

Connecting a repository generates its own random secret (stored AES-256-GCM encrypted). DevFlow then asks GitHub to create the hook (events: push, pull_request, pull_request_review, workflow_run) **only if `API_PUBLIC_URL` is a public https address**. On localhost GitHub cannot reach us, so the hook is not registered and the UI says live updates are off (**AWAITING CONFIG**). `POST /p/github/webhook` retries registration and replaces any old hook.

To try it for real: run a tunnel (for example `cloudflared tunnel --url http://localhost:4000`), set `API_PUBLIC_URL` to its https address, restart the API, connect a repository (needs the GitHub OAuth app from `GITHUB_INTEGRATION.md`). Not yet verified against real GitHub; the tests use signed simulated deliveries and a fake GitHub API, plus one run through the real pg-boss queue.
