import {
  Prisma,
  type PrismaClient,
  type RefreshToken,
  type User,
} from '../../generated/prisma/client';

export type PublicUser = Pick<User, 'id' | 'email' | 'name'>;

export const publicUserSelect = { id: true, email: true, name: true } as const;

/** Only this layer talks to Prisma for auth data. */
export class AuthRepository {
  constructor(private readonly prisma: PrismaClient) {}

  findUserByEmail(email: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { email } });
  }

  findPublicUserById(id: string): Promise<PublicUser | null> {
    return this.prisma.user.findUnique({ where: { id }, select: publicUserSelect });
  }

  /** Returns null when the email is already registered (unique violation), so callers need no Prisma knowledge. */
  async createUser(data: {
    email: string;
    name: string;
    passwordHash: string;
  }): Promise<PublicUser | null> {
    try {
      return await this.prisma.user.create({ data, select: publicUserSelect });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return null;
      throw err;
    }
  }

  createRefreshToken(data: {
    userId: string;
    tokenHash: string;
    familyId: string;
    expiresAt: Date;
  }): Promise<RefreshToken> {
    return this.prisma.refreshToken.create({ data });
  }

  findRefreshTokenByHash(tokenHash: string): Promise<RefreshToken | null> {
    return this.prisma.refreshToken.findUnique({ where: { tokenHash } });
  }

  /**
   * Atomically retires `current` and issues its successor in the same family.
   * The `revokedAt: null` condition makes this a compare-and-swap: if two requests present the
   * same token at once, only one wins. The loser gets `false` and is treated as token reuse.
   */
  rotateRefreshToken(
    current: RefreshToken,
    next: { tokenHash: string; expiresAt: Date },
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const retired = await tx.refreshToken.updateMany({
        where: { id: current.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (retired.count !== 1) return false;

      const created = await tx.refreshToken.create({
        data: {
          userId: current.userId,
          familyId: current.familyId,
          tokenHash: next.tokenHash,
          expiresAt: next.expiresAt,
        },
      });
      await tx.refreshToken.update({
        where: { id: current.id },
        data: { replacedById: created.id },
      });
      return true;
    });
  }

  /** Revokes every still-active token in a family (logout, or reuse detected). */
  async revokeFamily(familyId: string): Promise<number> {
    const result = await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return result.count;
  }
}
