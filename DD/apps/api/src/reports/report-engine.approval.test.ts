import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  definition: vi.fn(),
  definitions: vi.fn(),
  receipts: vi.fn(),
  objectPermissions: vi.fn(),
  fieldPermissions: vi.fn(),
  effectivePermissions: vi.fn(),
  recordScope: vi.fn(),
}));

vi.mock('@dct-crm/db', () => ({
  prisma: {
    objectDefinition: { findFirst: mocks.definition, findMany: mocks.definitions },
    receipt: { findMany: mocks.receipts },
    customRecord: { findMany: vi.fn() },
  },
}));
vi.mock('../services/tenantTimezone', () => ({ getTenantTimezone: vi.fn().mockResolvedValue('Asia/Kolkata') }));
vi.mock('../services/metadata', () => ({
  getUserObjectPermissions: mocks.objectPermissions,
  getUserFieldPermissions: mocks.fieldPermissions,
  getRoleHierarchyUserIds: vi.fn().mockResolvedValue(['user-1', 'user-2']),
}));
vi.mock('../services/recordAccess', () => ({ getReportRecordAccessClause: mocks.recordScope }));
vi.mock('../services/effectivePermissions', () => ({
  EffectivePermissionService: {
    getEffectivePermissionsCached: mocks.effectivePermissions,
    hasPermissionIn: (permissions: { name: string }[], name: string) => permissions.some((permission) => permission.name === name),
  },
}));

import { runReport } from './report-engine';
import { getReportMetadataRegistry } from './report-metadata';

const user = { id: 'user-1', tenantId: 'tenant-1' };
const fields = [
  { name: 'id', label: 'ID', fieldType: 'autoNumber' },
  { name: 'record_number', label: 'Record Number', fieldType: 'autoNumber' },
  { name: 'name', label: 'Receipt Number', fieldType: 'text' },
  { name: 'status', label: 'Approval Status', fieldType: 'picklist' },
  { name: 'date', label: 'Submitted Date', fieldType: 'date' },
  { name: 'notes', label: 'Notes', fieldType: 'longText' },
  { name: 'quotationTotal', label: 'Quotation Total', fieldType: 'currency' },
];

function definition(source: 'MIS' | 'FINANCE') {
  return { id: `object-${source}`, name: source, label: source, pluralLabel: source, approvalDataSource: source, fields };
}

