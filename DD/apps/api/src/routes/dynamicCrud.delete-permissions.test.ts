import express from 'express';
import type { NextFunction, Request, Response as ExpressResponse } from 'express';
import type { Server } from 'http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dynamicCrudRoutes } from './dynamicCrud';

const state = vi.hoisted(() => ({
  getUserObjectPermissions: vi.fn(),
  getRecord: vi.fn(),
  getRecordByNumber: vi.fn(),
  deleteRecord: vi.fn(),
  listRecords: vi.fn(),
  getUserFieldPermissions: vi.fn(),
  getObjectDefinition: vi.fn(),
  approvalList: vi.fn(),
  approvalRecord: vi.fn(),
  hasApprovalPermission: false,
  userTenantId: 'tenant-1',
}));

vi.mock('@dct-crm/db', () => ({ prisma: {} }));

vi.mock('../middleware/auth', () => ({
  authenticate: (req: Request, _res: ExpressResponse, next: NextFunction) => {
    Object.assign(req, { user: { id: 'user-1', tenantId: state.userTenantId }, tenantId: 'tenant-1' });
    next();
  },
}));

vi.mock('../services/dynamicCrud', () => ({
  listRecords: state.listRecords,
  getRecord: state.getRecord,
  getRecordByNumber: state.getRecordByNumber,
  createRecord: vi.fn(),
  updateRecord: vi.fn(),
  deleteRecord: state.deleteRecord,
  bulkCreateRecords: vi.fn(),
}));

vi.mock('../services/metadata', () => ({
  getUserObjectPermissions: state.getUserObjectPermissions,
  getUserFieldPermissions: state.getUserFieldPermissions,
  getObjectDefinition: state.getObjectDefinition,
}));

vi.mock('../services/followUpAccess', () => ({
  followUpAccessWhere: vi.fn(),
}));

vi.mock('../services/recordAccess', () => ({
  applyScope: vi.fn(),
  getReportRecordAccessClause: vi.fn(),
}));

vi.mock('../services/effectivePermissions', () => ({
  EffectivePermissionService: {
    getEffectivePermissionsCached: vi.fn(async () => []),
    hasPermissionIn: () => state.hasApprovalPermission,
  },
}));
vi.mock('../services/approvalObjectRecords', () => ({
  listApprovalObjectRecords: state.approvalList,
  getApprovalObjectRecord: state.approvalRecord,
}));

const servers: Server[] = [];

async function request(path: string, method = 'DELETE') {
  const app = express();
  app.use('/api/records', dynamicCrudRoutes);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
  return fetch(`http://127.0.0.1:${address.port}${path}`, { method });
}

beforeEach(() => {
  vi.clearAllMocks();
  state.getUserObjectPermissions.mockResolvedValue({
    canCreate: false,
    canRead: true,
    canUpdate: true,
    canDelete: false,
    viewAll: false,
    modifyAll: true,
  });
  state.getRecord.mockResolvedValue({ ownerId: 'user-1' });
  state.getObjectDefinition.mockResolvedValue({ id: 'object-1' });
  state.hasApprovalPermission = false;
  state.userTenantId = 'tenant-1';
  state.getRecordByNumber.mockResolvedValue(null);
  state.deleteRecord.mockResolvedValue({ id: 'lead-1' });
});

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  })));
});

describe('dynamic record deletion permissions', () => {
  it('denies deletion when object Delete is disabled, even with Modify All', async () => {
    const response = await request('/api/records/Lead/lead-1');
    const body = await response.json() as { error: string };

    expect(response.status).toBe(403);
    expect(body.error).toBe('Insufficient permissions to delete this object');
    expect(state.getRecord).not.toHaveBeenCalled();
    expect(state.deleteRecord).not.toHaveBeenCalled();
  });

  it('allows deletion when the object Delete permission is enabled', async () => {
    state.getUserObjectPermissions.mockResolvedValue({
      canCreate: false,
      canRead: true,
      canUpdate: true,
      canDelete: true,
      viewAll: false,
      modifyAll: false,
    });

    const response = await request('/api/records/Lead/lead-1');

    expect(response.status).toBe(200);
    expect(state.deleteRecord).toHaveBeenCalledWith('tenant-1', 'Lead', 'lead-1', 'user-1');
  });

  describe('dynamic record list field permissions', () => {
    it('returns readable fields as data rather than an unresolved promise', async () => {
      state.getObjectDefinition.mockResolvedValue({ id: 'object-1' });
      state.getUserFieldPermissions.mockResolvedValue([
        { fieldName: 'name', canRead: true, canEdit: true },
        { fieldName: 'private', canRead: false, canEdit: false },
      ]);
      state.listRecords.mockResolvedValue({
        data: [{ id: 'record-1', data: { name: 'Example', private: 'hidden' } }],
        pagination: { total: 1 },
      });

      const response = await request('/api/records/Finance', 'GET');
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        data: [{ id: 'record-1', data: { name: 'Example' } }],
      });
    });
  });

      it('requires the matching approval permission for linked object records', async () => {
        state.getObjectDefinition.mockResolvedValue({ id: 'object-1', approvalDataSource: 'MIS' });
        const response = await request('/api/records/MIS', 'GET');
        expect(response.status).toBe(403);
        expect(state.approvalList).not.toHaveBeenCalled();
      });

      it('applies object ownership and field permissions to live approval records', async () => {
        state.hasApprovalPermission = true;
        state.getUserObjectPermissions.mockResolvedValue({
          canRead: true, viewAll: false, modifyAll: false,
        });
        state.getObjectDefinition.mockResolvedValue({ id: 'object-1', approvalDataSource: 'FINANCE' });
        state.getUserFieldPermissions.mockResolvedValue([{ fieldName: 'notes', canRead: false }]);
        state.approvalList.mockResolvedValue({
          data: [{ id: 'receipt-1', data: { name: 'RC-1', notes: 'private' } }],
          pagination: { total: 1 },
        });
        const response = await request('/api/records/Finance?page=1&limit=20', 'GET');
        expect(response.status).toBe(200);
        expect(state.approvalList).toHaveBeenCalledWith('tenant-1', 'FINANCE', 1, 20, ['user-1']);
        expect(await response.json()).toMatchObject({ data: [{ data: { name: 'RC-1' } }] });
      });

      it('does not expose approval records through another tenant context', async () => {
        state.hasApprovalPermission = true;
        state.userTenantId = 'other-tenant';
        state.getObjectDefinition.mockResolvedValue({ id: 'object-1', approvalDataSource: 'MIS' });
        const response = await request('/api/records/MIS', 'GET');
        expect(response.status).toBe(403);
      });

      it.each(['POST', 'PUT', 'DELETE'])('rejects %s to a linked object', async (method) => {
        state.getUserObjectPermissions.mockResolvedValue({
          canCreate: true, canRead: true, canUpdate: true, canDelete: true, viewAll: true, modifyAll: true,
        });
        state.getObjectDefinition.mockResolvedValue({ id: 'object-1', approvalDataSource: 'MIS' });
        const response = await request(method === 'POST' ? '/api/records/MIS' : '/api/records/MIS/receipt-1', method);
        expect(response.status).toBe(405);
        expect(state.deleteRecord).not.toHaveBeenCalled();
  });
});
