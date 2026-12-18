# Progress

## Done

- **Phase 0 – Setup** (release `v0.0-setup`)
  - Architecture, ER design and checklist approved with two conditions (webhook outbox, workspace-scoped project members)
  - pnpm monorepo, strict TypeScript, ESLint, Prettier
  - Express app factory, Zod-validated env, pino logger with redaction, central error handler, request size limit
  - `GET /api/v1/health`, `docker-compose.yml`, `.env.example`, `CLAUDE.md`
- **Phase 1 – Database**
  - Prisma 7.10.1 schema for all MVP entities, init migration, hand-written CHECK constraints
  - Condition 1: `GitHubWebhookEvent.enqueuedAt` plus `(status, enqueuedAt)` index (outbox)
  - Condition 2: `ProjectMember` composite foreign keys, so members must belong to the project's workspace
  - Idempotent demo seed (two workspaces for isolation demos)
  - 17 database integrity tests against a separate `devflow_test` database (21 tests total)
  - `packages/shared` with Zod register/login schemas and API envelope types
  - Next.js app with Tailwind, shadcn/ui and TanStack Query; `/login` and `/register` pages with validation and loading/error states

- **Phase 2 – Authentication**
  - Register, login, `me`, logout, and rotating refresh tokens with reuse detection (family revocation), all documented in Swagger
  - Argon2id hashing, shared password policy, timing-equalised login, CSRF header check, auth rate limiting
  - RBAC foundation: role hierarchy plus `requireWorkspaceRole` middleware (404 for non-members), tested with a throwaway app
  - 62 new tests (83 total). Mutation checks confirmed the reuse-detection and role-check tests fail when the code is disabled
  - Web: in-memory access token, single-flight refresh, session restore on reload, protected `/dashboard`, working login/register/sign-out (verified in a browser)

- **Phase 3 – Workspaces**
  - Create/list/get/rename workspaces; members list, role change, remove, leave; single-use expiring invitation links; audit log (all in Swagger, see `docs/WORKSPACES.md`)
  - `requireWorkspaceRole` applied to every workspace route; isolation tests send every route as an outsider and compare with a non-existent workspace
  - Last-admin protection under concurrency (row lock), single-use invitations under concurrency (compare-and-swap), invitation tokens stored only as hashes, no role escalation via invitations
  - 36 new tests (119 total); mutation checks (no row lock, unscoped list, unscoped revoke, no role cap) each made tests fail
  - Web: workspace list and create on the dashboard, workspace page (members, roles, invitations, activity) with role-aware controls, `/invite` accept page, login redirect that preserves the destination (open-redirect safe), shared header with sign-out (verified in a browser with two users)

- **Phase 4 – Projects and tasks**
  - Projects with unique keys, project members, labels; tasks numbered `DEV-123` atomically; comments; per-change task activity; all in Swagger (see `docs/PROJECTS.md`)
  - Board order with a float `position` (midpoint, row lock, renumber when the gap is tiny); status/position change only via `POST .../move`
  - Developers see only their projects; edit/assign/delete rules by role; assignee and labels validated in the service layer; removing a member unassigns their tasks
  - 54 new API tests plus 11 board-logic tests (184 total); 8 mutation checks each made a test fail
  - Web: projects on the workspace page, kanban board (dnd-kit, optimistic moves with rollback, keyboard support), task panel (fields, comments, history), project settings (members, labels, merged-PR rule), search and "assigned to me" filters; verified in a browser as Admin and Developer
  - Fixed during browser testing: after sign-out the next login was sent to the previous user's page

- **Phase 5 – GitHub integration (OAuth, repository linking, sync)**
  - Connect a GitHub account (signed OAuth state bound to a cookie); tokens stored AES-256-GCM encrypted; link one repository per project; sync recent commits and PRs into task links by key (see `docs/GITHUB_INTEGRATION.md`)
  - 48 new tests (220 total) using a fake GitHub; 6 mutation checks each made a test fail
  - Web: GitHub card on the dashboard, repository section in project settings, linked commits/PRs on the task panel (checked in a browser with seeded rows)
  - **AWAITING CONFIG:** the real GitHub round trip is untested until an OAuth app is registered (setup steps in the doc)
  - Found while testing: the seed had linked a repo to DEV and the database allowed two repos per project, so I added a unique constraint