function receipt(id: string, owner = 'user-1', date = '2026-07-01T17:00:00.000Z') {
  return {
    id, tenantId: 'tenant-1', kind: 'MIS_SUBMISSION', approvalStage: 'MIS',
    receiptNumber: `RC-${id}`, leadId: 'lead-1', bookingId: 'booking-1', createdById: owner,
    approvalStatus: 'PENDING_APPROVAL', approvalSubmittedAt: new Date(date),
    misApprovalNote: 'MIS note', financeApprovalNote: 'Finance note', amount: 25,
    createdAt: new Date(date), updatedAt: new Date(date),
    lead: { leadNumber: 'L-1', firstName: 'Test', lastName: 'Customer' },
    booking: {
      project: { name: 'Project A' }, unit: { number: '101' },
      quotation: { customerName: 'Customer', totalPrice: 500, siteVisit: null },
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.objectPermissions.mockResolvedValue({ canRead: true, viewAll: true, modifyAll: false });
  mocks.fieldPermissions.mockResolvedValue([]);
  mocks.effectivePermissions.mockResolvedValue([{ name: 'MIS_APPROVAL_REVIEW' }, { name: 'FINANCE_APPROVAL_REVIEW' }]);
  mocks.recordScope.mockImplementation(async (_user, _object, showMe) => showMe === 'mine' ? { ownerId: { in: ['user-1'] } } : null);
});

describe('linked approval reports', () => {
  it.each(['MIS', 'FINANCE'] as const)('reports all scoped live %s records with filters and summaries', async (source) => {
    mocks.definition.mockResolvedValue(definition(source));
    mocks.receipts.mockResolvedValue([
      ...Array.from({ length: 102 }, (_, index) => receipt(String(index))),
      receipt('outside', 'user-1', '2026-07-02T18:31:00.000Z'),
    ]);

    const result = await runReport({
      tenantId: 'tenant-1', user, objectName: source, columns: ['record_number', 'notes', 'date'],
      filters: [{ field: 'date', operator: 'customRange', value: { start: '2026-07-01', end: '2026-07-01' } }],
      aggregates: [{ function: 'count' }, { function: 'sum', field: 'quotationTotal' }],
      limit: 2,
    });

    expect(result.totalRows).toBe(102);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({ record_number: 'RC-0', notes: `${source === 'MIS' ? 'MIS' : 'Finance'} note` });
    expect(result.columnTypes).toMatchObject({ record_number: 'string', notes: 'string', date: 'date' });
    expect(result.summary).toMatchObject({ 'Record Count': 102, 'Sum Quotation Total': 51000 });
    expect(mocks.receipts).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ tenantId: 'tenant-1', ...(source === 'MIS' ? { kind: 'MIS_SUBMISSION' } : {}) }),
    }));
    expect(mocks.receipts.mock.calls[0][0]).not.toHaveProperty('take');
  });

  it('enforces object, reviewer, field and owner access', async () => {
    mocks.definition.mockResolvedValue(definition('MIS'));
    mocks.objectPermissions.mockResolvedValue({ canRead: true, viewAll: false, modifyAll: false });
    mocks.fieldPermissions.mockResolvedValue([{ fieldName: 'notes', canRead: false }]);
    mocks.receipts.mockResolvedValue([receipt('own')]);
    const base = { tenantId: 'tenant-1', user, objectName: 'MIS', columns: ['name'] };

    await runReport(base);
    expect(mocks.receipts.mock.calls[0][0].where.createdById).toEqual({ in: ['user-1'] });
    await expect(runReport({ ...base, columns: ['notes'] })).rejects.toThrow(/Unknown report column/);
    await expect(runReport({ ...base, filters: [{ field: 'notes', operator: 'equals', value: 'MIS note' }] }))
      .rejects.toThrow(/Unknown report field/);

    mocks.effectivePermissions.mockResolvedValue([]);
    await expect(runReport(base)).rejects.toMatchObject({ status: 403 });
    mocks.effectivePermissions.mockResolvedValue([{ name: 'MIS_APPROVAL_REVIEW' }]);
    mocks.objectPermissions.mockResolvedValue(null);
    await expect(runReport(base)).rejects.toMatchObject({ status: 403 });
    await expect(runReport({ ...base, tenantId: 'other-tenant' })).rejects.toMatchObject({ status: 403 });
  });

  it('respects mine even when all records are visible and rejects cross filters', async () => {
    mocks.definition.mockResolvedValue(definition('FINANCE'));
    mocks.receipts.mockResolvedValue([receipt('own'), receipt('other', 'user-2')]);
    const base = { tenantId: 'tenant-1', user, objectName: 'FINANCE', columns: ['name'] };
    const result = await runReport({ ...base, showMe: 'mine' });
    expect(result.totalRows).toBe(1);
    await expect(runReport({ ...base, crossFilter: { mode: 'with', objectName: 'Lead' } }))
      .rejects.toThrow(/Cross filters are not supported/);
  });

  it('returns types for grouped fields and virtual count columns without changing values', async () => {
    mocks.definition.mockResolvedValue(definition('MIS'));
    mocks.receipts.mockResolvedValue([receipt('own')]);
    const result = await runReport({
      tenantId: 'tenant-1', user, objectName: 'MIS', columns: ['name', 'count'],
      rowGroups: ['date'], groupOptions: { date: { dateBucket: 'day' } },
    });
    expect(result.columnTypes).toMatchObject({ name: 'string', count: 'number', date: 'date' });
    expect(result.groups?.[0].groupValues?.date).toBe('2026-07-01');
  });

  it('hides inaccessible linked objects and fields from report metadata', async () => {
    mocks.definitions.mockResolvedValue([definition('MIS'), definition('FINANCE')]);
    mocks.effectivePermissions.mockResolvedValue([{ name: 'MIS_APPROVAL_REVIEW' }]);
    mocks.fieldPermissions.mockResolvedValue([{ fieldName: 'notes', canRead: false }]);
    const registry = await getReportMetadataRegistry('tenant-1', user);
    const mis = registry.objects.find((object) => object.name === 'MIS');
    expect(mis?.fields.map((field) => field.key)).not.toContain('notes');
    expect(registry.objects.some((object) => object.name === 'FINANCE')).toBe(false);
  });
});
