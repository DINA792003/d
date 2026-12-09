import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthRequest } from '../middleware/auth';
import { updateFollowUpRecord } from './followUps';

const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  update: vi.fn(),
  execute: vi.fn(),
  audit: vi.fn(),
  transaction: vi.fn(),
}));
vi.mock('@dct-crm/db', () => ({
  prisma: {
    followUp: { findFirst: mocks.findFirst },
    $transaction: mocks.transaction,
  },
}));
vi.mock('../services/leadEventTagging', () => ({ tagLeadFollowUpEvents: vi.fn() }));
vi.mock('../services/leadNotes', () => ({ appendLeadProcessNote: vi.fn() }));

const req = { tenantId: 'tenant', user: { id: 'user' } } as AuthRequest;

beforeEach(() => {
  vi.resetAllMocks();
  const record = {
    id: 'followup', tenantId: 'tenant', ownerId: 'user', leadId: null, enquiryId: null, bookingId: null,
    title: 'Original', status: 'MISSED', dueDate: new Date('2020-01-01'), isCompleted: false,
    isMissed: true, isSystemCancelled: false, customFields: { retained: 'existing' },
  };
  mocks.findFirst.mockResolvedValue(record);
  mocks.update.mockResolvedValue({ ...record, title: 'Updated', customFields: { retained: 'existing', colour: 'Blue' } });
  mocks.transaction.mockImplementation(async (callback) => callback({
    followUp: { update: mocks.update },
    $executeRaw: mocks.execute,
    auditLog: { create: mocks.audit },
  }));
});

describe('Follow-up custom field persistence', () => {
  it('merges custom values atomically without replacing other values and records the changed names', async () => {
    const result = await updateFollowUpRecord(req, 'followup', { title: 'Updated' }, { colour: 'Blue' });
    expect(result.status).toBe(200);
    const query = mocks.execute.mock.calls[0][0];
    expect(query.text).toContain('"customFields" ||');
    expect(query.values).toContain('{"colour":"Blue"}');
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ title: 'Updated' }) }));
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ newValues: { title: 'Updated', customFieldNames: ['colour'] } }),
    }));
  });
});