- **Phase 6 – Webhook pipeline**
  - Signed receiver (raw body, constant-time HMAC), outbox, pg-boss worker with retries, minute sweeper, push/PR/review processing, merged-PR rule, per-repository encrypted secret and hook registration (see `docs/WEBHOOKS.md`)
  - 67 new tests (287 total) incl. one real pg-boss round trip; 10 mutation checks each made a test fail
  - Web: live-updates status and register button in project settings
  - **AWAITING CONFIG:** real GitHub deliveries need a public `API_PUBLIC_URL` (tunnel or deploy) and the OAuth app

- **Phase 7 – Real-time and notifications**
  - Socket.IO with token auth, project rooms authorised like REST, token-expiry cut-off; live board refresh; notifications (assigned, commented, PR merged, PR review) with dedupe; bell in the header (see `docs/REALTIME.md`)
  - 20 new tests (307 total, plus 2 added for gaps); 9 mutation checks each made a test fail
  - Checked in a browser: a task assigned and moved from another session showed up live
  - Single API process only; multi-instance needs the Redis adapter (later)

- **Phase 8 – CI monitoring and analytics**
  - `workflow_run` events through the webhook pipeline; CI result on linked PRs; `CI_FAILED` notification; project analytics API and page (status counts, throughput, lead time, PR and CI numbers) cached 60 s (see `docs/ANALYTICS_AND_CI.md`)
  - Rate limiting and the cache use Upstash Redis with an in-memory fallback and a 30 s cool-down after failures
  - 29 new tests (338 total); 14 mutation checks each made a test fail
  - **AWAITING CONFIG:** real Upstash database and real GitHub Actions deliveries are untested; hooks created before this phase must be re-registered to receive `workflow_run`

- **Phase 9 – Hardening and deploy configuration**
  - CI workflow (real Postgres service, format, lint, typecheck, build, tests, prod audit), Dependabot, Render blueprint, `DEPLOYMENT.md`
  - Production config validation, readiness vs liveness probes, request ids, `Cache-Control: no-store`, general per-IP rate limit, robust shutdown and fatal-error handling
  - Dependency audit: patched `ws` and `effect` via overrides; test-tooling advisories documented
  - Deployed on free tiers (Vercel web + same-origin proxy, Render API in Singapore, Neon database); see `DEPLOYMENT.md` for what is and is not verified. **AWAITING CONFIG:** GitHub OAuth/webhooks and Upstash; real sign-in over the proxy still to confirm; Render free plan sleeps

- **UI/UX overhaul (between Phases 9 and 10, frontend only)**
  - Persistent app shell: sidebar (workspace switcher, projects, Board and Analytics per project), top bar with breadcrumbs and notifications, slide-over menu on phones. Every signed-in page lives in the `(app)` route group; URLs did not change
  - Soft-glass design ported from the Claude design canvas: Inter, frosted panels, pastel backdrop, new logo, 3D icons; restyled shell, auth, Home, board, analytics, drawer, bell (see `DESIGN.md`)
  - Framer Motion added for subtle motion (page ease-in, gliding nav pill, springs, staggered entrances), reduced-motion safe
  - No API, schema, or behaviour changes; 357 API tests still pass; production build passes

## In progress

- Nothing

## Pending

- Phase 10: Portfolio polish
- Docs still to write as features land: (`API.md`, `AUTHENTICATION.md`, `SECURITY.md` exist and grow each phase)
- Email verification and password reset are deferred by the brief
- Not built in Phase 3: workspace deletion, ownership transfer, emailing invitations (links are copied by hand), activity log paging
- Not built in Phase 4: subtasks UI, attachments, board paging beyond 500 tasks, applying the merged-PR rule (needs Phases 5–6)

## Blocked

- Nothing

## Notes

- TypeScript pinned to 5.9.x: typescript-eslint and ts-jest reject TS 7.
- Prisma pinned to 7.10.1: npm's `latest` tag currently points to an 8.0 release candidate.
- Local Postgres is on host port **5433** because a native PostgreSQL already occupies 5432 on this machine.
- Windows setup needed WSL 2 installed (admin) and a restart before Docker Desktop would start.
- Next.js app was generated by `create-next-app` (16.x); it ships an `AGENTS.md` that points to docs bundled in `node_modules/next/dist/docs/`.
- `pnpm --filter @devflow/api db:reset` is refused by Prisma's AI-agent guard unless the owner explicitly consents; run it yourself when you want a clean seed.
- Free-tier limits (Neon, Upstash, Render, Vercel) are not yet verified. They will be checked before each is relied on.
