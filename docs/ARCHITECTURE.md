# Architecture

DevFlow is a **modular monolith** in a pnpm monorepo: one Express API with isolated modules, one Next.js frontend, one shared package for Zod schemas and types.

## API layering

`routes` → `controller` (parse and validate input, shape the response) → `service` (business rules, transactions, permission checks) → `repository` (the only code that calls Prisma).

Cross-cutting: central error handler, structured logging (secrets redacted), Helmet, CORS limited to the frontend origin, request size limits, `/api/v1/health`.

## Authorization

Workspace membership and role are loaded from the database for the authenticated user on every protected request. Workspace IDs and roles from the client are never trusted.

## Background jobs: pg-boss instead of BullMQ

Upstash's free tier has a monthly command cap and BullMQ polls Redis constantly. pg-boss stores jobs in Postgres.

|                      | pg-boss (chosen)             | BullMQ            |
| -------------------- | ---------------------------- | ----------------- |
| Extra infrastructure | none (same Postgres)         | Redis             |
| Free-tier fit        | no command cap               | Redis command cap |
| Throughput           | lower, adds load on Postgres | much higher       |
| Delivery             | at-least-once                | at-least-once     |

Trade-off: lower throughput and extra Postgres load. Fine for this scale. Workers are therefore written to be idempotent.

## Webhook reliability: outbox + sweeper

Saving the event (Prisma) and creating the job (pg-boss) are two separate writes, so a crash between them could lose an event. To avoid that:

1. Verify the HMAC on the raw body, then insert `GitHubWebhookEvent` (`deliveryId` unique, status `RECEIVED`, `enqueuedAt` null). The table is the outbox.
2. Enqueue with `singletonKey = eventId`, then set `enqueuedAt`.
3. If enqueueing fails, respond 5xx. A redelivery with the same `deliveryId` that is still unenqueued is enqueued again instead of being ignored.
4. A scheduled sweeper (every minute) enqueues events that are `RECEIVED` and have `enqueuedAt` null or older than 60 seconds. This covers a crash between steps 1 and 2.
5. The worker is idempotent: all writes are upserts or unique-constrained inserts.

In Phase 6 we will check whether the installed pg-boss version can enqueue inside the same transaction. If it can cleanly, we use it, and the sweeper stays as the guarantee either way.

## Redis (Upstash)

Only for rate limiting and light caching (the analytics page). If it is missing or down, the app falls back to in-memory rate limiting and an in-memory cache. Details in `ANALYTICS_AND_CI.md`.
