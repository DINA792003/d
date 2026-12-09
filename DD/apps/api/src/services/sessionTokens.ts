import type { CookieOptions, Request, Response } from 'express';

const REFRESH_COOKIE_PREFIX = 'crm_refresh_';
export const BROWSER_SESSION_COOKIE = 'crm_browser_session';
export const PARENT_SESSION_COOKIE = 'crm_parent_session';

const refreshCookieOptions: CookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax',
  path: '/api',
};

const browserSessionCookieOptions: CookieOptions = {
  ...refreshCookieOptions,
  maxAge: 30 * 24 * 60 * 60 * 1000,
};

function isSessionSecret(sessionSecret: string) {
  return /^[A-Za-z0-9_-]{20,128}$/.test(sessionSecret);
}

export function isSameOriginRequest(req: Request) {
  const origin = req.get('origin');
  const host = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  const protocol = (req.get('x-forwarded-proto') || req.protocol || '').split(',')[0].trim();
  if (!origin || !host || !protocol) return false;
  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host.toLowerCase() === host.toLowerCase() &&
      parsedOrigin.protocol === `${protocol.replace(/:$/, '')}:`;
  } catch {
    return false;
  }
}

export function refreshCookieName(sessionSecret: string) {
  if (!isSessionSecret(sessionSecret)) {
    throw new Error('Invalid session identifier.');
  }
  return `${REFRESH_COOKIE_PREFIX}${sessionSecret}`;
}

export function getBrowserSessionSecret(cookies: Record<string, unknown> | undefined) {
  const value = cookies?.[BROWSER_SESSION_COOKIE];
  return typeof value === 'string' && isSessionSecret(value) ? value : undefined;
}

export function getParentSessionSecret(cookies: Record<string, unknown> | undefined) {
  const value = cookies?.[PARENT_SESSION_COOKIE];
  return typeof value === 'string' && isSessionSecret(value) ? value : undefined;
}

export function setBrowserSessionCookie(res: Response, sessionSecret: string, expiresAt?: Date) {
  if (!isSessionSecret(sessionSecret)) throw new Error('Invalid session identifier.');
  res.cookie(BROWSER_SESSION_COOKIE, sessionSecret, {
    ...browserSessionCookieOptions,
    ...(expiresAt ? { expires: expiresAt, maxAge: Math.max(0, expiresAt.getTime() - Date.now()) } : {}),
  });
}

export function clearBrowserSessionCookie(res: Response) {
  res.clearCookie(BROWSER_SESSION_COOKIE, refreshCookieOptions);
}

export function setParentSessionCookie(res: Response, sessionSecret: string, expiresAt?: Date) {
  if (!isSessionSecret(sessionSecret)) throw new Error('Invalid session identifier.');
  res.cookie(PARENT_SESSION_COOKIE, sessionSecret, {
    ...browserSessionCookieOptions,
    ...(expiresAt ? { expires: expiresAt, maxAge: Math.max(0, expiresAt.getTime() - Date.now()) } : {}),
  });
}

export function clearParentSessionCookie(res: Response) {
  res.clearCookie(PARENT_SESSION_COOKIE, refreshCookieOptions);
}

export function setRefreshTokenCookie(
  res: Response,
  sessionSecret: string,
  token: string,
  expiresAt: Date,
) {
  res.cookie(refreshCookieName(sessionSecret), token, {
    ...refreshCookieOptions,
    expires: expiresAt,
    maxAge: Math.max(0, expiresAt.getTime() - Date.now()),
  });
}

export function clearRefreshTokenCookie(res: Response, sessionSecret: string) {
  res.clearCookie(refreshCookieName(sessionSecret), refreshCookieOptions);
}

export function clearAllRefreshTokenCookies(res: Response, cookies: Record<string, unknown> | undefined) {
  for (const name of Object.keys(cookies || {})) {
    if (name.startsWith(REFRESH_COOKIE_PREFIX)) {
      res.clearCookie(name, refreshCookieOptions);
    }
  }
}
