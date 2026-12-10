import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';

/**
 * Creates a Prisma client backed by the `pg` driver adapter (required by Prisma 7).
 * The caller owns the client and must call `$disconnect()` on shutdown.
 */
export function createPrismaClient(connectionString: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

export type { PrismaClient };
