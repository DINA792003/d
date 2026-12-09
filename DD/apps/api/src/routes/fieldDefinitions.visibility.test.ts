import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { Server } from 'http';
import { afterEach, expect, it, vi } from 'vitest';
import { fieldDefinitionRoutes } from './fieldDefinitions';

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  updateMany: vi.fn(),
  createMany: vi.fn(),
  invalidate: vi.fn(),
}));

vi.mock('@dct-crm/db', () => ({
  prisma: {
    $transaction: (callback: (transaction: unknown) => unknown) => callback({
      fieldDefinition: { findMany: mocks.findMany, updateMany: mocks.updateMany },
      auditLog: { createMany: mocks.createMany },
    }),
  },
}));
vi.mock('../middleware/auth', () => ({
  authenticate: (req: Request, _res: Response, next: NextFunction) => {
    const authRequest = req as Request & { tenantId?: string; user?: { id: string } };
    authRequest.tenantId = 'tenant-a';
    authRequest.user = {
      id: 'user-a',
      email: 'admin@example.com',
      tenantId: 'tenant-a',
      isSuperAdmin: false,
    };
    next();
  },
}));
vi.mock('../middleware/permissions', () => ({
  requirePermission: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));
vi.mock('../services/metadata', () => ({
  getAllFieldDefinitions: vi.fn(),
  getUserFieldPermissions: vi.fn(),
  invalidateCache: mocks.invalidate,
}));
vi.mock('../services/userObjectAccess', () => ({
  denyUnlessUserObjectAdmin: () => false,
  isUserObjectName: () => false,
}));
vi.mock('../services/userObject', () => ({ isHiddenUserField: () => false }));

const servers: Server[] = [];

afterEach(() => {
  servers.splice(0).forEach((server) => server.close());
  vi.resetAllMocks();
});

it('enables hidden fields only for the authenticated tenant and audits each field', async () => {
  mocks.findMany.mockResolvedValue([{ id: 'field-a' }, { id: 'field-b' }]);
  mocks.updateMany.mockResolvedValue({ count: 2 });
  mocks.createMany.mockResolvedValue({ count: 2 });

  const app = express();
  app.use('/api/fields', fieldDefinitionRoutes);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');

  const response = await fetch(`http://127.0.0.1:${address.port}/api/fields/visibility/all`, { method: 'PUT' });

  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toMatchObject({
    success: true,
    data: { updatedCount: 2 },
  });
  expect(mocks.findMany).toHaveBeenCalledWith({
    where: { tenantId: 'tenant-a', visible: false },
    select: { id: true },
  });
  expect(mocks.updateMany).toHaveBeenCalledWith({
    where: { tenantId: 'tenant-a', visible: false },
    data: { visible: true, updatedBy: 'user-a' },
  });
  expect(mocks.createMany).toHaveBeenCalledWith({
    data: [
      expect.objectContaining({
        tenantId: 'tenant-a',
        userId: 'user-a',
        action: 'FIELD_UPDATED',
        objectType: 'FieldDefinition',
        objectId: 'field-a',
        oldValues: { visible: false },
        newValues: { visible: true },
      }),
      expect.objectContaining({
        tenantId: 'tenant-a',
        userId: 'user-a',
        action: 'FIELD_UPDATED',
        objectType: 'FieldDefinition',
        objectId: 'field-b',
        oldValues: { visible: false },
        newValues: { visible: true },
      }),
    ],
  });
  expect(mocks.invalidate).toHaveBeenCalledWith('tenant-a');
});

it('does not write audit entries when every field is already visible', async () => {
  mocks.findMany.mockResolvedValue([]);

  const app = express();
  app.use('/api/fields', fieldDefinitionRoutes);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');

  const response = await fetch(`http://127.0.0.1:${address.port}/api/fields/visibility/all`, { method: 'PUT' });

  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toMatchObject({
    success: true,
    data: { updatedCount: 0 },
  });
  expect(mocks.updateMany).not.toHaveBeenCalled();
  expect(mocks.createMany).not.toHaveBeenCalled();
});
