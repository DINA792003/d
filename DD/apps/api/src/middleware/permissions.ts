import { Response, NextFunction } from 'express';
import { AuthRequest } from './auth';
import { EffectivePermissionService } from '../services/effectivePermissions';
import { sendApiError } from './errorResponse';

export const requirePermission = (permissionName: string) => {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) {
        return sendApiError(req, res, {
          status: 401,
          code: 'AUTHENTICATION_REQUIRED',
          message: 'Authentication required',
        });
      }

      if (req.user.isSuperAdmin) {
        return next();
      }

      const perms = await EffectivePermissionService.getEffectivePermissionsCached(req.user, req.user.id);
      const allowed = EffectivePermissionService.hasPermissionIn(perms, permissionName);

      if (!allowed) {
        return sendApiError(req, res, {
          status: 403,
          code: 'INSUFFICIENT_PERMISSIONS',
          message: `Permission denied: ${permissionName} required`,
        });
      }

      next();
    } catch (error) {
      return next(error);
    }
  };
};

export const requireAnyPermission = (permissionNames: string[]) => {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) {
        return sendApiError(req, res, {
          status: 401,
          code: 'AUTHENTICATION_REQUIRED',
          message: 'Authentication required',
        });
      }

      if (req.user.isSuperAdmin) {
        return next();
      }

      const perms = await EffectivePermissionService.getEffectivePermissionsCached(req.user, req.user.id);
      const has =
        perms.some((p) => p.name === 'FULL_SYSTEM_ACCESS') ||
        permissionNames.some((name) => perms.some((p) => p.name === name));

      if (!has) {
        return sendApiError(req, res, {
          status: 403,
          code: 'INSUFFICIENT_PERMISSIONS',
          message: `Permission denied: one of [${permissionNames.join(', ')}] required`,
        });
      }

      next();
    } catch (error) {
      return next(error);
    }
  };
};

export const loadEffectivePermissions = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    if (req.user) {
      req.effectivePermissions = await EffectivePermissionService.getEffectivePermissionsCached(req.user, req.user.id);
    }
  } catch (error) {
    console.error('Failed to load effective permissions:', error);
  }
  next();
};