import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { Server } from 'http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@dct-crm/db';
import { reportFolderSharingRouter, reportPrincipalRouter } from './reportFolderSharing';

const state = vi.hoisted(() => ({
  folderFind: vi.fn(),
  shareFindUnique: vi.fn(),
  shareFindFirst: vi.fn(),
  shareUpsert: vi.fn(),
  shareUpdate: vi.fn(),
  shareDelete: vi.fn(),
  userFindMany: vi.fn(),
  userFindFirst: vi.fn(),
  roleFindMany: vi.fn(),
  auditCreate: vi.fn(),
  loadAccess: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock('@dct-crm/db', () => ({
  prisma: {
    reportFolder: { findFirst: state.folderFind },
    reportFolderShare: { findUnique: state.shareFindUnique, findFirst: state.shareFindFirst, upsert: state.shareUpsert, update: state.shareUpdate, delete: state.shareDelete },
    user: { findMany: state.userFindMany, findFirst: state.userFindFirst },
    role: { findMany: state.roleFindMany },
    auditLog: { create: state.auditCreate },
    $transaction: state.transaction,
  },
}));
vi.mock('../middleware/auth', () => ({
  authenticate: (req: Request, _res: Response, next: NextFunction) => {
    Object.assign(req, { user: { id: 'manager', tenantId: 'company-a', isSuperAdmin: false }, tenantId: 'company-a' });
    next();
  },
}));
vi.mock('../middleware/authorization', () => ({ authorize: () => (_req: Request, _res: Response, next: NextFunction) => next() }));
vi.mock('../middleware/permissions', () => ({ loadEffectivePermissions: (_req: Request, _res: Response, next: NextFunction) => next() }));
vi.mock('../reports/folder-access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../reports/folder-access')>();
  return { ...actual, loadFolderAccess: state.loadAccess };
});


const servers: Server[] = [];

async function request(path: string, method = 'GET', body?: unknown) {
  const app = express();
  app.use(express.json());
  app.use('/folders', reportFolderSharingRouter);
  app.use('/principals', reportPrincipalRouter);
  app.use((_err: unknown, _req: Request, res: Response, _next: NextFunction) => res.status(500).json({ success: false, error: 'Internal error' }));
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP address');
  return fetch(`http://127.0.0.1:${address.port}${path}`, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  state.transaction.mockImplementation((fn) => fn(prisma));
  state.folderFind.mockResolvedValue({ id: 'folder-a', tenantId: 'company-a', createdBy: 'owner' });
  state.loadAccess.mockResolvedValue(new Map([['folder-a', 'MANAGE']]));
  state.userFindMany.mockResolvedValue([{ id: 'user-2' }]);
  state.userFindFirst.mockResolvedValue({ isSuperAdmin: false, profile: { isAdmin: false } });
  state.shareFindUnique.mockResolvedValue(null);
  state.shareUpsert.mockImplementation(({ create }) => Promise.resolve({ id: 'share-1', ...create }));
  state.auditCreate.mockResolvedValue({});
});

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  })));
});

describe('folder sharing endpoints', () => {
  it('rejects callers without Manage and does not change shares', async () => {
    state.loadAccess.mockResolvedValue(new Map([['folder-a', 'EDIT']]));
    const response = await request('/folders/folder-a/shares', 'POST', { principalType: 'USER', principalIds: ['user-2'], accessLevel: 'VIEW' });
    expect(response.status).toBe(403);
    expect(state.shareUpsert).not.toHaveBeenCalled();
    expect(state.auditCreate).not.toHaveBeenCalled();
  });

  it('validates every target in the folder tenant before writing', async () => {
    state.userFindMany.mockResolvedValue([]);
    const response = await request('/folders/folder-a/shares', 'POST', { principalType: 'USER', principalIds: ['foreign-user'], accessLevel: 'EDIT' });
    expect(response.status).toBe(400);
    expect(state.userFindMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ tenantId: 'company-a' }) }));
    expect(state.shareUpsert).not.toHaveBeenCalled();
    state.folderFind.mockResolvedValue(null);
    expect((await request('/folders/foreign-folder/shares', 'POST', { principalType: 'USER', principalIds: ['user-2'], accessLevel: 'VIEW' })).status).toBe(404);
    expect(state.folderFind).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ tenantId: 'company-a' }) }));
  });

  it('only upgrades an existing share and records the change in the transaction', async () => {
    state.shareFindUnique.mockResolvedValue({ principalType: 'USER', principalId: 'user-2', accessLevel: 'MANAGE' });
    const response = await request('/folders/folder-a/shares', 'POST', { principalType: 'USER', principalIds: ['user-2', 'user-2'], accessLevel: 'VIEW' });
    expect(response.status).toBe(201);
    expect(state.shareUpsert).toHaveBeenCalledOnce();
    expect(state.shareUpsert).toHaveBeenCalledWith(expect.objectContaining({ update: { accessLevel: 'MANAGE' } }));
    expect(state.auditCreate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      tenantId: 'company-a', userId: 'manager', action: 'UPDATE_SHARE',
      newValues: { principalType: 'USER', principalId: 'user-2', accessLevel: 'MANAGE' },
    }) }));
  });

  it('prevents changing or removing the owner or an administrator', async () => {
    state.shareFindFirst.mockResolvedValue({ id: 'share-1', principalType: 'USER', principalId: 'owner', accessLevel: 'MANAGE' });
    expect((await request('/folders/folder-a/shares/share-1', 'PATCH', { accessLevel: 'VIEW' })).status).toBe(403);
    state.shareFindFirst.mockResolvedValue({ id: 'share-2', principalType: 'USER', principalId: 'admin', accessLevel: 'VIEW' });
    state.userFindFirst.mockResolvedValue({ isSuperAdmin: false, profile: { isAdmin: true } });
    expect((await request('/folders/folder-a/shares/share-2', 'DELETE')).status).toBe(403);
    expect(state.shareUpdate).not.toHaveBeenCalled();
    expect(state.shareDelete).not.toHaveBeenCalled();
  });

  it('updates and removes a normal share with audit records', async () => {
    state.shareFindFirst.mockResolvedValue({ id: 'share-1', principalType: 'USER', principalId: 'user-2', accessLevel: 'VIEW' });
    expect((await request('/folders/folder-a/shares/share-1', 'PATCH', { accessLevel: 'EDIT' })).status).toBe(200);
    expect(state.shareUpdate).toHaveBeenCalledWith({ where: { id: 'share-1' }, data: { accessLevel: 'EDIT' } });
    expect((await request('/folders/folder-a/shares/share-1', 'DELETE')).status).toBe(200);
    expect(state.shareDelete).toHaveBeenCalledWith({ where: { id: 'share-1' } });
    expect(state.auditCreate).toHaveBeenCalledTimes(2);
  });

  it('rejects unsupported principals and invalid access without writes', async () => {
    expect((await request('/folders/folder-a/shares', 'POST', { principalType: 'GROUP', principalIds: ['x'], accessLevel: 'VIEW' })).status).toBe(400);
    expect((await request('/folders/folder-a/shares/share-1', 'PATCH', { accessLevel: 'ADMIN' })).status).toBe(400);
    expect(state.transaction).not.toHaveBeenCalled();
  });

  it('requires folder management for principal search', async () => {
    state.loadAccess.mockResolvedValue(new Map([['folder-a', 'VIEW']]));
    const response = await request('/principals/search?folderId=folder-a&type=USER&q=test');
    expect(response.status).toBe(403);
    expect(state.userFindMany).not.toHaveBeenCalled();
  });
});
