# CI monitoring, analytics and Redis (Phase 8)

## CI (GitHub Actions) through the webhook pipeline

`workflow_run` is a fourth event on the same pipeline as Phase 6 (signed receiver, outbox, pg-boss worker). The processor upserts the run into `GitHubWorkflowRun`.

- **Stale guard:** an older update never overwrites a newer one (compares GitHub's `updated_at`), so "queued" arriving after "completed" cannot move a run backwards. A stale delivery also announces nothing.
- **Idempotent:** keyed on GitHub's run id; replays change nothing.
- **On a pull request:** the task panel shows the newest run on the PR's branch (`CI success`, `CI failure`, `CI in progress`).
- **Notification `CI_FAILED`:** when a run finishes with `failure`, the assignees of tasks linked to an **open** PR from that branch are told. Dedupe key per webhook event and task, so a retry does not notify twice. Successes, cancellations, closed PRs and unrelated branches are silent.
- **Existing hooks need re-registering** to start receiving `workflow_run` (use "Register webhook" or `POST /p/github/webhook`; it replaces the old hook).

## Analytics

`GET /workspaces/:ws/projects/:p/analytics`, available to anyone who can see the project.

| Number                                         | How it is computed                                                                                                               |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Tasks by status, overdue, unassigned           | Live (not deleted) tasks. Overdue and unassigned ignore DONE tasks.                                                              |
| Finished per week (8 weeks, Monday start, UTC) | From the activity log: when a task last moved to DONE, only for tasks still DONE. A reopened task does not count.                |
| Lead time (30 days)                            | Task created to last moved to DONE, average and median, for tasks finished in the last 30 days.                                  |
| Open PRs, merged in 30 days, needing changes   | `GitHubPullRequest` rows. `null` if no repository is connected.                                                                  |
| CI pass rate, average minutes, last run        | Runs updated in the last 30 days. Pass rate = success / (success + failure); cancelled, skipped and unfinished runs are ignored. |

Results are cached for 60 seconds per project (key has only the project id, because the caller was already authorised and the numbers do not depend on who asks). Refreshing the page cannot hammer the database.

Known limits: throughput reads up to 5000 recent status changes and aggregates them in Node (fine at this scale; a SQL `GROUP BY` would be next); tasks created directly in DONE have no status change, so they are not counted as finished; the seeded DONE task has none for the same reason.

## Redis (Upstash) with graceful fallback

Used for two things only: **rate limiting** and the **analytics cache**. Optional (**AWAITING CONFIG** until `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are set).

- A small REST client (one HTTPS call per operation, no TCP connection, no extra dependency).
- **Rate limits:** `INCR` + `PEXPIRE ... NX` + `PTTL` in one pipeline. `NX` sets the window only once, so later hits do not extend it. The count is shared by every server instance and survives restarts.
- **Fallback:** if Redis is missing, slow or erroring, that hit is counted in this process's memory instead. After a failure the client skips Redis for 30 seconds, so an outage costs requests no timeout each. A weaker limit beats no limit, and beats failing logins because Redis is down.
- **Cache:** same idea; a failed read is a cache miss, a failed write goes to a bounded in-memory map (500 entries).
- Not yet verified against a real Upstash database or its free-tier command limits; tests use a faithful fake of the REST pipeline endpoint.
