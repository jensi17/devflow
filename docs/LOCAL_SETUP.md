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

Open http://localhost:3000, create an account or sign in with a seeded demo user (see above). The API's Swagger UI is at http://localhost:4000/api/docs.

`.env` needs `JWT_ACCESS_SECRET` (at least 32 characters). Generate one with:

```powershell
[Convert]::ToBase64String((1..48 | ForEach-Object { [byte](Get-Random -Maximum 256) }))
```

The API loads the repo-root `.env` itself and refuses to start if the secret is missing or too short.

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
- **Port 5433 is already in use** (for example a second native PostgreSQL on Windows): pick another free port, such as 5434. In your `.env` set `POSTGRES_PORT=5434` and change the port in `DATABASE_URL` to match, then run `docker compose up -d` again. `docker compose ps` shows which host port the container really got.
- **Docker Desktop "unable to start"**: WSL is probably not installed. Run `wsl --install --no-distribution` in an admin PowerShell, then restart Windows.
