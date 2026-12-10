import { loginSchema, registerSchema } from '@devflow/shared';
import { z } from 'zod';

/**
 * OpenAPI 3.0 description of the API. Request bodies are generated from the same Zod schemas
 * the server validates with, so the documentation cannot drift from the real rules.
 * Add each new module's paths here as it is implemented.
 */

const body = (schema: z.ZodType) => ({
  required: true,
  content: {
    'application/json': { schema: z.toJSONSchema(schema, { io: 'input', target: 'openapi-3.0' }) },
  },
});

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
});

const sessionResponse = (description: string) => ({
  description,
  headers: {
    'Set-Cookie': {
      description:
        'devflow_rt: rotating refresh token. httpOnly, Path=/api/v1/auth, Secure + SameSite=None in production.',
      schema: { type: 'string' },
    },
  },
  content: { 'application/json': { schema: { $ref: '#/components/schemas/SessionResponse' } } },
});

const clientHeader = {
  name: 'X-DevFlow-Client',
  in: 'header',
  required: true,
  description: 'Must be "web". CSRF defence: forces a CORS preflight for cross-site callers.',
  schema: { type: 'string', enum: ['web'] },
};

export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'DevFlow API',
    version: '0.2.0',
    description:
      'Links planned work (tasks) to actual work (GitHub commits, PRs, CI runs). ' +
      'Every response uses `{ success, message, data }` or `{ success: false, message, error: { code } }`.',
  },
  servers: [{ url: '/api/v1' }],
  tags: [
    { name: 'Health', description: 'Liveness' },
    { name: 'Auth', description: 'Accounts and sessions' },
  ],
  paths: {
    '/health': {
      get: {
        tags: ['Health'],
        summary: 'Liveness check',
        responses: { '200': { description: 'API is up' } },
      },
    },
    '/auth/register': {
      post: {
        tags: ['Auth'],
        summary: 'Create an account and start a session',
        requestBody: body(registerSchema),
        responses: {
          '201': sessionResponse('Account created'),
          '400': errorResponse('VALIDATION_ERROR (field messages in error.fields)'),
          '409': errorResponse('EMAIL_TAKEN'),
          '429': errorResponse('RATE_LIMITED'),
        },
      },
    },
    '/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Sign in with email and password',
        requestBody: body(loginSchema),
        responses: {
          '200': sessionResponse('Signed in'),
          '400': errorResponse('VALIDATION_ERROR'),
          '401': errorResponse(
            'INVALID_CREDENTIALS (same answer for unknown email and wrong password)',
          ),
          '429': errorResponse('RATE_LIMITED'),
        },
      },
    },
    '/auth/refresh': {
      post: {
        tags: ['Auth'],
        summary: 'Rotate the refresh token and get a new access token',
        description:
          'Reads the `devflow_rt` cookie. The presented token is retired and a new one issued. ' +
          'Presenting an already-retired token revokes the whole token family (reuse detection).',
        parameters: [clientHeader],
        responses: {
          '200': sessionResponse('Session refreshed'),
          '401': errorResponse('INVALID_REFRESH_TOKEN'),
          '403': errorResponse('CSRF_CHECK_FAILED'),
          '429': errorResponse('RATE_LIMITED'),
        },
      },
    },
    '/auth/logout': {
      post: {
        tags: ['Auth'],
        summary: 'Revoke the session and clear the refresh cookie',
        description: 'Idempotent: succeeds even if the session is already gone.',
        parameters: [clientHeader],
        responses: {
          '200': { description: 'Signed out' },
          '403': errorResponse('CSRF_CHECK_FAILED'),
        },
      },
    },
    '/auth/me': {
      get: {
        tags: ['Auth'],
        summary: 'Current user',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'The signed-in user',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/MeResponse' } },
            },
          },
          '401': errorResponse('UNAUTHENTICATED | INVALID_TOKEN | TOKEN_EXPIRED'),
        },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
    schemas: {
      User: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          email: { type: 'string', format: 'email' },
          name: { type: 'string' },
        },
      },
      SessionResponse: {
        type: 'object',
        properties: {
          success: { type: 'boolean', enum: [true] },
          message: { type: 'string' },
          data: {
            type: 'object',
            properties: {
              user: { $ref: '#/components/schemas/User' },
              accessToken: { type: 'string', description: 'JWT, 15 minutes. Keep in memory only.' },
            },
          },
        },
      },
      MeResponse: {
        type: 'object',
        properties: {
          success: { type: 'boolean', enum: [true] },
          message: { type: 'string' },
          data: { type: 'object', properties: { user: { $ref: '#/components/schemas/User' } } },
        },
      },
      ErrorResponse: {
        type: 'object',
        properties: {
          success: { type: 'boolean', enum: [false] },
          message: { type: 'string' },
          error: {
            type: 'object',
            properties: {
              code: { type: 'string' },
              fields: { type: 'object', additionalProperties: { type: 'string' } },
            },
          },
        },
      },
    },
  },
} as const;
