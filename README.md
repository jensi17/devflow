# DevFlow

A developer-focused project management platform that connects **planned work** (tasks) with **actual work** (GitHub commits, pull requests, CI runs).

A commit or PR that mentions `DEV-123` automatically links to that task, and a merged PR can move the task forward according to per-project rules.

> Status: early development (Phase 0 – setup). See [docs/PROGRESS.md](docs/PROGRESS.md).

## Stack

Next.js · Express · TypeScript (strict) · PostgreSQL + Prisma · pg-boss · Socket.IO · Zod · pnpm workspaces

## Local setup

See [docs/LOCAL_SETUP.md](docs/LOCAL_SETUP.md).

## License

MIT
