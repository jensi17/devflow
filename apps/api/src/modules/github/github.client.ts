import { AppError } from '../../common/errors';

const API = 'https://api.github.com';
const OAUTH = 'https://github.com/login/oauth';

/** Scopes requested at connect time. `repo` is needed to read private repositories. */
export const GITHUB_SCOPES = 'repo read:user';

export interface GitHubViewer {
  id: number;
  login: string;
}

export interface GitHubRepoInfo {
  id: number;
  owner: string;
  name: string;
  fullName: string;
  url: string;
  defaultBranch: string;
  private: boolean;
}

export interface GitHubCommitInfo {
  sha: string;
  message: string;
  authorName: string;
  authorLogin: string | null;
  url: string;
  committedAt: string;
  /** Only known for webhook pushes (the list API does not say which branch). */
  branch?: string | null;
}

export interface GitHubPullInfo {
  number: number;
  title: string;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  headBranch: string;
  baseBranch: string;
  authorLogin: string;
  url: string;
  mergedAt: string | null;
  updatedAt: string;
  /** Only present in webhook payloads. Searched for task keys ("Closes DEV-4"). */
  body?: string | null;
}

type FetchFn = typeof fetch;

/**
 * Thin wrapper over the GitHub REST API. The token is passed per instance and only ever goes in
 * the Authorization header (never logged, never put in a URL). `fetch` is injectable so tests
 * never touch the network.
 */
export class GitHubClient {
  constructor(
    private readonly token: string,
    private readonly fetchFn: FetchFn = fetch,
  ) {}

  private get<T>(path: string): Promise<T> {
    return this.request<T>('GET', path);
  }

  private async request<T>(method: string, path: string, body?: object): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchFn(`${API}${path}`, {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
        headers: {
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          Authorization: `Bearer ${this.token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'devflow',
        },
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new AppError(502, 'GITHUB_UNAVAILABLE', 'Could not reach GitHub. Try again shortly.');
    }
    if (res.status === 401) {
      throw new AppError(
        409,
        'GITHUB_TOKEN_INVALID',
        'Your GitHub connection has expired or was revoked. Reconnect GitHub.',
      );
    }
    // 403 is ambiguous on GitHub: a rate limit, or "you may not do this". The header tells them apart.
    if (
      res.status === 429 ||
      (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')
    ) {
      throw new AppError(429, 'GITHUB_RATE_LIMITED', 'GitHub rate limit reached. Try again later.');
    }
    if (res.status === 403) {
      throw new AppError(
        403,
        'GITHUB_FORBIDDEN',
        'GitHub says your account is not allowed to do that (admin access to the repository is needed).',
      );
    }
    if (res.status === 422) {
      throw new AppError(
        422,
        'GITHUB_REJECTED',
        'GitHub rejected the request (for example the webhook already exists).',
      );
    }
    if (res.status === 404) {
      throw new AppError(404, 'NOT_FOUND', 'Repository not found or not accessible.');
    }
    if (!res.ok) {
      throw new AppError(502, 'GITHUB_UNAVAILABLE', 'GitHub returned an error. Try again shortly.');
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  /** Registers our webhook on the repository. Needs admin access to it. */
  async createWebhook(
    owner: string,
    name: string,
    input: { url: string; secret: string; events: string[] },
  ): Promise<{ id: number }> {
    const hook = await this.request<{ id: number }>(
      'POST',
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/hooks`,
      {
        name: 'web',
        active: true,
        events: input.events,
        config: { url: input.url, content_type: 'json', secret: input.secret, insecure_ssl: '0' },
      },
    );
    return { id: hook.id };
  }

  async deleteWebhook(owner: string, name: string, hookId: number): Promise<void> {
    await this.request<void>(
      'DELETE',
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/hooks/${hookId}`,
    );
  }

  async getViewer(): Promise<GitHubViewer> {
    const u = await this.get<{ id: number; login: string }>('/user');
    return { id: u.id, login: u.login };
  }

  /** The 100 most recently pushed repositories the user can access. */
  async listRepos(): Promise<GitHubRepoInfo[]> {
    const rows = await this.get<RawRepo[]>('/user/repos?per_page=100&sort=pushed');
    return rows.map(toRepo);
  }

  async getRepo(owner: string, name: string): Promise<GitHubRepoInfo> {
    return toRepo(
      await this.get<RawRepo>(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`),
    );
  }

