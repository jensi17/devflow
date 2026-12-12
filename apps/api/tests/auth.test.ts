import jwt from 'jsonwebtoken';
import request from 'supertest';
import { buildTestApp } from './helpers/app';
import {
  CLIENT_HEADER,
  TEST_PASSWORD,
  cookieValue,
  logoutWith,
  rawSetCookie,
  refreshWith,
  registerUser,
  uniqueEmail,
} from './helpers/auth';
import { resetDatabase } from './helpers/db';
import { hashRefreshToken } from '../src/modules/auth/token.service';

const { app, prisma, env } = buildTestApp();

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('POST /auth/register', () => {
  it('creates an account and starts a session', async () => {
    const { res, email } = await registerUser(app, { name: '  Ada Lovelace ', email: undefined });
    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.user).toEqual({
      id: expect.any(String),
      email,
      name: 'Ada Lovelace', // trimmed
    });
    expect(typeof res.body.data.accessToken).toBe('string');
  });

  it('keeps the refresh token in an httpOnly cookie, never in the body', async () => {
    const { res, refreshToken } = await registerUser(app);
    expect(refreshToken).toBeTruthy();
    expect(JSON.stringify(res.body)).not.toContain(refreshToken);
    const cookie = rawSetCookie(res);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
    expect(cookie).toMatch(/SameSite=Lax/i);
  });

  it('never returns or stores the password in plain text', async () => {
    const { res, email } = await registerUser(app);
    expect(JSON.stringify(res.body)).not.toContain(TEST_PASSWORD);
    expect(res.body.data.user.passwordHash).toBeUndefined();
    const row = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(row.passwordHash).toMatch(/^\$argon2id\$/);
    expect(row.passwordHash).not.toContain(TEST_PASSWORD);
  });

  it('stores only a hash of the refresh token', async () => {
    const { refreshToken } = await registerUser(app);
    const rows = await prisma.refreshToken.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.tokenHash).toBe(hashRefreshToken(refreshToken));
    expect(rows[0]?.tokenHash).not.toBe(refreshToken);
  });

  it('normalises the email to lowercase', async () => {
    const { res } = await registerUser(app, { email: 'Mixed.Case@Test.DEV' });
    expect(res.status).toBe(201);
    expect(res.body.data.user.email).toBe('mixed.case@test.dev');
  });

  it('rejects a duplicate email, including different casing', async () => {
    const first = await registerUser(app, { email: 'dup@test.dev' });
    expect(first.res.status).toBe(201);
    const second = await registerUser(app, { email: 'DUP@test.dev' });
    expect(second.res.status).toBe(409);
    expect(second.res.body.error.code).toBe('EMAIL_TAKEN');
    expect(await prisma.user.count()).toBe(1);
  });

  it('lets exactly one of two simultaneous sign-ups with the same email win', async () => {
    const email = uniqueEmail();
    const results = await Promise.all([registerUser(app, { email }), registerUser(app, { email })]);
    expect(results.map((r) => r.res.status).sort()).toEqual([201, 409]);
    expect(await prisma.user.count()).toBe(1);
  });

  it.each([
    ['a weak password', { password: 'short1A' }, 'password'],
    ['a password without a number', { password: 'NoNumbersHere' }, 'password'],
    ['an invalid email', { email: 'not-an-email' }, 'email'],
    ['an empty name', { name: '   ' }, 'name'],
  ])('rejects %s with field details', async (_label, override, field) => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ name: 'Ok Name', email: uniqueEmail(), password: TEST_PASSWORD, ...override });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.fields[field]).toEqual(expect.any(String));
    expect(await prisma.user.count()).toBe(0);
  });

  it('rejects a missing body', async () => {
    const res = await request(app).post('/api/v1/auth/register');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('POST /auth/login', () => {
  it('signs in with correct credentials', async () => {
    const { email } = await registerUser(app);
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: TEST_PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe(email);
    expect(typeof res.body.data.accessToken).toBe('string');
    expect(cookieValue(res)).toBeTruthy();
  });

  it('accepts the email in any casing', async () => {
    const { email } = await registerUser(app);
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: email.toUpperCase(), password: TEST_PASSWORD });
    expect(res.status).toBe(200);
  });

  it('rejects a wrong password and sets no cookie', async () => {
    const { email } = await registerUser(app);
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: 'Wrong-Passw0rd' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(cookieValue(res)).toBeUndefined();
  });

  it('gives the same answer for an unknown email as for a wrong password', async () => {
    const { email } = await registerUser(app);
    const wrongPassword = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: 'Wrong-Passw0rd' });
    const unknownEmail = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@test.dev', password: 'Wrong-Passw0rd' });
    expect(unknownEmail.status).toBe(wrongPassword.status);
    expect(unknownEmail.body).toEqual(wrongPassword.body);
  });

  it('rejects a missing password with a validation error', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: 'a@test.dev' });
    expect(res.status).toBe(400);
    expect(res.body.error.fields.password).toEqual(expect.any(String));
  });
});

