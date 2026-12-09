import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET, POST } from './route';

describe('API proxy', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('forwards Retry-After on rate-limited responses', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response('Too many requests', { status: 429, headers: { 'Retry-After': '60' } }),
    ));
    const request = new NextRequest('http://localhost/api/proxy/api/data-administration/import/lead-jobs/job-1');
    const response = await GET(request, { params: { path: ['api', 'data-administration', 'import', 'lead-jobs', 'job-1'] } });

    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('60');
  });

  it('forwards session and GRE authentication headers to the backend', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ success: true }), {
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const request = new NextRequest('http://localhost/api/proxy/api/gre/public/form/submit', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-gre-session': 'gre-session-token',
        'x-session-auth': 'required',
        authorization: 'Bearer crm-session-token',
      },
      body: JSON.stringify({ draft: {} }),
    });

    await POST(request, {
      params: { path: ['api', 'gre', 'public', 'form', 'submit'] },
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:3001/api/gre/public/form/submit',
      expect.objectContaining({
        headers: expect.objectContaining({
          'x-gre-session': 'gre-session-token',
          'x-session-auth': 'required',
          authorization: 'Bearer crm-session-token',
        }),
      }),
    );
  });

  it('returns 504 when the backend proxy request times out', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new DOMException('Timed out', 'TimeoutError')));
    const request = new NextRequest('http://localhost/api/proxy/api/auth/me', {
      method: 'POST',
    });

    const response = await POST(request, { params: { path: ['api', 'auth', 'me'] } });

    expect(response.status).toBe(504);
    const body = await response.json();
    expect(body).toMatchObject({
      success: false,
      statusCode: 504,
      code: 'BACKEND_TIMEOUT',
      error: 'Backend service timed out',
      requestId: expect.any(String),
    });
    expect(response.headers.get('x-request-id')).toBe(body.requestId);
  });

  it('returns 502 when the backend connection fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    const request = new NextRequest('http://localhost/api/proxy/api/auth/me', {
      method: 'POST',
    });

    const response = await POST(request, { params: { path: ['api', 'auth', 'me'] } });

    expect(response.status).toBe(502);
    const body = await response.json();
    expect(body).toMatchObject({
      success: false,
      statusCode: 502,
      code: 'BACKEND_UNAVAILABLE',
      error: 'Unable to connect to backend service',
      requestId: expect.any(String),
    });
    expect(response.headers.get('x-request-id')).toBe(body.requestId);
  });
});