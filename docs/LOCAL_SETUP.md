# Local setup (Windows / PowerShell)

Prerequisites: Node 20+, pnpm (`npm install -g pnpm`), Docker Desktop, Git.

```powershell
git clone https://github.com/jensi17/devflow.git
cd devflow
pnpm install
Copy-Item .env.example .env
docker compose up -d
pnpm dev:api
```

Check it works:

```powershell
curl http://localhost:4000/api/v1/health
```

Quality checks:

```powershell
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

The app runs without GitHub, Redis or Resend configured. Features that need them are marked AWAITING CONFIG in `docs/PROGRESS.md`.
