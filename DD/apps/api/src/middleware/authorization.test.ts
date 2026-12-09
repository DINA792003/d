import { describe, expect, it, vi } from 'vitest';
import type { NextFunction, Response } from 'express';
import type { AuthRequest } from './auth';
import { authorizeEffectivePermission } from './authorization';

const permissions = vi.hoisted(() => ({ get: vi.fn(), has: vi.fn() }));
vi.mock('../services/effectivePermissions', () => ({
  EffectivePermissionService: {
    getEffectivePermissionsCached: permissions.get,
    hasPermissionIn: permissions.has,
  },
}));
vi.mock('./errorResponse', () => ({
  sendApiError: (_req: AuthRequest, res: Response, input: { status: number }) => res.status(input.status).json({}),
}));

describe('authorizeEffectivePermission', () => {
  it('checks reviewer permissions for API-key requests when bypass is disabled', async () => {
    permissions.get.mockResolvedValue([]);
    permissions.has.mockReturnValue(false);
    const req = {
      user: { id: 'user-a', isSuperAdmin: false },
      apiKey: { id: 'key-a' },
    } as AuthRequest;
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() } as unknown as Response;
    const nextSpy = vi.fn();
    const next: NextFunction = (error?: unknown) => { nextSpy(error); };

    await authorizeEffectivePermission('MIS_APPROVAL_REVIEW', { allowApiKey: false })(req, res, next);

    expect(permissions.has).toHaveBeenCalledWith([], 'MIS_APPROVAL_REVIEW');
    expect(res.status).toHaveBeenCalledWith(403);
    expect(nextSpy).not.toHaveBeenCalled();
  });
});