describe('GET /auth/me and access tokens', () => {
  it('returns the current user for a valid token', async () => {
    const { accessToken, email } = await registerUser(app);
    const res = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe(email);
  });

  it('rejects a request with no token', async () => {
    const res = await request(app).get('/api/v1/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  const me = (token: string) =>
    request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`);

  it('rejects a tampered token', async () => {
    const { accessToken } = await registerUser(app);
    const res = await me(accessToken.slice(0, -4) + 'AAAA');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });

  it('rejects a token signed with a different secret', async () => {
    const { userId } = await registerUser(app);
    const forged = jwt.sign({}, 'a-completely-different-secret-value-123456', {
      subject: userId,
      issuer: 'devflow',
    });
    expect((await me(forged)).body.error.code).toBe('INVALID_TOKEN');
  });

  it('rejects an unsigned (alg: none) token', async () => {
    const { userId } = await registerUser(app);
    const unsigned = jwt.sign({ sub: userId, iss: 'devflow' }, '', { algorithm: 'none' });
    expect((await me(unsigned)).status).toBe(401);
  });

  it('rejects an expired token with a distinct code', async () => {
    const { userId } = await registerUser(app);
    const expired = jwt.sign({}, env.JWT_ACCESS_SECRET, {
      subject: userId,
      issuer: 'devflow',
      expiresIn: -10,
    });
    const res = await me(expired);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_EXPIRED');
  });

  it('rejects a token whose user no longer exists', async () => {
    const { accessToken, userId } = await registerUser(app);
    await prisma.user.delete({ where: { id: userId } });
    expect((await me(accessToken)).status).toBe(401);
  });
});

describe('POST /auth/refresh (rotation)', () => {
  it('issues a new access token and a different refresh token', async () => {
    const { refreshToken } = await registerUser(app);
    const res = await refreshWith(app, refreshToken);
    expect(res.status).toBe(200);
    expect(typeof res.body.data.accessToken).toBe('string');
    const next = cookieValue(res);
    expect(next).toBeTruthy();
    expect(next).not.toBe(refreshToken);
  });

  it('retires the old token and links it to its successor in the same family', async () => {
    const { refreshToken } = await registerUser(app);
    await refreshWith(app, refreshToken);
    const rows = await prisma.refreshToken.findMany({ orderBy: { createdAt: 'asc' } });
    expect(rows).toHaveLength(2);
    const [oldRow, newRow] = rows;
    expect(oldRow?.revokedAt).not.toBeNull();
    expect(oldRow?.replacedById).toBe(newRow?.id);
    expect(newRow?.revokedAt).toBeNull();
    expect(newRow?.familyId).toBe(oldRow?.familyId);
  });

  it('lets the new refresh token be used again (a chain of rotations)', async () => {
    const { refreshToken } = await registerUser(app);
    const second = cookieValue(await refreshWith(app, refreshToken))!;
    const third = await refreshWith(app, second);
    expect(third.status).toBe(200);
  });

  it('detects reuse of a retired token and revokes the whole family', async () => {
    const { refreshToken } = await registerUser(app);
    const rotated = cookieValue(await refreshWith(app, refreshToken))!;

    // An attacker (or a buggy client) replays the already-used token.
    const replay = await refreshWith(app, refreshToken);
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('INVALID_REFRESH_TOKEN');

    // The legitimate, newest token is now dead too: the family was revoked.
    const afterwards = await refreshWith(app, rotated);
    expect(afterwards.status).toBe(401);
    expect(await prisma.refreshToken.count({ where: { revokedAt: null } })).toBe(0);
  });

  it('does not touch other sessions when one family is revoked', async () => {
    const { email } = await registerUser(app);
    const laptop = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: TEST_PASSWORD });
    const phone = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: TEST_PASSWORD });
    const laptopToken = cookieValue(laptop)!;
    const phoneToken = cookieValue(phone)!;

    await refreshWith(app, laptopToken);
    await refreshWith(app, laptopToken); // reuse on the laptop session

    expect((await refreshWith(app, phoneToken)).status).toBe(200);
  });

  it('allows only one of two simultaneous refreshes with the same token', async () => {
    const { refreshToken } = await registerUser(app);
    const results = await Promise.all([
      refreshWith(app, refreshToken),
      refreshWith(app, refreshToken),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
    // The race is treated as reuse, so no token in the family stays usable.
    expect(await prisma.refreshToken.count({ where: { revokedAt: null } })).toBe(0);
  });

  it('rejects an expired refresh token', async () => {
    const { refreshToken } = await registerUser(app);
    await prisma.refreshToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await refreshWith(app, refreshToken)).status).toBe(401);
  });

  it('rejects an unknown token and a missing cookie', async () => {
    expect((await refreshWith(app, 'not-a-real-token')).status).toBe(401);
    const noCookie = await request(app).post('/api/v1/auth/refresh').set(CLIENT_HEADER);
    expect(noCookie.status).toBe(401);
  });

  it('requires the client header (CSRF defence)', async () => {
    const { refreshToken } = await registerUser(app);
    const res = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `devflow_rt=${refreshToken}`);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_CHECK_FAILED');
    // The refused request must not have consumed the token.
    expect((await refreshWith(app, refreshToken)).status).toBe(200);
  });
});

describe('POST /auth/logout', () => {
  it('revokes the session so the refresh token stops working', async () => {
    const { refreshToken } = await registerUser(app);
    const res = await logoutWith(app, refreshToken);
    expect(res.status).toBe(200);
    expect((await refreshWith(app, refreshToken)).status).toBe(401);
    expect(await prisma.refreshToken.count({ where: { revokedAt: null } })).toBe(0);
  });

  it('clears the cookie', async () => {
    const { refreshToken } = await registerUser(app);
    const res = await logoutWith(app, refreshToken);
    const cookie = rawSetCookie(res);
    expect(cookie).toMatch(/^devflow_rt=;/);
    expect(cookie).toMatch(/Expires=Thu, 01 Jan 1970/);
  });

  it('only ends the current session, not the user’s other devices', async () => {
    const { email, refreshToken } = await registerUser(app);
    const other = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: TEST_PASSWORD });
    await logoutWith(app, refreshToken);
    expect((await refreshWith(app, cookieValue(other)!)).status).toBe(200);
  });

  it('is idempotent: succeeds with no or an unknown session', async () => {
    expect((await request(app).post('/api/v1/auth/logout').set(CLIENT_HEADER)).status).toBe(200);
    expect((await logoutWith(app, 'garbage')).status).toBe(200);
  });

  it('requires the client header', async () => {
    const { refreshToken } = await registerUser(app);
    const res = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', `devflow_rt=${refreshToken}`);
    expect(res.status).toBe(403);
    expect((await refreshWith(app, refreshToken)).status).toBe(200); // session untouched
  });
});

describe('production cookie settings', () => {
  it('marks the cookie Secure with SameSite=None (cross-site frontend)', async () => {
    const prod = buildTestApp({
      NODE_ENV: 'production',
      FRONTEND_ORIGIN: 'https://app.example.com',
      API_PUBLIC_URL: 'https://api.example.com',
      TRUST_PROXY: 'true',
      JWT_ACCESS_SECRET: 'q8Zr3vLx9TnKc2WmP7sYdA4hBj6GfEu1',
    });
    try {
      const res = await request(prod.app)
        .post('/api/v1/auth/register')
        .send({ name: 'Prod User', email: uniqueEmail(), password: TEST_PASSWORD });
      const cookie = rawSetCookie(res);
      expect(cookie).toMatch(/Secure/i);
      expect(cookie).toMatch(/SameSite=None/i);
      expect(cookie).toMatch(/HttpOnly/i);
    } finally {
      await prod.prisma.$disconnect();
    }
  });
});

describe('production cookie with the same-origin proxy', () => {
  it('uses SameSite=Lax when REFRESH_COOKIE_SAMESITE=lax', async () => {
    const prod = buildTestApp({
      NODE_ENV: 'production',
      FRONTEND_ORIGIN: 'https://app.example.com',
      API_PUBLIC_URL: 'https://api.example.com',
      TRUST_PROXY: 'true',
      JWT_ACCESS_SECRET: 'q8Zr3vLx9TnKc2WmP7sYdA4hBj6GfEu1',
      REFRESH_COOKIE_SAMESITE: 'lax',
    });
    try {
      const res = await request(prod.app)
        .post('/api/v1/auth/register')
        .send({ name: 'Lax User', email: uniqueEmail(), password: TEST_PASSWORD });
      const cookie = rawSetCookie(res);
      expect(cookie).toMatch(/SameSite=Lax/i);
      expect(cookie).toMatch(/Secure/i);
      expect(cookie).toMatch(/HttpOnly/i);
    } finally {
      await prod.prisma.$disconnect();
    }
  });
});

describe('rate limiting', () => {
  it('returns 429 after too many login attempts from one client', async () => {
    const limited = buildTestApp({ AUTH_RATE_LIMIT_MAX: '3' });
    try {
      const attempt = () =>
        request(limited.app)
          .post('/api/v1/auth/login')
          .send({ email: 'x@test.dev', password: 'Wrong-Passw0rd' });
      for (let i = 0; i < 3; i++) expect((await attempt()).status).toBe(401);
      const blocked = await attempt();
      expect(blocked.status).toBe(429);
      expect(blocked.body.error.code).toBe('RATE_LIMITED');
    } finally {
      await limited.prisma.$disconnect();
    }
  });
});

describe('API documentation', () => {
  it('serves an OpenAPI spec that lists the auth endpoints', async () => {
    const res = await request(app).get('/api/v1/openapi.json');
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.paths)).toEqual(
      expect.arrayContaining([
        '/auth/register',
        '/auth/login',
        '/auth/refresh',
        '/auth/logout',
        '/auth/me',
      ]),
    );
    // Generated from the real Zod schema, so the password rule is documented.
    const registerBody =
      res.body.paths['/auth/register'].post.requestBody.content['application/json'].schema;
    expect(registerBody.properties.password.minLength).toBe(10);
  });
});
