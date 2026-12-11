import { z } from 'zod';

const booleanString = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');

/** `FOO=` in a .env file arrives as an empty string; treat that as "not set". */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  FRONTEND_ORIGIN: z.string().url().default('http://localhost:3000'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

  // Access tokens are signed with this secret. Too short = guessable = anyone can forge sessions.
  JWT_ACCESS_SECRET: z.string().min(32, 'must be at least 32 characters'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900), // 15 minutes
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),

  // Max login/register attempts per IP per 15 minutes (refresh gets 3x this).
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
  // --- Upstash Redis (Phase 8). Optional: without it, rate limits and the cache are kept in this
  // process's memory (fine for one server). Empty strings count as unset.
  UPSTASH_REDIS_REST_URL: optional(z.string().url()),
  UPSTASH_REDIS_REST_TOKEN: optional(z.string().min(1)),
  // Set to "true" when running behind one reverse proxy (Render) so req.ip is the real client.
  TRUST_PROXY: booleanString,

  // --- GitHub integration (Phase 5). All optional: without them the app runs and the GitHub
  // features report "not configured" (AWAITING CONFIG). Empty strings count as unset.
  // 32 random bytes as 64 hex characters. Generate: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  TOKEN_ENCRYPTION_KEY: optional(
    z.string().regex(/^[0-9a-fA-F]{64}$/, 'must be 64 hex characters (32 bytes)'),
  ),
  GITHUB_CLIENT_ID: optional(z.string().min(1)),
  GITHUB_CLIENT_SECRET: optional(z.string().min(1)),
  // Where GitHub sends the browser back after authorising. Must equal the OAuth app's callback URL.
  API_PUBLIC_URL: z.string().url().default('http://localhost:4000'),
});

export type Env = z.infer<typeof envSchema>;

/** Parse and validate environment variables. Throws a readable error if invalid. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    // Only names and rules are reported, never values, so secrets cannot leak into logs.
    const issues = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return result.data;
}
