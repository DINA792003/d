import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  normalizeAwaitedSiteVisits,
  SITE_VISIT_AWAITED_FEEDBACK,
  siteVisitStatusFieldRuleWrites,
} from './salesforceSiteVisitRules';

const database = vi.hoisted(() => ({
  findMany: vi.fn(),
  findFirst: vi.fn(),
  updateMany: vi.fn(),
  auditCreate: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock('@dct-crm/db', () => ({
  prisma: {
    siteVisit: { findMany: database.findMany },
    $transaction: database.transaction,
  },
}));

const now = new Date('2026-10-17T11:00:00.000Z');
const scheduledAt = new Date('2026-10-17T10:00:00.000Z');

describe('Salesforce Site Visit rules', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    database.findMany.mockResolvedValue([{ id: 'visit-1' }]);
    database.findFirst.mockResolvedValue({
      id: 'visit-1',
      leadId: 'lead-1',
      status: 'SCHEDULED',
      scheduledAt,
      customFields: { sf_Keep__c: 'preserved' },
      feedback: 'old feedback',
      cancelledAt: null,
    });
    database.updateMany.mockResolvedValue({ count: 1 });
    database.auditCreate.mockResolvedValue({});
    database.transaction.mockImplementation((callback: (tx: unknown) => Promise<unknown>) =>
      callback({
        siteVisit: {
          findFirst: database.findFirst,
          updateMany: database.updateMany,
        },
        auditLog: { create: database.auditCreate },
      }),
    );
  });

  it('runs the one-hour scheduled path and preserves unrelated Site Visit fields', async () => {
    const updated = await normalizeAwaitedSiteVisits('tenant-1', now);

    expect(updated).toBe(3);
    expect(database.findMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-1',
        status: 'SCHEDULED',
        scheduledAt: { lte: new Date('2026-10-17T10:00:00.000Z') },
      },
      select: { id: true },
    });
    expect(database.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: 'visit-1',
        tenantId: 'tenant-1',
        status: 'SCHEDULED',
      }),
      data: {
        customFields: {
          sf_Keep__c: 'preserved',
          sf_Awaited_SiteVisit__c: true,
          sf_Is_System_Cancelled__c: true,
        },
        feedback: SITE_VISIT_AWAITED_FEEDBACK,
      },
    }));
    expect(database.auditCreate).toHaveBeenCalledTimes(3);
  });

  it('resets system cancellation for status changes and stamps cancellation time', () => {
    const changedAt = new Date('2026-10-17T12:00:00.000Z');
    expect(siteVisitStatusFieldRuleWrites('CANCELLED', changedAt)).toEqual([
      {
        ruleId: 'SITEVISIT.Is_System_Cancelled__c.status-change',
        field: 'Is_System_Cancelled__c',
        value: false,
      },
      {
        ruleId: 'SITEVISIT.Cancelled_Date__c.status-change',
        field: 'Cancelled_Date__c',
        value: changedAt,
        column: 'cancelledAt',
      },
    ]);
  });

  it('does not open a write transaction when no visit is due yet', async () => {
    database.findMany.mockResolvedValue([]);

    expect(await normalizeAwaitedSiteVisits('tenant-1', now)).toBe(0);
    expect(database.transaction).not.toHaveBeenCalled();
  });
});
