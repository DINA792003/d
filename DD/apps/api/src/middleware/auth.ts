import { Request, Response, NextFunction } from 'express';
import jwt, { SignOptions } from 'jsonwebtoken';
import { prisma } from '@dct-crm/db';
import { EffectivePermission } from '../services/effectivePermissions';
import { requestIp } from '../services/apiKeys';
import { impersonationStore } from '../services/impersonationContext';
import {
  ImpersonationError,
  ImpersonationState,
  assertImpersonationRequestAllowed,
  installResponseRedaction,
  loadImpersonation,
} from '../services/impersonation';
import { sessionIsAccepted } from '../services/userPresence';
import { getBrowserSessionSecret } from '../services/sessionTokens';
import { auditLog } from './audit';
import { sendApiError } from './errorResponse';

export interface AuthRequest extends Request {
  user?: {
    id: string;
    email: string;
    tenantId: string;
    isSuperAdmin: boolean;
    impersonatedBy?: string;
    profileId?: string;
    profileName?: string;
    isAdmin?: boolean;
  };
  tenantId?: string;
  sessionLoginAt?: number;
  sessionSecret?: string;
  tokenExpiresAt?: number;
  impersonation?: ImpersonationState;
  apiKey?: {
    id: string;
    tenantId: string;
    scopes: string[];
  };
  effectivePermissions?: EffectivePermission[];
}

