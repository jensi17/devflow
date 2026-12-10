# Local setup (Windows / PowerShell)

Prerequisites: Node 20+, pnpm (`npm install -g pnpm`), Docker Desktop (with WSL 2), Git.

```powershell
git clone https://github.com/jensi17/devflow.git
cd devflow
pnpm install
Copy-Item .env.example .env
docker compose up -d
```

`pnpm install` also generates the Prisma client and builds `packages/shared`.

## Database

Postgres runs in Docker on **host port 5433** (not 5432), so it never clashes with a native PostgreSQL install. `.env.example` already points `DATABASE_URL` at it.

```powershell
pnpm --filter @devflow/api db:migrate   # apply migrations (dev)
pnpm --filter @devflow/api db:seed      # load the demo workspace
pnpm --filter @devflow/api db:reset     # drop everything, re-migrate, re-seed
```

### Demo data

The seed creates the workspace "Acme Engineering" (projects `DEV` and `WEB`) plus a second workspace, "Rival Co", used to demonstrate isolation.

| Email           | Role in Acme    |
| --------------- | --------------- |
| priya@acme.dev  | ADMIN           |
| marcus@acme.dev | MANAGER         |
| sofia@acme.dev  | DEVELOPER       |
| olga@rival.dev  | other workspace |

All demo users share one password: the value of `SEED_DEMO_PASSWORD` in `.env`, default `DevFlow-Demo-1!`. This is a public demo value, never a real credential, and the seed refuses to run when `NODE_ENV=production`.

## Run

```powershell
pnpm dev:api                      # http://localhost:4000/api/v1/health
pnpm --filter @devflow/web dev    # http://localhost:3000
```

The login and register pages validate input and call `/api/v1/auth/*`. Those endpoints arrive in Phase 2, so until then the forms show "The sign-in service is not available yet".

## Quality checks

```powershell
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

Tests use a separate `devflow_test` database on the same Postgres, created automatically. Postgres must be running (`docker compose up -d`).

The app runs without GitHub, Redis or Resend configured. Features that need them are marked AWAITING CONFIG in `docs/PROGRESS.md`.

## Troubleshooting

- **`Authentication failed ... devflow`**: something else is on the port you are connecting to. Check `DATABASE_URL` uses port 5433.
- **Docker Desktop "unable to start"**: WSL is probably not installed. Run `wsl --install --no-distribution` in an admin PowerShell, then restart Windows.
