import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from './index';

const servers: Array<ReturnType<ReturnType<typeof createApp>['listen']>> = [];

afterEach(async () => {
  await Promise.all(
    servers.map((server) => new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    })),
  );
  servers.length = 0;
});

describe('api app', () => {
  it('keeps Lead job status polling in a separate rate limit without exempting other requests', async () => {
    const server = createApp().listen(0);
    servers.push(server);
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
    const base = `http://127.0.0.1:${address.port}`;

    const status = await fetch(`${base}/api/data-administration/import/lead-jobs/job-1`);
    const health = await fetch(`${base}/api/health`);
    const submission = await fetch(`${base}/api/data-administration/import`, { method: 'POST' });
    const post = await fetch(`${base}/api/data-administration/import/lead-jobs/job-1`, { method: 'POST' });
    const statusAgain = await fetch(`${base}/api/data-administration/import/lead-jobs/job-2`);

    expect(status.headers.get('ratelimit-limit')).toBe('3000');
    expect(statusAgain.headers.get('ratelimit-remaining')).toBe('2998');
    expect(health.headers.get('ratelimit-limit')).toBe('1000');
    expect(health.headers.get('ratelimit-remaining')).toBe('999');
    expect(submission.headers.get('ratelimit-limit')).toBe('120');
    expect(submission.headers.get('ratelimit-remaining')).toBe('119');
    expect(submission.status).toBe(401);
    expect(post.headers.get('ratelimit-remaining')).toBe('998');
  });

  it('serves the API health route', async () => {
    const app = createApp();
    const server = app.listen(0);
    servers.push(server);

    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected a TCP server address');
    }

    const response = await fetch(`http://127.0.0.1:${address.port}/api/health`);
    const body = await response.json() as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      status: 'ok',
      timestamp: expect.any(String),
    });
  });

  it.each(['/api/contacts', '/api/accounts', '/api/customers', '/api/workflows'])(
    'does not register the retired route %s',
    async (route) => {
      const app = createApp();
      const server = app.listen(0);
      servers.push(server);

      const address = server.address();
      if (!address || typeof address === 'string') {
        throw new Error('Expected a TCP server address');
      }

      const response = await fetch(`http://127.0.0.1:${address.port}${route}`);

      expect(response.status).toBe(404);
    },
  );

  it('returns JSON 404 responses for unknown API routes', async () => {
    const app = createApp();
    const server = app.listen(0);
    servers.push(server);

    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected a TCP server address');
    }

    const response = await fetch(`http://127.0.0.1:${address.port}/api/not-a-route`, {
      method: 'POST',
    });

    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toContain('application/json');
    const body = await response.json() as Record<string, unknown>;
    expect(body).toMatchObject({
      success: false,
      error: 'API endpoint not found',
      statusCode: 404,
      code: 'API_ENDPOINT_NOT_FOUND',
      path: '/api/not-a-route',
      requestId: expect.any(String),
    });
    expect(response.headers.get('x-request-id')).toBe(body.requestId);
  });

  it('returns 400 for malformed JSON instead of converting parser errors to 500', async () => {
    const app = createApp();
    const server = app.listen(0);
    servers.push(server);

    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected a TCP server address');
    }

    const response = await fetch(`http://127.0.0.1:${address.port}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"email":',
    });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body).toMatchObject({
      success: false,
      statusCode: 400,
      code: 'MALFORMED_JSON',
      message: 'Malformed JSON request body',
      path: '/api/auth/login',
      requestId: expect.any(String),
    });
  });
});
