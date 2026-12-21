import type { GitHubRepoOptionDto, GitHubStatusDto } from '@devflow/shared';
import { AppError } from '../../common/errors';
import { newNonce, signState, verifyState } from '../../common/signed-state';
import { decryptSecret, encryptSecret } from '../../common/token-crypto';
import type { Env } from '../../config/env';
import { buildAuthorizeUrl, exchangeCodeForToken, GitHubClient } from './github.client';
import type { GitHubDataRepository } from './github.repository';

const STATE_TTL_MS = 10 * 60 * 1000;

export type CallbackOutcome = 'connected' | 'denied' | 'invalid' | 'taken' | 'error';

/** Connecting a user's GitHub account: OAuth, encrypted token storage, and token use. */
export class GitHubAccountService {
  constructor(
    private readonly data: GitHubDataRepository,
    private readonly env: Env,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  /** Marks an account that was connected with a pasted token instead of OAuth. */
  static readonly PAT_SCOPES = 'personal-access-token';

  /** Encryption key: needed for every way of connecting, because every token is stored encrypted. */
  private encryptionKey(): string | null {
    return this.env.TOKEN_ENCRYPTION_KEY ?? null;
  }

  private requireKey(): string {
    const key = this.encryptionKey();
    if (!key) {
      throw new AppError(
        503,
        'GITHUB_NOT_CONFIGURED',
        'GitHub integration is not configured on this server.',
      );
    }
    return key;
  }

  private config() {
    const {
      GITHUB_CLIENT_ID: id,
      GITHUB_CLIENT_SECRET: secret,
      TOKEN_ENCRYPTION_KEY: key,
    } = this.env;
    return id && secret && key ? { clientId: id, clientSecret: secret, key } : null;
  }

  /** OAuth ("Connect with GitHub") needs the OAuth app credentials as well as the key. */
  isConfigured(): boolean {
    return this.config() !== null;
  }

  private requireConfig() {
    const cfg = this.config();
    if (!cfg) {
      // AWAITING CONFIG: the app runs without GitHub; these features just say so.
      throw new AppError(
        503,
        'GITHUB_NOT_CONFIGURED',
        'GitHub integration is not configured on this server.',
      );
    }
    return cfg;
  }

  private get redirectUri() {
    return `${this.env.API_PUBLIC_URL}/api/v1/github/callback`;
  }

  async status(userId: string): Promise<GitHubStatusDto> {
    const account = await this.data.findAccount(userId);
    return {
      configured: this.encryptionKey() !== null,
      oauthAvailable: this.isConfigured(),
      connected: account !== null,
      method: account
        ? account.scopes === GitHubAccountService.PAT_SCOPES
          ? 'token'
          : 'oauth'
        : null,
      login: account?.login ?? null,
    };
  }

  /** Step 1: the browser is sent to this URL. The nonce also goes into a cookie. */
  startConnect(userId: string): { url: string; nonce: string } {
    const cfg = this.requireConfig();
    const nonce = newNonce();
    const state = signState(
      { u: userId, n: nonce, e: Date.now() + STATE_TTL_MS },
      this.env.JWT_ACCESS_SECRET,
    );
    return { url: buildAuthorizeUrl(cfg.clientId, this.redirectUri, state), nonce };
  }

  /**
   * Step 2: GitHub sends the browser back. Never throws to the browser: every outcome becomes a
   * redirect with a short code, so no internal detail leaks into the address bar.
   */
  async completeConnect(input: {
    code: unknown;
    state: unknown;
    cookieNonce: unknown;
    githubError: unknown;
  }): Promise<CallbackOutcome> {
    if (!this.isConfigured()) return 'error';
    if (typeof input.githubError === 'string') return 'denied';

    const payload = verifyState(input.state, this.env.JWT_ACCESS_SECRET);
    if (!payload || typeof input.cookieNonce !== 'string' || input.cookieNonce !== payload.n) {
      return 'invalid';
    }
    if (typeof input.code !== 'string' || input.code.length === 0) return 'invalid';

    const cfg = this.requireConfig();
    try {
      const { accessToken, scopes } = await exchangeCodeForToken(
        cfg.clientId,
        cfg.clientSecret,
        input.code,
        this.redirectUri,
        this.fetchFn,
      );
      const viewer = await new GitHubClient(accessToken, this.fetchFn).getViewer();
      await this.data.upsertAccount({
        userId: payload.u,
        githubUserId: viewer.id,
        login: viewer.login,
        encryptedToken: encryptSecret(accessToken, cfg.key),
        scopes,
      });
      return 'connected';
    } catch (err) {
      // Unique violation on githubUserId: that GitHub account is already linked to another user.
      if (typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002') {
        return 'taken';
      }
      return 'error';
    }
  }

  /**
   * Connect with a personal access token. The token is checked by asking GitHub who it belongs to
   * (so a wrong, expired or revoked token is refused now, not later), then stored encrypted.
   * It is never returned, logged or sent to other users; syncing uses the caller's own token, so
   * GitHub's real repository permissions apply.
   */
  async connectWithToken(userId: string, token: string): Promise<GitHubStatusDto> {
    const key = this.requireKey();
    let viewer: { id: number; login: string };
    try {
      viewer = await new GitHubClient(token, this.fetchFn).getViewer();
    } catch (err) {
      if (err instanceof AppError && err.code === 'GITHUB_TOKEN_INVALID') {
        throw new AppError(
          422,
          'GITHUB_TOKEN_REJECTED',
          'GitHub did not accept that token. Check that you copied all of it and that it has not expired.',
        );
      }
      throw err;
    }
    try {
      await this.data.upsertAccount({
        userId,
        githubUserId: viewer.id,
        login: viewer.login,
        encryptedToken: encryptSecret(token, key),
        scopes: GitHubAccountService.PAT_SCOPES,
      });
    } catch (err) {
      if (typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002') {
        throw new AppError(
          409,
          'GITHUB_ACCOUNT_TAKEN',
          'That GitHub account is already connected to another DevFlow user.',
        );
      }
      throw err;
    }
    return this.status(userId);
  }

  async disconnect(userId: string): Promise<void> {
    await this.data.deleteAccount(userId);
  }

  /** A client using the caller's own stored token. 409 if they have not connected GitHub. */
  async clientFor(userId: string): Promise<GitHubClient> {
    const key = this.requireKey();
    const account = await this.data.findAccount(userId);
    if (!account) {
      throw new AppError(409, 'GITHUB_NOT_CONNECTED', 'Connect your GitHub account first.');
    }
    let token: string;
    try {
      token = decryptSecret(account.encryptedToken, key);
    } catch {
      // Key changed or the value was damaged: the token is unusable, so ask for a fresh connection.
      throw new AppError(
        409,
        'GITHUB_TOKEN_INVALID',
        'Your GitHub connection must be renewed. Reconnect GitHub.',
      );
    }
    return new GitHubClient(token, this.fetchFn);
  }

  async listRepos(userId: string): Promise<GitHubRepoOptionDto[]> {
    const repos = await (await this.clientFor(userId)).listRepos();
    return repos.map((r) => ({
      id: r.id,
      owner: r.owner,
      name: r.name,
      fullName: r.fullName,
      private: r.private,
    }));
  }
}
