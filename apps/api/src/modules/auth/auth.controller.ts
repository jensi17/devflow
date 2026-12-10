import type { RequestHandler, Response } from 'express';
import { ok } from '../../common/response';
import type { Env } from '../../config/env';
import { REFRESH_COOKIE, refreshCookieBase, refreshCookieOptions } from './auth.cookies';
import type { AuthService, Session } from './auth.service';

/** HTTP only: parse the request, call the service, set cookies, shape the response. */
export class AuthController {
  constructor(
    private readonly service: AuthService,
    private readonly env: Env,
  ) {}

  register: RequestHandler = async (req, res) => {
    const session = await this.service.register(req.body);
    this.sendSession(res.status(201), session, 'Account created');
  };

  login: RequestHandler = async (req, res) => {
    const session = await this.service.login(req.body);
    this.sendSession(res, session, 'Signed in');
  };

  refresh: RequestHandler = async (req, res) => {
    const session = await this.service.refresh(req.cookies?.[REFRESH_COOKIE]);
    this.sendSession(res, session, 'Session refreshed');
  };

  logout: RequestHandler = async (req, res) => {
    await this.service.logout(req.cookies?.[REFRESH_COOKIE]);
    res.clearCookie(REFRESH_COOKIE, refreshCookieBase(this.env));
    res.json(ok(null, 'Signed out'));
  };

  me: RequestHandler = async (req, res) => {
    // `authenticate` guarantees req.user; the non-null assertion documents that contract.
    const user = await this.service.me(req.user!.id);
    res.json(ok({ user }));
  };

  private sendSession(res: Response, session: Session, message: string): void {
    res.cookie(REFRESH_COOKIE, session.refreshToken, refreshCookieOptions(this.env));
    // The refresh token is only in the cookie. The access token is for in-memory use by the client.
    res.json(ok({ user: session.user, accessToken: session.accessToken }, message));
  }
}
