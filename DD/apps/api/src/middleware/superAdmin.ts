import { Response, NextFunction } from 'express';
import { AuthRequest } from './auth';
import { sendApiError } from './errorResponse';

export const requireSuperAdmin = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  if (!req.user) {
    return sendApiError(req, res, {
      status: 401,
      code: 'AUTHENTICATION_REQUIRED',
      message: 'Authentication required',
    });
  }

  if (!req.user.isSuperAdmin) {
    return sendApiError(req, res, {
      status: 403,
      code: 'INSUFFICIENT_PERMISSIONS',
      message: 'Super Admin access required',
    });
  }

  next();
};

export const requireSuperAdminOrSelf = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  if (!req.user) {
    return sendApiError(req, res, {
      status: 401,
      code: 'AUTHENTICATION_REQUIRED',
      message: 'Authentication required',
    });
  }

  const targetUserId = req.params.id || req.params.userId;
  if (req.user.isSuperAdmin || req.user.id === targetUserId) {
    return next();
  }

  return sendApiError(req, res, {
    status: 403,
    code: 'INSUFFICIENT_PERMISSIONS',
    message: 'Super Admin access required',
  });
};
