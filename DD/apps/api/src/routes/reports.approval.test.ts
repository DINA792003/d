import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { Server } from 'http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  definition: vi.fn(),
  receipts: vi.fn(),
  objectPermissions: vi.fn(),
  fieldPermissions: vi.fn(),
  effectivePermissions: vi.fn(),
  report: vi.fn(),
}));

vi.mock('@dct-crm/db', () => ({
  prisma: {
    objectDefinition: { findFirst: state.definition },
    receipt: { findMany: state.receipts },
    report: { findFirst: state.report },
    customRecord: { findMany: vi.fn() },
  },
  ReportVisibility: {},
}));
vi.mock('../middleware/auth', () => ({
  authenticate: (req: Request, _res: Response, next: NextFunction) => {
    Object.assign(req, { tenantId: 'tenant-1', user: { id: 'user-1', tenantId: 'tenant-1' } });
    next();
  },
}));
vi.mock('../middleware/authorization', () => ({ authorize: () => (_req: Request, _res: Response, next: NextFunction) => next() }));
vi.mock('../middleware/permissions', () => ({
  loadEffectivePermissions: (req: Request, _res: Response, next: NextFunction) => {
    Object.assign(req, { effectivePermissions: [{ name: 'REPORT_READ' }] });
    next();
  },
}));
vi.mock('../services/tenantTimezone', () => ({ getTenantTimezone: vi.fn().mockResolvedValue('UTC') }));
vi.mock('../services/metadata', () => ({
  getUserObjectPermissions: state.objectPermissions,
  getUserFieldPermissions: state.fieldPermissions,
  getRoleHierarchyUserIds: vi.fn().mockResolvedValue(['user-1']),
}));
vi.mock('../services/effectivePermissions', () => ({
  EffectivePermissionService: {
    getEffectivePermissionsCached: state.effectivePermissions,
    hasPermissionIn: (permissions: { name: string }[], name: string) => permissions.some((permission) => permission.name === name),
  },
}));
vi.mock('../services/recordAccess', () => ({
  getReportRecordAccessClause: vi.fn().mockResolvedValue(null),
  resolveReportShowMe: vi.fn().mockResolvedValue('all'),
  applyScope: (where: unknown) => where,
}));

import reports from './reports';
import { apiErrorHandler } from '../middleware/errorResponse';

const servers: Server[] = [];

async function request(path: string, method = 'GET', body?: unknown) {
  const app = express();
  app.use(express.json());
  app.use('/api/reports', reports);
  app.use(apiErrorHandler);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP address');
  return fetch(`http://127.0.0.1:${address.port}/api/reports${path}`, {
    method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  state.objectPermissions.mockResolvedValue({ canRead: true, viewAll: false, modifyAll: false });
  state.fieldPermissions.mockResolvedValue([]);
  state.effectivePermissions.mockResolvedValue([{ name: 'MIS_APPROVAL_REVIEW' }]);
  state.definition.mockResolvedValue({
    id: 'mis-1', name: 'MIS', label: 'MIS', approvalDataSource: 'MIS',
    fields: [{ name: 'status', label: 'Approval Status', fieldType: 'picklist' }],
  });
  state.receipts.mockResolvedValue([{
    id: 'receipt-1', receiptNumber: 'RC-1', leadId: 'lead-1', bookingId: 'booking-1', createdById: 'user-1',
    approvalStatus: 'PENDING_APPROVAL', approvalSubmittedAt: new Date(), misApprovalNote: null,
    financeApprovalNote: null, amount: 25, createdAt: new Date(), updatedAt: new Date(),
    lead: { leadNumber: 'L-1', firstName: 'Test', lastName: 'Customer' },
    booking: { project: { name: 'Project' }, unit: { number: '101' }, quotation: { customerName: 'Customer', totalPrice: 100, siteVisit: null } },
  }]);
  state.report.mockResolvedValue({
    id: 'report-1', tenantId: 'tenant-1', createdBy: 'user-1', objectName: 'MIS',
    columns: ['status'], filters: [], config: {}, groupBy: null, sortBy: null,
  });
});

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  })));
});

describe('linked approval report routes', () => {
  it('returns actual scoped picklist values and executes a saved report', async () => {
    const values = await request('/field-values?objectName=MIS&field=status');
    expect(values.status).toBe(200);
    expect(((await values.json()) as { data: unknown }).data).toEqual(['PENDING_APPROVAL']);
    expect(state.receipts.mock.calls[0][0].where.createdById).toEqual({ in: ['user-1'] });

    const executed = await request('/report-1/execute', 'POST');
    expect(executed.status).toBe(200);
    expect(((await executed.json()) as { data: unknown }).data).toMatchObject([{ status: 'PENDING_APPROVAL' }]);
  });

  it('returns 403 instead of exposing values or executing without reviewer permission', async () => {
    state.effectivePermissions.mockResolvedValue([]);
    expect((await request('/field-values?objectName=MIS&field=status')).status).toBe(403);
    expect((await request('/report-1/execute', 'POST')).status).toBe(403);
    expect(state.receipts).not.toHaveBeenCalled();
  });
});
