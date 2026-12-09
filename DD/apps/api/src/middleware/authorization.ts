import { Response, NextFunction } from 'express';
import { AuthRequest } from './auth';
import { EffectivePermissionService } from '../services/effectivePermissions';
import { sendApiError } from './errorResponse';

export interface Permission {
  create?: boolean;
  read?: boolean;
  edit?: boolean;
  delete?: boolean;
  viewAll?: boolean;
  modifyAll?: boolean;
  assign?: boolean;
}

export const authorize = (objectName: string, requiredPermission: keyof Permission) => {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) {
        return sendApiError(req, res, {
          status: 401,
          code: 'AUTHENTICATION_REQUIRED',
          message: 'Authentication required',
        });
      }

      if (req.user.isSuperAdmin || req.apiKey) {
        return next();
      }

      const moduleName = objectName === 'AuditLog' ? 'AUDIT' : objectName.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase();
      const actionName = requiredPermission === 'edit' ? 'UPDATE' : requiredPermission.toUpperCase();
      const perms = await EffectivePermissionService.getEffectivePermissionsCached(req.user, req.user.id);
      let hasPermission = EffectivePermissionService.hasPermissionIn(perms, `${moduleName}_${actionName}`);
      if (!hasPermission && moduleName === 'REPORT' && actionName === 'READ') {
        hasPermission = EffectivePermissionService.hasPermissionIn(perms, 'REPORT_VIEW');
      }

      if (!hasPermission) {
        return sendApiError(req, res, {
          status: 403,
          code: 'INSUFFICIENT_PERMISSIONS',
          message: `Insufficient permissions for ${objectName}:${requiredPermission}`,
        });
      }

      next();
    } catch (error) {
      return next(error);
    }
  };
};

export const authorizeAny = (checks: Array<[string, keyof Permission]>) => {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) {
        return sendApiError(req, res, {
          status: 401,
          code: 'AUTHENTICATION_REQUIRED',
          message: 'Authentication required',
        });
      }
      if (req.user.isSuperAdmin || req.apiKey) return next();

      const perms = await EffectivePermissionService.getEffectivePermissionsCached(req.user, req.user.id);
      const allowed = checks.some(([objectName, requiredPermission]) => {
        const moduleName = objectName === 'AuditLog' ? 'AUDIT' : objectName.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase();
        const actionName = requiredPermission === 'edit' ? 'UPDATE' : requiredPermission.toUpperCase();
        return EffectivePermissionService.hasPermissionIn(perms, `${moduleName}_${actionName}`);
      });
      if (!allowed) {
        return sendApiError(req, res, {
          status: 403,
          code: 'INSUFFICIENT_PERMISSIONS',
          message: `Insufficient permissions for ${checks.map(([objectName, action]) => `${objectName}:${action}`).join(' or ')}`,
        });
      }
      return next();
    } catch (error) {
      return next(error);
    }
  };
};

export const authorizeEffectivePermission = (
  permissionName: string,
  options: { allowApiKey?: boolean } = {},
) => {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) {
        return sendApiError(req, res, {
          status: 401,
          code: 'AUTHENTICATION_REQUIRED',
          message: 'Authentication required',
        });
      }
      if (req.user.isSuperAdmin || (req.apiKey && options.allowApiKey !== false)) return next();

      const permissions = await EffectivePermissionService.getEffectivePermissionsCached(req.user, req.user.id);
      if (!EffectivePermissionService.hasPermissionIn(permissions, permissionName)) {
        return sendApiError(req, res, {
          status: 403,
          code: 'INSUFFICIENT_PERMISSIONS',
          message: `Insufficient permissions: ${permissionName}`,
        });
      }
      return next();
    } catch (error) {
      return next(error);
    }
  };
};

export const checkRecordAccess = async (
  userId: string,
  tenantId: string,
  objectName: string,
  recordId: string,
  action: 'read' | 'edit' | 'delete',
  isSuperAdmin?: boolean
): Promise<boolean> => {
  if (isSuperAdmin) return true;

  const moduleName = objectName === 'AuditLog' ? 'AUDIT' : objectName.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase();
  const actionName = action === 'edit' ? 'UPDATE' : action.toUpperCase();
  return EffectivePermissionService.hasPermission(userId, `${moduleName}_${actionName}`);
};