export const authenticate = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  if (req.apiKey && req.user && req.tenantId) return next();

  const authorizationHeader = req.headers.authorization;
  const browserSessionRequired = req.headers['x-session-auth'] === 'required';
  const token = authorizationHeader?.startsWith('Bearer ')
    ? authorizationHeader.slice('Bearer '.length)
    : browserSessionRequired
      ? undefined
      : req.cookies?.token;

  if (!token) {
    return sendApiError(req, res, {
      status: 401,
      code: 'AUTHENTICATION_REQUIRED',
      message: 'Authentication required',
    });
  }
  if (!process.env.JWT_SECRET) {
    return sendApiError(req, res, {
      status: 503,
      code: 'AUTH_SERVICE_UNAVAILABLE',
      message: 'Authentication service is not configured',
    });
  }

  let decoded: {
    id: string;
    email: string;
    tenantId: string;
    isSuperAdmin: boolean;
    impersonatedBy?: string;
    loginAt?: number;
    sid?: string;
    isImpersonation?: boolean;
    impersonationId?: string;
    exp?: number;
  };
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET) as typeof decoded;
  } catch (error) {
    const expired = error instanceof jwt.TokenExpiredError;
    return sendApiError(req, res, {
      status: 401,
      code: expired ? 'ACCESS_TOKEN_EXPIRED' : 'INVALID_TOKEN',
      message: expired ? 'Access token expired' : 'Invalid token',
    });
  }

  try {
    req.sessionLoginAt = typeof decoded.loginAt === 'number' ? decoded.loginAt : undefined;
    req.sessionSecret = typeof decoded.sid === 'string' ? decoded.sid : undefined;
    req.tokenExpiresAt = typeof decoded.exp === 'number' ? decoded.exp : undefined;
    if (browserSessionRequired) {
      const browserSessionSecret = getBrowserSessionSecret(req.cookies);
      if (!req.sessionSecret || browserSessionSecret !== req.sessionSecret) {
        return sendApiError(req, res, {
          status: 401,
          code: 'SESSION_MISMATCH',
          message: 'This browser session is no longer active',
        });
      }
    }
    if (req.sessionSecret && !(await sessionIsAccepted(req.sessionSecret))) {
      return sendApiError(req, res, {
        status: 401,
        code: 'SESSION_REVOKED',
        message: 'Session ended',
      });
    }
    if (decoded.isImpersonation) {
      const loaded = await loadImpersonation(decoded);
      if (loaded) req.impersonation = loaded;
    }

    const user = await prisma.user.findUnique({
      where: { id: decoded.id },
      select: {
        id: true, email: true, tenantId: true, isActive: true, isSuperAdmin: true,
        profileId: true,
        profile: { select: { id: true, name: true, isAdmin: true } },
        tenant: { select: { isActive: true, companyStartDate: true, companyExpiryDate: true } },
      },
    });

    if (!user || !user.isActive) {
      return sendApiError(req, res, {
        status: 401,
        code: 'INVALID_TOKEN',
        message: 'Invalid or expired token',
      });
    }

    let tenantId = user.tenantId;
    const requestedTenant = typeof req.query.tenantId === 'string' ? req.query.tenantId.trim() : '';
    if (req.impersonation) {
      if (user.tenantId !== req.impersonation.tenantId || user.id !== req.impersonation.actingAsUserId) {
        return sendApiError(req, res, {
          status: 401,
          code: 'SESSION_REVOKED',
          message: 'Impersonation session has ended.',
        });
      }
      if (requestedTenant && requestedTenant !== req.impersonation.tenantId) {
        return sendApiError(req, res, {
          status: 403,
          code: 'TENANT_MISMATCH',
          message: 'tenantId does not match this session',
        });
      }
      tenantId = req.impersonation.tenantId;
    } else if (requestedTenant) {
      if (!user.isSuperAdmin && requestedTenant !== user.tenantId) {
        return sendApiError(req, res, {
          status: 403,
          code: 'TENANT_MISMATCH',
          message: 'tenantId does not match this session',
        });
      }
      if (user.isSuperAdmin) {
        const selectedTenant = await prisma.tenant.findUnique({
          where: { id: requestedTenant },
          select: { id: true },
        });
        if (!selectedTenant) {
          return sendApiError(req, res, {
            status: 404,
            code: 'COMPANY_NOT_FOUND',
            message: 'Company not found',
          });
        }
        tenantId = selectedTenant.id;
        if (requestedTenant !== user.tenantId) {
          await auditLog(selectedTenant.id, user.id, 'SUPERADMIN_TENANT_ACCESS', 'Tenant', selectedTenant.id, undefined, {
            method: req.method,
            path: (req.originalUrl || req.url || '').split('?')[0],
          }, requestIp(req));
        }
      }
    }

    const allowInactive = Boolean(req.impersonation?.allowInactive);
    if (!user.tenant.isActive && !allowInactive) {
      return sendApiError(req, res, {
        status: 403,
        code: 'COMPANY_INACTIVE',
        message: 'Company is inactive. Contact Super Admin.',
      });
    }

    if (!user.isSuperAdmin && !allowInactive) {
      const now = new Date();
      if (user.tenant.companyStartDate && now < user.tenant.companyStartDate) {
        return sendApiError(req, res, {
          status: 403,
          code: 'COMPANY_NOT_STARTED',
          message: 'Company has not started yet. Access begins on ' + user.tenant.companyStartDate.toLocaleDateString() + '.',
        });
      }
      if (user.tenant.companyExpiryDate && now > user.tenant.companyExpiryDate) {
        return sendApiError(req, res, {
          status: 403,
          code: 'COMPANY_EXPIRED',
          message: 'Company subscription has expired. Contact Super Admin.',
        });
      }
    }

    req.user = {
      id: user.id,
      email: user.email,
      tenantId: req.impersonation ? req.impersonation.tenantId : user.tenantId,
      isSuperAdmin: req.impersonation ? false : user.isSuperAdmin,
      impersonatedBy: decoded.impersonatedBy,
      profileId: user.profileId || user.profile?.id || undefined,
      profileName: user.profile?.name || undefined,
      isAdmin: user.profile?.isAdmin || false,
    };
    req.tenantId = tenantId;
    assertImpersonationRequestAllowed(req);
    installResponseRedaction(req, res);
    const impersonatedById = req.impersonation?.superadminId || decoded.impersonatedBy;
    if (impersonatedById) {
      return impersonationStore.run({
        impersonatedById,
        ipAddress: requestIp(req) || undefined,
        userAgent: req.get('user-agent') || undefined,
      }, () => next());
    }
    next();
  } catch (error) {
    if (error instanceof ImpersonationError) {
      return sendApiError(req, res, {
        status: error.status,
        code: error.code || 'IMPERSONATION_ERROR',
        message: error.message,
      });
    }
    console.error('Authentication dependency failed:', error instanceof Error ? error.name : 'unknown error');
    return sendApiError(req, res, {
      status: 503,
      code: 'AUTH_SERVICE_UNAVAILABLE',
      message: 'Authentication service temporarily unavailable',
    });
  }
};

export const generateToken = (
  user: {
    id: string;
    email: string;
    tenantId: string;
    isSuperAdmin: boolean;
    impersonatedBy?: string;
    loginAt?: number;
    sessionId?: string;
    isImpersonation?: boolean;
    impersonationId?: string;
    viewOnly?: boolean;
  },
  expiresIn: SignOptions['expiresIn'] = '15m',
) => {
  return jwt.sign(
    {
      id: user.id,
      email: user.email,
      tenantId: user.tenantId,
      isSuperAdmin: user.isSuperAdmin,
      impersonatedBy: user.impersonatedBy,
      loginAt: user.loginAt,
      sid: user.sessionId,
      isImpersonation: user.isImpersonation,
      impersonationId: user.impersonationId,
      viewOnly: user.viewOnly,
    },
    process.env.JWT_SECRET!,
    { expiresIn },
  );
};