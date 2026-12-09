import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { Server } from 'http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import reportRouter from './reports';

const state = vi.hoisted(() => ({
  reportFind: vi.fn(),
  reportUpdate: vi.fn(),
  folderFind: vi.fn(),
  foldersFind: vi.fn(),
  folderSharesFind: vi.fn(),
  rolesFind: vi.fn(),
  reportShareFind: vi.fn(),
  userRoleFind: vi.fn(),
  userFind: vi.fn(),
  audit: vi.fn(),
}));

vi.mock('@dct-crm/db', () => ({
  prisma: {
    report: { findFirst: state.reportFind, update: state.reportUpdate },
    reportFolder: { findFirst: state.folderFind, findMany: state.foldersFind },
    reportFolderShare: { findMany: state.folderSharesFind },
    role: { findMany: state.rolesFind },
    reportShare: { findFirst: state.reportShareFind },
    userRole: { findMany: state.userRoleFind },
    user: { findFirst: state.userFind },
  },
  ReportVisibility: { PUBLIC: 'PUBLIC', PRIVATE: 'PRIVATE' },
}));
vi.mock('../middleware/auth', () => ({
  authenticate: (req: Request, _res: Response, next: NextFunction) => {
    Object.assign(req, { user: { id: 'user-1', tenantId: 'tenant-1', isSuperAdmin: false }, tenantId: 'tenant-1' });
    next();
  },
}));
vi.mock('../middleware/authorization', () => ({ authorize: () => (_req: Request, _res: Response, next: NextFunction) => next() }));
vi.mock('../middleware/permissions', () => ({ loadEffectivePermissions: (_req: Request, _res: Response, next: NextFunction) => next() }));
vi.mock('../middleware/audit', () => ({ auditLog: state.audit }));


const servers: Server[] = [];

async function move(folderId: unknown) {
  const app = express();
  app.use(express.json());
  app.use('/api/reports', reportRouter);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP address');
  return fetch(`http://127.0.0.1:${address.port}/api/reports/report-1/move`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ folderId }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  state.reportFind.mockResolvedValue({ id: 'report-1', tenantId: 'tenant-1', createdBy: 'user-1', folderId: null });
  state.folderFind.mockResolvedValue({ id: 'folder-1', tenantId: 'tenant-1', createdBy: 'user-1' });
  state.reportUpdate.mockResolvedValue({ id: 'report-1', folderId: 'folder-1' });
  state.userRoleFind.mockResolvedValue([]);
  state.userFind.mockResolvedValue({ role: null });
  state.foldersFind.mockResolvedValue([{ id: 'folder-1', parentId: null, createdBy: 'user-1', visibility: 'PRIVATE', isShared: false }]);
  state.folderSharesFind.mockResolvedValue([]);
  state.rolesFind.mockResolvedValue([]);
  state.reportShareFind.mockResolvedValue(null);
  state.audit.mockResolvedValue(undefined);
});

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  })));
});

describe('report move authorization', () => {
  it('rejects moving another user’s report without edit access', async () => {
    state.reportFind.mockResolvedValue({ id: 'report-1', tenantId: 'tenant-1', createdBy: 'other', folderId: null });
    const response = await move('folder-1');
    expect(response.status).toBe(403);
    expect(state.reportUpdate).not.toHaveBeenCalled();
    expect(state.folderFind).not.toHaveBeenCalled();
  });

  it('rejects a destination without folder edit access', async () => {
    state.folderFind.mockResolvedValue({ id: 'folder-1', tenantId: 'tenant-1', createdBy: 'other' });
    state.foldersFind.mockResolvedValue([{ id: 'folder-1', parentId: null, createdBy: 'other', visibility: 'PRIVATE', isShared: false }]);
    const response = await move('folder-1');
    expect(response.status).toBe(403);
    expect(state.reportUpdate).not.toHaveBeenCalled();
    expect(state.folderSharesFind).toHaveBeenCalledWith(expect.objectContaining({ where: { tenantId: 'tenant-1' } }));
  });

  it('allows an editor role to move an editable report into a shared folder', async () => {
    state.reportFind.mockResolvedValue({ id: 'report-1', tenantId: 'tenant-1', createdBy: 'other', folderId: null });
    state.folderFind.mockResolvedValue({ id: 'folder-1', tenantId: 'tenant-1', createdBy: 'other' });
    state.foldersFind.mockResolvedValue([{ id: 'folder-1', parentId: null, createdBy: 'other', visibility: 'PRIVATE', isShared: false }]);
    state.userFind.mockResolvedValue({ role: { id: 'role-1', tenantId: 'tenant-1' } });
    state.rolesFind.mockResolvedValue([{ id: 'role-1', parentRoleId: null }]);
    state.reportShareFind.mockResolvedValue({ accessLevel: 'EDITOR' });
    state.folderSharesFind.mockResolvedValue([{ folderId: 'folder-1', principalType: 'ROLE', principalId: 'role-1', accessLevel: 'EDIT' }]);
    const response = await move('folder-1');
    expect(response.status).toBe(200);
    expect(state.reportShareFind).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ accessLevel: 'EDITOR', OR: expect.arrayContaining([{ roleId: { in: ['role-1'] } }]) }),
    }));
    expect(state.folderSharesFind).toHaveBeenCalled();
    expect(state.reportUpdate).toHaveBeenCalledOnce();
    expect(state.audit).toHaveBeenCalledOnce();
  });

  it('does not look up a destination when removing a folder', async () => {
    const response = await move(null);
    expect(response.status).toBe(200);
    expect(state.folderFind).not.toHaveBeenCalled();
    expect(state.reportUpdate).toHaveBeenCalledWith({ where: { id: 'report-1' }, data: { folderId: null } });
  });

  it('does not use a primary role from another tenant', async () => {
    state.folderFind.mockResolvedValue({ id: 'folder-1', tenantId: 'tenant-1', createdBy: 'other' });
    state.foldersFind.mockResolvedValue([{ id: 'folder-1', parentId: null, createdBy: 'other', visibility: 'PRIVATE', isShared: false }]);
    state.userFind.mockResolvedValue({ role: { id: 'foreign-role', tenantId: 'tenant-2' } });
    state.rolesFind.mockResolvedValue([{ id: 'foreign-role', parentRoleId: null }]);
    state.folderSharesFind.mockResolvedValue([{ folderId: 'folder-1', principalType: 'ROLE', principalId: 'foreign-role', accessLevel: 'EDIT' }]);
    expect((await move('folder-1')).status).toBe(403);
    expect(state.reportUpdate).not.toHaveBeenCalled();
  });

  it('rejects invalid and inaccessible destinations', async () => {
    expect((await move(123)).status).toBe(400);
    state.folderFind.mockResolvedValue(null);
    expect((await move('other-tenant-folder')).status).toBe(404);
    expect(state.folderFind).toHaveBeenCalledWith({ where: { id: 'other-tenant-folder', tenantId: 'tenant-1', deletedAt: null } });
    expect(state.reportUpdate).not.toHaveBeenCalled();
  });
});
