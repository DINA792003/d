import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthRequest } from '../middleware/auth';
import { updateSiteVisitRecord } from './siteVisits';

const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(), updateMany: vi.fn(), update: vi.fn(), findUniqueOrThrow: vi.fn(),
  execute: vi.fn(), audit: vi.fn(), transaction: vi.fn(), validateLayout: vi.fn(),
  translate: vi.fn(),
}));
vi.mock('@dct-crm/db', () => ({ prisma: { siteVisit: { findFirst: mocks.findFirst }, $transaction: mocks.transaction } }));
vi.mock('../services/recordAccess', () => ({
  canAccessSiteVisit: vi.fn(async () => true),
  canAccessLeadId: vi.fn(async () => true),
  canAccessLead: vi.fn(async () => true),
  applyScope: vi.fn(), getScopeClause: vi.fn(),
}));
vi.mock('../services/siteVisitLayoutWrite', () => ({ validateSiteVisitLayoutWrite: mocks.validateLayout }));
vi.mock('../services/siteVisitFieldMapping', () => ({
  translateSiteVisitMappedWrites: mocks.translate, getSiteVisitMappedFields: vi.fn(),
}));
vi.mock('../services/customFieldValidation', () => ({ validateObjectCustomFields: vi.fn(async () => null) }));
vi.mock('../services/leadNotes', () => ({ appendLeadProcessNote: vi.fn() }));

const admin = { tenantId: 'tenant', user: { id: 'admin', isAdmin: true } } as AuthRequest;
const user = { tenantId: 'tenant', user: { id: 'user', isAdmin: false } } as AuthRequest;
const record = {
  id: 'visit', tenantId: 'tenant', siteVisitNumber: 'SV-1', status: 'COMPLETED', leadId: 'lead',
  projectId: 'project', assigneeId: 'assignee', scheduledAt: new Date('2020-01-01'),
  customFields: { retained: 'value' }, lead: { id: 'lead' },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findFirst.mockResolvedValue(record);
  mocks.validateLayout.mockResolvedValue(null);
  mocks.translate.mockImplementation(async (_req, input) => ({ input }));
  mocks.updateMany.mockResolvedValue({ count: 1 });
  mocks.findUniqueOrThrow.mockResolvedValue(record);
  mocks.transaction.mockImplementation(async (callback) => callback({
    siteVisit: { updateMany: mocks.updateMany, update: mocks.update, findUniqueOrThrow: mocks.findUniqueOrThrow },
    $executeRaw: mocks.execute,
    auditLog: { create: mocks.audit },
  }));
});

describe('Site Visit layout editing', () => {
  it('lets an admin save historical details and atomically merges custom fields', async () => {
    const result = await updateSiteVisitRecord(admin, 'visit', { customFields: { sf_Comments__c: 'Note' } }, { layoutEdit: true });
    expect(result.status).toBe(200);
    expect(mocks.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'visit', tenantId: 'tenant', status: 'COMPLETED' } }));
    expect(mocks.execute.mock.calls[0][0].text).toContain('"customFields" ||');
    expect(mocks.execute.mock.calls[0][0].values).toContain('{"sf_Comments__c":"Note"}');
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ newValues: expect.objectContaining({ customFieldNames: ['sf_Comments__c'] }) }),
    }));
  });

  it('keeps historical records read-only for non-admins and legacy update callers', async () => {
    await expect(updateSiteVisitRecord(user, 'visit', { notes: 'Note' }, { layoutEdit: true }))
      .resolves.toMatchObject({ status: 400, error: 'Historical site visits cannot be edited' });
    await expect(updateSiteVisitRecord(admin, 'visit', { notes: 'Note' }))
      .resolves.toMatchObject({ status: 400, error: 'Historical site visits cannot be edited' });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('does not save when the layout rejects the requested field', async () => {
    mocks.validateLayout.mockResolvedValue('Status cannot be edited');
    await expect(updateSiteVisitRecord(admin, 'visit', { status: 'CANCELLED' }, { layoutEdit: true }))
      .resolves.toMatchObject({ status: 400, error: 'Status cannot be edited' });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('saves mapped comments in native notes without creating a custom value', async () => {
    mocks.translate.mockResolvedValue({ input: { notes: 'Updated notes', customFields: {} } });
    const result = await updateSiteVisitRecord(admin, 'visit', { customFields: { sf_Comments__c: 'Updated notes' } }, { layoutEdit: true });
    expect(result.status).toBe(200);
    expect(mocks.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ notes: 'Updated notes' }) }));
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it('does not save when the visit changes status during editing', async () => {
    mocks.updateMany.mockResolvedValue({ count: 0 });
    await expect(updateSiteVisitRecord(admin, 'visit', { customFields: { sf_Comments__c: 'Note' } }, { layoutEdit: true }))
      .rejects.toThrow();
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});
