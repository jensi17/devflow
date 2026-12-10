import { randomUUID } from 'node:crypto';
import type { LoginInput, RegisterInput } from '@devflow/shared';
import { AppError } from '../../common/errors';
import type { Env } from '../../config/env';
import { logger } from '../../config/logger';
import type { AuthRepository, PublicUser } from './auth.repository';
import { burnPasswordCheck, hashPassword, verifyPassword } from './password';
import { generateRefreshToken, hashRefreshToken, signAccessToken } from './token.service';

export interface Session {
  user: PublicUser;
  accessToken: string;
  /** Raw refresh token. Goes into an httpOnly cookie only; never into a response body. */
  refreshToken: string;
}

const invalidCredentials = () =>
  new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password');

// Deliberately one error for every refresh failure (unknown, expired, revoked, reused).
const invalidRefreshToken = () =>
  new AppError(401, 'INVALID_REFRESH_TOKEN', 'Session expired. Please sign in again.');

export class AuthService {
  constructor(
    private readonly repo: AuthRepository,
    private readonly env: Env,
  ) {}

  async register(input: RegisterInput): Promise<Session> {
    const passwordHash = await hashPassword(input.password);
    const user = await this.repo.createUser({
      email: input.email,
      name: input.name,
      passwordHash,
    });
    // Unique-index violation is the source of truth, so two simultaneous sign-ups cannot both win.
    if (!user) throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists');
    return this.startSession(user);
  }

  async login(input: LoginInput): Promise<Session> {
    const account = await this.repo.findUserByEmail(input.email);
    if (!account) {
      await burnPasswordCheck(input.password); // equalise timing with the wrong-password path
      throw invalidCredentials();
    }
    if (!(await verifyPassword(account.passwordHash, input.password))) throw invalidCredentials();
    return this.startSession({ id: account.id, email: account.email, name: account.name });
  }

  /**
   * Rotating refresh tokens. Every refresh retires the presented token and issues a new one in
   * the same family. If a token that was already retired shows up again, someone is replaying a
   * stolen token (or a client raced itself), so the entire family is revoked.
   */
  async refresh(rawToken: string | undefined): Promise<Session> {
    if (!rawToken) throw invalidRefreshToken();

    const stored = await this.repo.findRefreshTokenByHash(hashRefreshToken(rawToken));
    if (!stored) throw invalidRefreshToken();

    if (stored.revokedAt) {
      await this.handleReuse(stored.userId, stored.familyId);
      throw invalidRefreshToken();
    }
    if (stored.expiresAt <= new Date()) throw invalidRefreshToken();

    const next = generateRefreshToken();
    const rotated = await this.repo.rotateRefreshToken(stored, {
      tokenHash: next.hash,
      expiresAt: this.refreshExpiry(),
    });
    if (!rotated) {
      // Lost a compare-and-swap race: the same token was presented twice at once.
      await this.handleReuse(stored.userId, stored.familyId);
      throw invalidRefreshToken();
    }

    const user = await this.repo.findPublicUserById(stored.userId);
    if (!user) {
      await this.repo.revokeFamily(stored.familyId);
      throw invalidRefreshToken();
    }
    return { user, accessToken: signAccessToken(user.id, this.env), refreshToken: next.token };
  }

  /** Idempotent: always succeeds, so a client can safely retry or log out with a dead session. */
  async logout(rawToken: string | undefined): Promise<void> {
    if (!rawToken) return;
    const stored = await this.repo.findRefreshTokenByHash(hashRefreshToken(rawToken));
    if (stored) await this.repo.revokeFamily(stored.familyId);
  }

  async me(userId: string): Promise<PublicUser> {
    const user = await this.repo.findPublicUserById(userId);
    if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
    return user;
  }

  private async startSession(user: PublicUser): Promise<Session> {
    const refresh = generateRefreshToken();
    await this.repo.createRefreshToken({
      userId: user.id,
      tokenHash: refresh.hash,
      familyId: randomUUID(), // a new login starts a new family
      expiresAt: this.refreshExpiry(),
    });
    return {
      user,
      accessToken: signAccessToken(user.id, this.env),
      refreshToken: refresh.token,
    };
  }

  private async handleReuse(userId: string, familyId: string): Promise<void> {
    const revoked = await this.repo.revokeFamily(familyId);
    // Log identifiers only, never the token itself.
    logger.warn({ userId, familyId, revoked }, 'Refresh token reuse detected; family revoked');
  }

  private refreshExpiry(): Date {
    return new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
  }
}
