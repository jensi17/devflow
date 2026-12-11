-- One GitHub repository per project, enforced by the database so concurrent "connect"
-- requests cannot both succeed. (The unique index also serves lookups by project.)

-- DropIndex
DROP INDEX "GitHubRepository_projectId_idx";

-- CreateIndex
CREATE UNIQUE INDEX "GitHubRepository_projectId_key" ON "GitHubRepository"("projectId");
