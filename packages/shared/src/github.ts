import { z } from 'zod';

/**
 * Finds task keys such as `DEV-123` in free text (commit messages, PR titles, branch names).
 *
 * Only UPPERCASE keys match, like the project keys themselves. That already avoids most false
 * positives (`utf-8`, `iso-8601`), but not all (`UTF-8` looks like key `UTF`, number 8), so the
 * caller must still check each result against the project keys that really exist.
 *
 * The lookarounds stop a match inside a longer token: `XDEV-1` and `DEV-1a` are not `DEV-1`.
 */
const TASK_KEY = /(?<![A-Za-z0-9])([A-Z][A-Z0-9]{1,9})-([1-9]\d{0,8})(?![A-Za-z0-9])/g;

export interface TaskKeyRef {
  projectKey: string;
  number: number;
}

/** Distinct task references in `text`, in order of first appearance. */
export function extractTaskKeys(text: string): TaskKeyRef[] {
  const seen = new Set<string>();
  const out: TaskKeyRef[] = [];
  for (const m of text.matchAll(TASK_KEY)) {
    const id = `${m[1]}-${m[2]}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ projectKey: m[1]!, number: Number(m[2]) });
  }
  return out;
}

// ───────────── API shapes ─────────────

const repoPart = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z0-9._-]+$/, 'Letters, numbers, dot, dash and underscore only');

/** The client only says WHICH repo; the server asks GitHub (with the caller's token) what it really is. */
export const connectRepositorySchema = z.object({ owner: repoPart, name: repoPart });
export type ConnectRepositoryInput = z.infer<typeof connectRepositorySchema>;

/**
 * A personal access token (PAT) the user pastes in. Only its shape is checked here (no spaces,
 * plausible length); GitHub decides whether it is real when the server calls GET /user with it.
 * Classic tokens look like `ghp_...`, fine-grained ones like `github_pat_...`.
 */
export const connectTokenSchema = z.object({
  token: z
    .string()
    .trim()
    .min(20, 'That token is too short')
    .max(255, 'That token is too long')
    .regex(/^[A-Za-z0-9_]+$/, 'A GitHub token has only letters, numbers and underscores'),
});
export type ConnectTokenInput = z.infer<typeof connectTokenSchema>;

export interface GitHubStatusDto {
  /** True when at least one way to connect works (a token needs only the encryption key). */
  configured: boolean;
  /** "Connect with GitHub" (OAuth) needs the OAuth app credentials; false when those are unset. */
  oauthAvailable: boolean;
  connected: boolean;
  /** How the current connection was made; null when not connected. */
  method: 'oauth' | 'token' | null;
  login: string | null;
}

export interface GitHubRepoOptionDto {
  id: number;
  owner: string;
  name: string;
  fullName: string;
  private: boolean;
}

export interface ProjectRepositoryDto {
  owner: string;
  name: string;
  url: string;
  defaultBranch: string;
  commitCount: number;
  pullRequestCount: number;
  webhook: {
    /** True once GitHub has been told to send events to us. */
    registered: boolean;
    /** False while API_PUBLIC_URL is not a public https address (GitHub cannot reach it). */
    publicUrlConfigured: boolean;
    pendingEvents: number;
    failedEvents: number;
    lastEventAt: string | null;
  };
}

export interface LinkedCommitDto {
  sha: string;
  message: string;
  authorName: string;
  url: string;
  committedAt: string;
}

/** The latest CI (GitHub Actions) run for a pull request's branch. */
export interface CiRunDto {
  name: string;
  /** queued | in_progress | completed */
  status: string;
  /** success | failure | cancelled | ... (null until completed) */
  conclusion: string | null;
  url: string;
  updatedAt: string;
}

export interface LinkedPullRequestDto {
  number: number;
  title: string;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  reviewStatus: 'NONE' | 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED';
  authorLogin: string;
  url: string;
  ci: CiRunDto | null;
}

export interface TaskGitHubDto {
  commits: LinkedCommitDto[];
  pullRequests: LinkedPullRequestDto[];
}

export interface SyncResultDto {
  commits: number;
  pullRequests: number;
  linksCreated: number;
}
