import { NextRequest, NextResponse } from 'next/server';
import { getUpstreamFailureStatus } from '@/lib/upstream-error';

export const dynamic = 'force-dynamic';

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:3001';

export async function POST(request: NextRequest) {
  try {
    const cookieHeader = request.headers.get('cookie') || '';
    const headers: Record<string, string> = { 'Content-Type': 'application/json', cookie: cookieHeader };
    const authorizationHeader = request.headers.get('authorization');
    const sessionAuthHeader = request.headers.get('x-session-auth');
    const origin = request.headers.get('origin');
    const forwardedHost = request.headers.get('x-forwarded-host') || request.headers.get('host');
    const forwardedProto = request.headers.get('x-forwarded-proto') || new URL(request.url).protocol.replace(':', '');
    if (authorizationHeader) headers.authorization = authorizationHeader;
    if (sessionAuthHeader) headers['x-session-auth'] = sessionAuthHeader;
    if (origin) headers.origin = origin;
    if (forwardedHost) headers['x-forwarded-host'] = forwardedHost;
    if (forwardedProto) headers['x-forwarded-proto'] = forwardedProto;

    const response = await fetch(`${BACKEND_URL}/api/auth/logout`, {
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(30_000),
    });

    const data = await response.json();

    if (!response.ok) {
      return NextResponse.json(
        { success: false, error: data.error || 'Logout failed' },
        { status: response.status }
      );
    }

    const res = NextResponse.json(data);

    const upstreamHeaders = response.headers as Headers & { getSetCookie?: () => string[] };
    const setCookies = upstreamHeaders.getSetCookie?.() || [response.headers.get('set-cookie')].filter((value): value is string => Boolean(value));
    for (const cookie of setCookies) res.headers.append('set-cookie', cookie);

    return res;
  } catch (error) {
    console.error('Logout proxy error:', error);
    const status = getUpstreamFailureStatus(error);
    return NextResponse.json(
      {
        success: false,
        error: status === 504
          ? 'Authentication service timed out'
          : 'Unable to connect to authentication service',
      },
      { status }
    );
  }
}
