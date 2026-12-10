# DevFlow – working rules

Developer-focused project management linking tasks to GitHub commits, PRs and CI runs. Portfolio project: every part must be explainable in an interview.

## Stack (do not replace without asking the owner)

Next.js, TypeScript (strict), Tailwind, shadcn/ui, dnd-kit, TanStack Query · Express, Zod, Socket.IO, Swagger · PostgreSQL + Prisma · pg-boss (not BullMQ) · Upstash Redis (rate limiting and light caching only, must fall back gracefully) · pnpm workspaces · Jest + Supertest, Playwright.

## Commands (run from repo root, PowerShell)

- `pnpm install`
- `pnpm typecheck` / `pnpm lint` / `pnpm test` / `pnpm build` / `pnpm format:check`
- `pnpm dev:api` / `pnpm --filter @devflow/web dev`
- `pnpm --filter @devflow/api db:migrate` / `db:seed` / `db:reset` (Postgres is on host port 5433)
- `docker compose up -d` (local Postgres)

## Architecture rules

- Modular monolith. API modules live in `apps/api/src/modules/<name>/` with routes → controller → service → repository. No business logic in route handlers; only repositories touch Prisma.
- REST under `/api/v1`. Responses: `{ success, message, data }` or `{ success: false, message, error: { code } }`.
- Validate every input with Zod. Never log passwords, tokens or Authorization headers.
- Workspace isolation: every query for private data is scoped by workspace membership derived from the authenticated user, never from client-supplied roles or IDs.
- GitHub webhook route uses `express.raw()` and must be mounted before `express.json()`. Verify HMAC SHA-256 with a constant-time compare.
- Webhook events use an outbox: persist the event first, enqueue second, and a sweeper re-enqueues unenqueued events. Workers must be idempotent.
- `ProjectMember` rows must belong to the project's workspace, enforced by composite foreign keys.

## Process rules

- One phase at a time. Update `docs/PROGRESS.md` after each phase.
- Never fake integrations: unconfigured services are marked AWAITING CONFIG and the app still runs locally.
- Conventional commits, small steps, feature branches and PRs after Phase 0. Never commit `.env` or secrets. Never force-push `main`.
- TypeScript is pinned to 5.9.x because typescript-eslint and ts-jest do not yet support TS 7.
