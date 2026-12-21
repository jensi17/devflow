import type { CookieOptions, RequestHandler } from 'express';
import { z } from 'zod';
import { notFound } from '../../common/errors';
import { ok } from '../../common/response';
import type { Env } from '../../config/env';
import type { GitHubAccountService } from './github-account.service';
import type { GitHubRepoService } from './github-repo.service';

export const STATE_COOKIE = 'devflow_gh_state';
const uuid = z.uuid();

/** Short-lived, JS-unreadable, only sent to the GitHub routes. */
function stateCookie(env: Env): CookieOptions {
  const production = env.NODE_ENV === 'production';
  return {
    httpOnly: true,
    secure: production,
    sameSite: production ? 'none' : 'lax',
    path: '/api/v1/github',
  };
}

/** HTTP only. Project access was already decided by `requireProjectAccess`. */
export class GitHubController {
  constructor(
    private readonly accounts: GitHubAccountService,
    private readonly repos: GitHubRepoService,
    private readonly env: Env,
  ) {}

  status: RequestHandler = async (req, res) => {
    res.json(ok(await this.accounts.status(req.user!.id)));
  };

  /** Connect with a pasted personal access token. The body is validated by the route (Zod). */
  connectToken: RequestHandler = async (req, res) => {
    const status = await this.accounts.connectWithToken(req.user!.id, req.body.token);
    res.json(ok(status, 'GitHub connected'));
  };

  /** Returns the GitHub URL as JSON (the browser navigates there), because an XHR cannot follow it. */
  connect: RequestHandler = (req, res) => {
    const { url, nonce } = this.accounts.startConnect(req.user!.id);
    res.cookie(STATE_COOKIE, nonce, { ...stateCookie(this.env), maxAge: 10 * 60 * 1000 });
    res.json(ok({ url }));
  };

  /** Not authenticated by header: it is a browser redirect. Identity comes from the signed state. */
  callback: RequestHandler = async (req, res) => {
    const outcome = await this.accounts.completeConnect({
      code: req.query.code,
      state: req.query.state,
      cookieNonce: req.cookies?.[STATE_COOKIE],
      githubError: req.query.error,
    });
    res.clearCookie(STATE_COOKIE, stateCookie(this.env));
    res.redirect(`${this.env.FRONTEND_ORIGIN}/dashboard?github=${outcome}`);
  };

  disconnect: RequestHandler = async (req, res) => {
    await this.accounts.disconnect(req.user!.id);
    res.json(ok(null, 'GitHub disconnected'));
  };

  listRepos: RequestHandler = async (req, res) => {
    res.json(ok({ repositories: await this.accounts.listRepos(req.user!.id) }));
  };

  getRepository: RequestHandler = async (req, res) => {
    res.json(ok({ repository: await this.repos.get(req.project!) }));
  };

  connectRepository: RequestHandler = async (req, res) => {
    const result = await this.repos.connect(req.project!, req.user!.id, req.body);
    res.status(201).json(ok(result, 'Repository connected'));
  };

  disconnectRepository: RequestHandler = async (req, res) => {
    await this.repos.disconnect(req.project!, req.user!.id);
    res.json(ok(null, 'Repository disconnected'));
  };

  registerWebhook: RequestHandler = async (req, res) => {
    const repository = await this.repos.registerWebhook(req.project!, req.user!.id);
    res.json(ok({ repository }, 'Webhook registered'));
  };

  sync: RequestHandler = async (req, res) => {
    res.json(ok(await this.repos.sync(req.project!, req.user!.id), 'Synced'));
  };

  taskLinks: RequestHandler = async (req, res) => {
    const taskId = uuid.safeParse(req.params.taskId);
    if (!taskId.success) throw notFound('Task not found');
    res.json(ok(await this.repos.linksForTask(req.project!, taskId.data)));
  };
}
