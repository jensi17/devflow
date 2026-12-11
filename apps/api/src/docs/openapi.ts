import {
  acceptInvitationSchema,
  addProjectMemberSchema,
  connectRepositorySchema,
  commentSchema,
  createInvitationSchema,
  createLabelSchema,
  createProjectSchema,
  createTaskSchema,
  createWorkspaceSchema,
  loginSchema,
  moveTaskSchema,
  registerSchema,
  TASK_STATUSES,
  updateMemberRoleSchema,
  updateProjectSchema,
  updateTaskSchema,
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

/** One documented operation. `minRole` is shown in the summary so the table stays honest. */
const op = (args: {
  tag: string;
  summary: string;
  minRole: string;
  params?: string[];
  schema?: z.ZodType;
  ok?: string;
  errors?: Record<string, string>;
}) => ({
  tags: [args.tag],
  summary: `${args.summary} (${args.minRole})`,
  security: bearer,
  parameters: [workspaceIdParam, ...(args.params ?? []).map(idParam)],
  ...(args.schema ? { requestBody: body(args.schema) } : {}),
  responses: {
    [args.ok ?? '200']: okResponse('Success'),
    ...Object.fromEntries(
      Object.entries(args.errors ?? {}).map(([code, text]) => [code, errorResponse(text)]),
    ),
    '401': UNAUTH,
    '404': NOT_MEMBER,
  },
});

const MEMBER_ONLY = 'DEVELOPER: any project member';
const PROJECT_404 = 'NOT_FOUND: no such project, or you may not see it (same answer)';

const projectPaths = {
  '/workspaces/{workspaceId}/projects': {
    post: op({
      tag: 'Projects',
      summary: 'Create a project',
      minRole: 'MANAGER',
      schema: createProjectSchema,
      ok: '201',
      errors: {
        '403': 'FORBIDDEN',
        '409': 'KEY_TAKEN (keys are unique per workspace, never reused)',
      },
    }),
    get: op({
      tag: 'Projects',
      summary: 'List projects you can see (developers: only projects they belong to)',
      minRole: 'DEVELOPER',
    }),
  },
  '/workspaces/{workspaceId}/projects/{projectId}': {
    get: op({
      tag: 'Projects',
      summary: 'Get a project',
      minRole: MEMBER_ONLY,
      params: ['projectId'],
      errors: { '404': PROJECT_404 },
    }),
    patch: op({
      tag: 'Projects',
      summary: 'Update name, description or the merged-PR rule (key cannot change)',
      minRole: 'MANAGER',
      params: ['projectId'],
      schema: updateProjectSchema,
      errors: { '403': 'FORBIDDEN' },
    }),
    delete: op({
      tag: 'Projects',
      summary: 'Soft-delete a project',
      minRole: 'MANAGER',
      params: ['projectId'],
      errors: { '403': 'FORBIDDEN' },
    }),
  },
  '/workspaces/{workspaceId}/projects/{projectId}/members': {
    get: op({
      tag: 'Projects',
      summary: 'List project members',
      minRole: MEMBER_ONLY,
      params: ['projectId'],
    }),
    post: op({
      tag: 'Projects',
      summary: 'Add a workspace member to the project',
      minRole: 'MANAGER',
      params: ['projectId'],
      schema: addProjectMemberSchema,
      ok: '201',
      errors: { '403': 'FORBIDDEN', '409': 'ALREADY_MEMBER' },
    }),
  },
  '/workspaces/{workspaceId}/projects/{projectId}/members/{userId}': {
    delete: op({
      tag: 'Projects',
      summary: 'Remove a member (their tasks in the project become unassigned)',
      minRole: 'MANAGER',
      params: ['projectId', 'userId'],
      errors: { '403': 'FORBIDDEN' },
    }),
  },
  '/workspaces/{workspaceId}/projects/{projectId}/labels': {
    get: op({
      tag: 'Projects',
      summary: 'List labels',
      minRole: MEMBER_ONLY,
      params: ['projectId'],
    }),
    post: op({
      tag: 'Projects',
      summary: 'Create a label',
      minRole: 'MANAGER',
      params: ['projectId'],
      schema: createLabelSchema,
      ok: '201',
      errors: { '403': 'FORBIDDEN', '409': 'LABEL_EXISTS' },
    }),
  },
  '/workspaces/{workspaceId}/projects/{projectId}/labels/{labelId}': {
    delete: op({
      tag: 'Projects',
      summary: 'Delete a label',
      minRole: 'MANAGER',
      params: ['projectId', 'labelId'],
      errors: { '403': 'FORBIDDEN' },
    }),
  },
  '/workspaces/{workspaceId}/projects/{projectId}/tasks': {
    get: {
      ...op({
        tag: 'Tasks',
        summary: 'List tasks, ordered by column then position (max 500)',
        minRole: MEMBER_ONLY,
        params: ['projectId'],
        errors: { '400': 'VALIDATION_ERROR (bad filter)' },
      }),
      parameters: [
        workspaceIdParam,
        idParam('projectId'),
        { name: 'status', in: 'query', schema: { type: 'string', enum: [...TASK_STATUSES] } },
        { name: 'assigneeId', in: 'query', schema: { type: 'string', format: 'uuid' } },
        {
          name: 'q',
          in: 'query',
          description: 'Case-insensitive title search',
          schema: { type: 'string' },
        },
      ],
    },
    post: op({
      tag: 'Tasks',
      summary: 'Create a task; it gets the next number (e.g. DEV-12)',
      minRole: MEMBER_ONLY,
      params: ['projectId'],
      schema: createTaskSchema,
      ok: '201',
      errors: {
        '400': 'VALIDATION_ERROR | ASSIGNEE_NOT_IN_PROJECT | INVALID_LABEL',
        '403': 'FORBIDDEN (developers may only assign to themselves)',
      },
    }),
  },
  '/workspaces/{workspaceId}/projects/{projectId}/tasks/{taskId}': {
    get: op({
      tag: 'Tasks',
      summary: 'Get a task',
      minRole: MEMBER_ONLY,
      params: ['projectId', 'taskId'],
    }),
    patch: op({
      tag: 'Tasks',
      summary:
        'Update fields. Developers: only tasks they created, are assigned, or unassigned ones',
      minRole: MEMBER_ONLY,
      params: ['projectId', 'taskId'],
      schema: updateTaskSchema,
      errors: {
        '400': 'VALIDATION_ERROR | ASSIGNEE_NOT_IN_PROJECT | INVALID_LABEL',
        '403': 'FORBIDDEN',
      },
    }),
    delete: op({
      tag: 'Tasks',
      summary: 'Soft-delete a task (managers, or the creator)',
      minRole: MEMBER_ONLY,
      params: ['projectId', 'taskId'],
      errors: { '403': 'FORBIDDEN' },
    }),
  },
  '/workspaces/{workspaceId}/projects/{projectId}/tasks/{taskId}/move': {
    post: op({
      tag: 'Tasks',
      summary: 'Move a card to a column and position (drag and drop)',
      minRole: MEMBER_ONLY,
      params: ['projectId', 'taskId'],
      schema: moveTaskSchema,
      errors: { '400': 'INVALID_POSITION', '403': 'FORBIDDEN' },
    }),
  },
  '/workspaces/{workspaceId}/projects/{projectId}/tasks/{taskId}/comments': {
    get: op({
      tag: 'Tasks',
      summary: 'List comments',
      minRole: MEMBER_ONLY,
      params: ['projectId', 'taskId'],
    }),
    post: op({
      tag: 'Tasks',
      summary: 'Add a comment',
      minRole: MEMBER_ONLY,
      params: ['projectId', 'taskId'],
      schema: commentSchema,
      ok: '201',
    }),
  },
  '/workspaces/{workspaceId}/projects/{projectId}/tasks/{taskId}/comments/{commentId}': {
    patch: op({
      tag: 'Tasks',
      summary: 'Edit a comment (author only)',
      minRole: MEMBER_ONLY,
      params: ['projectId', 'taskId', 'commentId'],
      schema: commentSchema,
      errors: { '403': 'FORBIDDEN' },
    }),
    delete: op({
      tag: 'Tasks',
      summary: 'Delete a comment (author, or a manager/admin)',
      minRole: MEMBER_ONLY,
      params: ['projectId', 'taskId', 'commentId'],
      errors: { '403': 'FORBIDDEN' },
    }),
  },
  '/workspaces/{workspaceId}/projects/{projectId}/tasks/{taskId}/activity': {
    get: op({
      tag: 'Tasks',
      summary: 'Task history, newest first',
      minRole: MEMBER_ONLY,
      params: ['projectId', 'taskId'],
    }),
  },
};

const userOp = (summary: string, extra: Record<string, unknown> = {}) => ({
  tags: ['GitHub'],
  summary,
  security: bearer,
  responses: { '200': okResponse('Success'), '401': UNAUTH, ...extra },
});

const NOT_CONFIGURED = errorResponse('GITHUB_NOT_CONFIGURED: the server has no OAuth credentials');
const RECONNECT = errorResponse(
  'GITHUB_NOT_CONNECTED or GITHUB_TOKEN_INVALID: connect GitHub again',
);

const githubPaths = {
  '/github/status': { get: userOp('Is GitHub configured, and is your account connected?') },
  '/github/connect': {
    post: userOp(
      'Start the OAuth flow: returns the GitHub URL to open. Also sets a short-lived state cookie.',
      { '503': NOT_CONFIGURED },
    ),
  },
  '/github/callback': {
    get: {
      tags: ['GitHub'],
      summary:
        'OAuth redirect target (browser only). Always redirects to the frontend with ?github=connected|denied|invalid|taken|error. Checks the signed state against the cookie.',
      parameters: [
        { name: 'code', in: 'query', schema: { type: 'string' } },
        { name: 'state', in: 'query', schema: { type: 'string' } },
      ],
      responses: { '302': { description: 'Redirect to the frontend dashboard' } },
    },
  },
  '/github/connection': {
    delete: userOp('Disconnect your GitHub account (deletes the stored token)'),
  },
  '/github/repos': {
    get: userOp('List repositories your GitHub account can access', {
      '409': RECONNECT,
      '503': NOT_CONFIGURED,
    }),
  },
  '/workspaces/{workspaceId}/projects/{projectId}/github': {
    get: op({
      tag: 'GitHub',
      summary: 'The repository linked to the project, or null',
      minRole: MEMBER_ONLY,
      params: ['projectId'],
      errors: { '404': PROJECT_404 },
    }),
    put: op({
      tag: 'GitHub',
      summary:
        'Link a repository (verified with GitHub using YOUR token) and run a first sync. One repository per project, one project per repository',
      minRole: 'MANAGER',
      params: ['projectId'],
      schema: connectRepositorySchema,
      ok: '201',
      errors: {
        '403': 'FORBIDDEN',
        '409':
          'REPOSITORY_ALREADY_CONNECTED | REPOSITORY_IN_USE | GITHUB_NOT_CONNECTED | GITHUB_TOKEN_INVALID',
        '429': 'GITHUB_RATE_LIMITED',
        '503': 'GITHUB_NOT_CONFIGURED',
      },
    }),
    delete: op({
      tag: 'GitHub',
      summary: 'Unlink the repository (its stored commits, PRs and task links are removed)',
      minRole: 'MANAGER',
      params: ['projectId'],
      errors: { '403': 'FORBIDDEN' },
    }),
  },
  '/workspaces/{workspaceId}/projects/{projectId}/github/sync': {
    post: op({
      tag: 'GitHub',
      summary: 'Fetch recent commits and PRs and link those that mention task keys (idempotent)',
      minRole: 'MANAGER',
      params: ['projectId'],
      errors: { '403': 'FORBIDDEN', '409': 'GITHUB_NOT_CONNECTED | GITHUB_TOKEN_INVALID' },
    }),
  },
  '/workspaces/{workspaceId}/projects/{projectId}/tasks/{taskId}/github': {
    get: op({
      tag: 'GitHub',
      summary: 'Commits and pull requests linked to a task',
      minRole: MEMBER_ONLY,
      params: ['projectId', 'taskId'],
    }),
  },
};

export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'DevFlow API',
    version: '0.5.0',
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
    { name: 'Projects', description: 'Projects, their members and labels' },
    { name: 'Tasks', description: 'Tasks (DEV-123), board ordering, comments and history' },
    { name: 'GitHub', description: 'Connect GitHub, link a repository to a project, task links' },
  ],
  paths: {
    ...workspacePaths,
    ...projectPaths,
    ...githubPaths,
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