  async listCommits(owner: string, name: string): Promise<GitHubCommitInfo[]> {
    const rows = await this.get<RawCommit[]>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/commits?per_page=50`,
    );
    return rows.map((c) => ({
      sha: c.sha,
      message: c.commit.message,
      authorName: c.commit.author?.name ?? c.author?.login ?? 'unknown',
      authorLogin: c.author?.login ?? null,
      url: c.html_url,
      committedAt: c.commit.author?.date ?? c.commit.committer?.date ?? new Date(0).toISOString(),
    }));
  }

  async listPulls(owner: string, name: string): Promise<GitHubPullInfo[]> {
    const rows = await this.get<RawPull[]>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/pulls?state=all&sort=updated&direction=desc&per_page=50`,
    );
    return rows.map((p) => ({
      number: p.number,
      title: p.title,
      state: p.merged_at ? 'MERGED' : p.state === 'open' ? 'OPEN' : 'CLOSED',
      headBranch: p.head.ref,
      baseBranch: p.base.ref,
      authorLogin: p.user?.login ?? 'ghost',
      url: p.html_url,
      mergedAt: p.merged_at,
      updatedAt: p.updated_at,
    }));
  }
}

interface RawRepo {
  id: number;
  name: string;
  full_name: string;
  html_url: string;
  default_branch: string;
  private: boolean;
  owner: { login: string };
}
interface RawCommit {
  sha: string;
  html_url: string;
  author: { login: string } | null;
  commit: {
    message: string;
    author: { name: string; date: string } | null;
    committer: { date: string } | null;
  };
}
interface RawPull {
  number: number;
  title: string;
  state: 'open' | 'closed';
  html_url: string;
  merged_at: string | null;
  updated_at: string;
  head: { ref: string };
  base: { ref: string };
  user: { login: string } | null;
}

function toRepo(r: RawRepo): GitHubRepoInfo {
  return {
    id: r.id,
    owner: r.owner.login,
    name: r.name,
    fullName: r.full_name,
    url: r.html_url,
    defaultBranch: r.default_branch,
    private: r.private,
  };
}

// ───────────── OAuth (authorisation code flow) ─────────────

export function buildAuthorizeUrl(clientId: string, redirectUri: string, state: string): string {
  const q = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: GITHUB_SCOPES,
    state,
    allow_signup: 'false',
  });
  return `${OAUTH}/authorize?${q.toString()}`;
}

/** Trades the one-time `code` for an access token. Runs server to server, so the secret stays here. */
export async function exchangeCodeForToken(
  clientId: string,
  clientSecret: string,
  code: string,
  redirectUri: string,
  fetchFn: FetchFn = fetch,
): Promise<{ accessToken: string; scopes: string }> {
  let res: Response;
  try {
    res = await fetchFn(`${OAUTH}/access_token`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: redirectUri,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new AppError(502, 'GITHUB_UNAVAILABLE', 'Could not reach GitHub. Try again shortly.');
  }
  const body = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    scope?: string;
    error?: string;
  };
  // GitHub answers 200 even for a bad/expired code, with an `error` field.
  if (!res.ok || !body.access_token) {
    throw new AppError(
      400,
      'GITHUB_AUTH_FAILED',
      'GitHub did not accept the authorisation. Try connecting again.',
    );
  }
  return { accessToken: body.access_token, scopes: body.scope ?? '' };
}
