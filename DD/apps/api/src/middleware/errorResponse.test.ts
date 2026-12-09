import express from 'express';
import type { Server } from 'http';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { apiErrorHandler, requestIdMiddleware, sendApiError } from './errorResponse';
import { authenticate } from './auth';
import { requireSuperAdmin } from './superAdmin';
import type { AuthRequest } from './auth';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'error-response-test-secret';

const servers: Server[] = [];

function listen(app: express.Express) {
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
  return `http://127.0.0.1:${address.port}`;
}

function assertErrorBody(body: Record<string, unknown>, status: number) {
  expect(body).toMatchObject({
    success: false,
    statusCode: status,
    code: expect.any(String),
    message: expect.any(String),
    details: expect.any(Array),
    timestamp: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    path: expect.any(String),
    requestId: expect.any(String),
  });
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  })));
});

describe('API error responses', () => {
  it('maps malformed JSON to a safe 400 response with a request ID', async () => {
    const app = express();
    app.use(requestIdMiddleware);
    app.use(express.json());
    app.post('/api/items', (_req, res) => res.json({ success: true }));
    app.use(apiErrorHandler);
    const response = await fetch(`${listen(app)}/api/items`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"broken":',
    });
    const body = await response.json() as Record<string, unknown>;

    expect(response.status).toBe(400);
    assertErrorBody(body, response.status);
    expect(body).toMatchObject({
      code: 'MALFORMED_JSON',
      message: 'Malformed JSON request body',
      path: '/api/items',
    });
    expect(response.headers.get('x-request-id')).toBe(body.requestId);
  });

  it('preserves known database conflict status without leaking database details', async () => {
    const app = express();
    app.use(requestIdMiddleware);
    app.get('/api/conflict', (_req, _res, next) => {
      next(Object.assign(new Error('database connection and constraint details'), { code: 'P2002' }));
    });
    app.use(apiErrorHandler);
    const response = await fetch(`${listen(app)}/api/conflict`);
    const body = await response.json() as Record<string, unknown>;

    expect(response.status).toBe(409);
    assertErrorBody(body, response.status);
    expect(body.code).toBe('DUPLICATE_RESOURCE');
    expect(JSON.stringify(body)).not.toContain('database connection');
  });

  it.each([
    ['P2025', 404, 'NOT_FOUND'],
    ['P1001', 503, 'DATABASE_UNAVAILABLE'],
  ])('maps Prisma error %s to its HTTP status', async (code, status, errorCode) => {
    const app = express();
    app.use(requestIdMiddleware);
    app.get('/api/database-error', (_req, _res, next) => {
      next(Object.assign(new Error('private database details'), { code }));
    });
    app.use(apiErrorHandler);
    const response = await fetch(`${listen(app)}/api/database-error`);
    const body = await response.json() as Record<string, unknown>;

    expect(response.status).toBe(status);
    assertErrorBody(body, status);
    expect(body.code).toBe(errorCode);
    expect(JSON.stringify(body)).not.toContain('private database details');
  });

  it('maps uncaught schema validation errors to 422 without exposing submitted values', async () => {
    const app = express();
    app.use(requestIdMiddleware);
    app.use(express.json());
    app.post('/api/validated', (req, _res, next) => {
      try {
        z.object({ email: z.string().email() }).parse(req.body);
        next();
      } catch (error) {
        next(error);
      }
    }, (_req, res) => res.json({ success: true }));
    app.use(apiErrorHandler);
    const response = await fetch(`${listen(app)}/api/validated`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'private-input-value' }),
    });
    const body = await response.json() as Record<string, unknown>;

    expect(response.status).toBe(422);
    assertErrorBody(body, response.status);
    expect(body).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed',
      details: [{ path: 'email', code: 'invalid_string' }],
    });
    expect(JSON.stringify(body)).not.toContain('private-input-value');
  });

  it('returns a generic 500 response without exposing unexpected exception details', async () => {
    const app = express();
    app.use(requestIdMiddleware);
    app.get('/api/failure', (_req, _res, next) => {
      next(new Error('secret database URL and credentials'));
    });
    app.use(apiErrorHandler);
    const response = await fetch(`${listen(app)}/api/failure`);
    const body = await response.json() as Record<string, unknown>;

    expect(response.status).toBe(500);
    assertErrorBody(body, response.status);
    expect(body).toMatchObject({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Internal server error',
    });
    expect(JSON.stringify(body)).not.toContain('secret database URL');
  });

  it('uses the same structured 401 response for missing authentication', async () => {
    const app = express();
    app.use(requestIdMiddleware);
    app.get('/api/protected', authenticate, (_req, res) => res.json({ success: true }));
    app.use(apiErrorHandler);
    const response = await fetch(`${listen(app)}/api/protected`);
    const body = await response.json() as Record<string, unknown>;

    expect(response.status).toBe(401);
    assertErrorBody(body, response.status);
    expect(body.code).toBe('AUTHENTICATION_REQUIRED');
  });

  it('uses a structured 401 response for invalid authentication', async () => {
    const app = express();
    app.use(requestIdMiddleware);
    app.get('/api/protected', authenticate, (_req, res) => res.json({ success: true }));
    app.use(apiErrorHandler);
    const response = await fetch(`${listen(app)}/api/protected`, {
      headers: { authorization: 'Bearer invalid-token' },
    });
    const body = await response.json() as Record<string, unknown>;

    expect(response.status).toBe(401);
    assertErrorBody(body, response.status);
    expect(body.code).toBe('INVALID_TOKEN');
  });

  it('uses the same structured 403 response for insufficient admin permission', async () => {
    const app = express();
    app.use(requestIdMiddleware);
    app.use((req, _res, next) => {
      (req as AuthRequest).user = {
        id: 'user-1',
        email: 'user@example.test',
        tenantId: 'tenant-1',
        isSuperAdmin: false,
      };
      next();
    });
    app.get('/api/admin', requireSuperAdmin, (_req, res) => res.json({ success: true }));
    app.use(apiErrorHandler);
    const response = await fetch(`${listen(app)}/api/admin`);
    const body = await response.json() as Record<string, unknown>;

    expect(response.status).toBe(403);
    assertErrorBody(body, response.status);
    expect(body.code).toBe('INSUFFICIENT_PERMISSIONS');
  });

  it('supports the existing API-key error shape while including status metadata', async () => {
    const app = express();
    app.use(requestIdMiddleware);
    app.get('/api/external', (req, res) => sendApiError(req, res, {
      status: 401,
      code: 'API_KEY_MISSING',
      message: 'An API key is required.',
      format: 'ok',
    }));
    const response = await fetch(`${listen(app)}/api/external`);
    const body = await response.json() as Record<string, unknown>;

    expect(response.status).toBe(401);
    expect(body).toMatchObject({
      ok: false,
      statusCode: 401,
      code: 'API_KEY_MISSING',
      message: 'An API key is required.',
    });
    expect(body.success).toBeUndefined();
  });
});
