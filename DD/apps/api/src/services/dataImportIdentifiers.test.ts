import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bulkImportRecords } from './dynamicCrud';
import { importUserRows } from './userImport';

const mocks = vi.hoisted(() => ({
  count: vi.fn(),
  createMany: vi.fn(),
  auditCreateMany: vi.fn(),
  tenant: vi.fn(),
  userCreate: vi.fn(),
  auditCreate: vi.fn(),
}));

vi.mock('@dct-crm/db', () => ({
  prisma: {
    customRecord: { count: mocks.count },
    tenant: { findUnique: mocks.tenant },
    user: { create: mocks.userCreate },
    auditLog: { create: mocks.auditCreate },
    $transaction: (fn: (tx: unknown) => Promise<unknown>) => fn({
      customRecord: { createMany: mocks.createMany },
      auditLog: { createMany: mocks.auditCreateMany },
    }),
  },
}));
vi.mock('./metadata', () => ({
  getObjectDefinition: vi.fn().mockResolvedValue({ id: 'object-1' }),
  getFieldDefinitions: vi.fn().mockResolvedValue([{ name: 'name', isSystemField: false }]),
  applyFieldDefaults: vi.fn((_fields, data) => data),
  validateFieldValue: vi.fn((_field, value) => value ? { valid: true } : { valid: false, error: 'Name is required' }),
  invalidateCache: vi.fn(),
}));
vi.mock('./userPhone', () => ({
  resolveUserPhoneChange: vi.fn(() => ({ ok: true, phone: '9876543210' })),
}));
vi.mock('bcryptjs', () => ({ default: { hash: vi.fn().mockResolvedValue('hash') } }));


beforeEach(() => {
  vi.clearAllMocks();
  mocks.count.mockResolvedValue(0);
  mocks.createMany.mockResolvedValue({ count: 2 });
  mocks.auditCreateMany.mockResolvedValue({ count: 2 });
  mocks.tenant.mockResolvedValue({ country: 'IN' });
  mocks.userCreate.mockResolvedValue({ id: 'user-1' });
  mocks.auditCreate.mockResolvedValue({});
});

describe('import result identifiers', () => {
  it('associates custom record IDs with their original rows and audit logs', async () => {
    const result = await bulkImportRecords('tenant-1', 'Custom', [{ name: 'First' }, { name: '' }, { name: 'Third' }], 'actor-1');
    const saved = mocks.createMany.mock.calls[0][0].data;
    const audit = mocks.auditCreateMany.mock.calls[0][0].data;
    expect(result.rowResults).toEqual([
      { index: 0, status: 'success', id: saved[0].id, action: 'CREATE' },
      { index: 1, status: 'failed', error: 'Name is required', safeToRetry: true },
      { index: 2, status: 'success', id: saved[1].id, action: 'CREATE' },
    ]);
    expect(saved[0].id).not.toBe(saved[1].id);
    expect(audit.map((entry: { objectId: string }) => entry.objectId)).toEqual(saved.map((entry: { id: string }) => entry.id));
  });

  it('propagates database failures instead of reporting them as row validation failures', async () => {
    const failure = new Error('Database connection lost.');
    mocks.createMany.mockRejectedValueOnce(failure);

    await expect(bulkImportRecords('tenant-1', 'Custom', [{ name: 'Valid' }], 'actor-1'))
      .rejects.toBe(failure);
  });

  it('returns the created user ID', async () => {
    const result = await importUserRows({
      tenantId: 'tenant-1',
      actorId: 'actor-1',
      rows: [{ email: 'person@example.test', firstName: 'Test', lastName: 'User', phone: '9876543210' }],
    });
    expect(result.rowResults).toEqual([{ index: 0, status: 'success', id: 'user-1', action: 'CREATE' }]);
  });
});
