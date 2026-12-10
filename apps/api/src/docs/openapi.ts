import {
  acceptInvitationSchema,
  createInvitationSchema,
  createWorkspaceSchema,
  loginSchema,
  registerSchema,
  updateMemberRoleSchema,
  updateWorkspaceSchema,
} from '@devflow/shared';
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

const bearer = [{ bearerAuth: [] }];

const workspaceIdParam = {
  name: 'workspaceId',
  in: 'path',
  required: true,
  schema: { type: 'string', format: 'uuid' },
};
const idParam = (name: string) => ({
  name,
  in: 'path',
  required: true,
  schema: { type: 'string', format: 'uuid' },
});

const okResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/SuccessResponse' } } },
});

const NOT_MEMBER = errorResponse(
  'NOT_FOUND: no such workspace, or you are not a member (same answer)',
);
const FORBIDDEN = errorResponse('FORBIDDEN: your role is too low for this action');
const UNAUTH = errorResponse('UNAUTHENTICATED | INVALID_TOKEN | TOKEN_EXPIRED');

const workspacePaths = {
  '/workspaces': {
    post: {
      tags: ['Workspaces'],
      summary: 'Create a workspace (you become its ADMIN)',
      security: bearer,
      requestBody: body(createWorkspaceSchema),
      responses: {
        '201': okResponse('Workspace created'),
        '400': errorResponse('VALIDATION_ERROR'),
        '401': UNAUTH,
      },
    },
    get: {
      tags: ['Workspaces'],
      summary: 'List the workspaces you belong to, with your role in each',
      security: bearer,
      responses: { '200': okResponse('Your workspaces'), '401': UNAUTH },
    },
  },
  '/workspaces/{workspaceId}': {
    get: {
      tags: ['Workspaces'],
      summary: 'Get a workspace (any member)',
      security: bearer,
      parameters: [workspaceIdParam],
      responses: { '200': okResponse('Workspace'), '401': UNAUTH, '404': NOT_MEMBER },
    },
    patch: {
      tags: ['Workspaces'],
      summary: 'Rename a workspace (ADMIN)',
      security: bearer,
      parameters: [workspaceIdParam],
      requestBody: body(updateWorkspaceSchema),
      responses: {
        '200': okResponse('Renamed'),
        '400': errorResponse('VALIDATION_ERROR'),
        '403': FORBIDDEN,
        '404': NOT_MEMBER,
      },
    },
  },
  '/workspaces/{workspaceId}/members': {
    get: {
      tags: ['Members'],
      summary: 'List members (any member)',
      security: bearer,
      parameters: [workspaceIdParam],
      responses: { '200': okResponse('Members'), '404': NOT_MEMBER },
    },
  },
  '/workspaces/{workspaceId}/members/{userId}': {
    patch: {
      tags: ['Members'],
      summary: 'Change a member role (ADMIN)',
      description: 'Fails with 409 LAST_ADMIN if it would leave the workspace without an admin.',
      security: bearer,
      parameters: [workspaceIdParam, idParam('userId')],
      requestBody: body(updateMemberRoleSchema),
      responses: {
        '200': okResponse('Role updated'),
        '403': FORBIDDEN,
        '404': NOT_MEMBER,
        '409': errorResponse('LAST_ADMIN'),
      },
    },
    delete: {
      tags: ['Members'],
      summary: 'Remove a member (ADMIN), or leave the workspace yourself (any member)',
      security: bearer,
      parameters: [workspaceIdParam, idParam('userId')],
      responses: {
        '200': okResponse('Member removed'),
        '403': FORBIDDEN,
        '404': NOT_MEMBER,
        '409': errorResponse('LAST_ADMIN'),
      },
    },
  },
  '/workspaces/{workspaceId}/invitations': {
    post: {
      tags: ['Invitations'],
      summary: 'Create an invitation link (MANAGER; cannot grant a role above your own)',
      description:
        'The raw token is returned once and only its hash is stored. Valid for 7 days, single use. ' +
        'If `email` is given, only the account with that email can accept it.',
      security: bearer,
      parameters: [workspaceIdParam],
      requestBody: body(createInvitationSchema),
      responses: {
        '201': okResponse('Invitation created (includes the one-time token)'),
        '403': FORBIDDEN,
        '404': NOT_MEMBER,
      },
    },
    get: {
      tags: ['Invitations'],
      summary: 'List pending invitations (MANAGER)',
      security: bearer,
      parameters: [workspaceIdParam],
      responses: { '200': okResponse('Pending invitations'), '403': FORBIDDEN, '404': NOT_MEMBER },
    },
  },
  '/workspaces/{workspaceId}/invitations/{invitationId}': {
    delete: {
      tags: ['Invitations'],
      summary: 'Revoke a pending invitation (MANAGER)',
      security: bearer,
      parameters: [workspaceIdParam, idParam('invitationId')],
      responses: { '200': okResponse('Revoked'), '403': FORBIDDEN, '404': NOT_MEMBER },
    },
  },
  '/invitations/accept': {
    post: {
      tags: ['Invitations'],
      summary: 'Accept an invitation and join the workspace',
      security: bearer,
      requestBody: body(acceptInvitationSchema),
      responses: {
        '200': okResponse('Joined'),
        '400': errorResponse('INVALID_INVITATION (unknown, expired, used, revoked or not for you)'),
        '409': errorResponse('ALREADY_MEMBER'),
        '429': errorResponse('RATE_LIMITED'),
      },
    },
  },
  '/workspaces/{workspaceId}/activity': {
    get: {
      tags: ['Workspaces'],
      summary: 'Recent audit log entries, newest first (MANAGER)',
      security: bearer,
      parameters: [workspaceIdParam],
      responses: { '200': okResponse('Activity'), '403': FORBIDDEN, '404': NOT_MEMBER },
    },
  },
};

export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'DevFlow API',
    version: '0.3.0',
    description:
      'Links planned work (tasks) to actual work (GitHub commits, PRs, CI runs). ' +
      'Every response uses `{ success, message, data }` or `{ success: false, message, error: { code } }`.',
  },
  servers: [{ url: '/api/v1' }],
  tags: [
    { name: 'Health', description: 'Liveness' },
    { name: 'Auth', description: 'Accounts and sessions' },
    { name: 'Workspaces', description: 'Isolated tenants. Everything private lives inside one.' },
    { name: 'Members', description: 'Who belongs to a workspace and with which role' },
    { name: 'Invitations', description: 'Single-use, expiring invite links' },
  ],
  paths: {
    ...workspacePaths,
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
      SuccessResponse: {
        type: 'object',
        properties: {
          success: { type: 'boolean', enum: [true] },
          message: { type: 'string' },
          data: { description: 'Endpoint specific payload (see the DTOs in packages/shared)' },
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
