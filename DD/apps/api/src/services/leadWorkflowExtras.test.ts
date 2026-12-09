import { beforeEach, describe, expect, it, vi } from 'vitest';
import { markOverdueFollowUpsMissed, normalizeOverdueFollowUps } from './leadWorkflowExtras';

const database = vi.hoisted(() => ({
  followUpFindMany: vi.fn(),
  followUpUpdateMany: vi.fn(),
  siteVisitFindMany: vi.fn(),
  siteVisitUpdateMany: vi.fn(),
  auditLogCreate: vi.fn(),
  transaction: vi.fn(),
}));

const tagging = vi.hoisted(() => ({
  tagLeadFollowUpEvents: vi.fn(),
  tagLeadSiteVisitEvents: vi.fn(),
}));

const followUpRules = vi.hoisted(() => ({
  markAwaitedFollowUps: vi.fn(),
  logFollowUpStatusChangeRules: vi.fn(),
  AWAITED_DELAY_MS: 10 * 60 * 1000,
}));

vi.mock('@dct-crm/db', () => ({
  prisma: {
    followUp: { findMany: database.followUpFindMany },
    siteVisit: { findMany: database.siteVisitFindMany },
    $transaction: database.transaction,
  },
}));

vi.mock('./leadEventTagging', () => tagging);
vi.mock('./salesforceFollowUpRules', () => followUpRules);
vi.mock('./workflow', () => ({ canTransitionStatus: vi.fn(() => true) }));

let transactionClient: Record<string, unknown>;

describe('overdue follow-up and Site Visit normalization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    transactionClient = {
        followUp: { findMany: database.followUpFindMany, updateMany: database.followUpUpdateMany },
        siteVisit: { updateMany: database.siteVisitUpdateMany },
        auditLog: { create: database.auditLogCreate },
    };
    database.transaction.mockImplementation((callback: (tx: unknown) => Promise<unknown>) =>
      callback(transactionClient),
    );
    database.followUpFindMany.mockResolvedValue([]);
    database.siteVisitFindMany.mockResolvedValue([]);
    database.followUpUpdateMany.mockResolvedValue({ count: 1 });
    database.siteVisitUpdateMany.mockResolvedValue({ count: 1 });
    followUpRules.markAwaitedFollowUps.mockResolvedValue(0);
  });

  it('runs the Awaited rule before checking for missed follow-ups', async () => {
    await normalizeOverdueFollowUps('tenant-1');

    expect(followUpRules.markAwaitedFollowUps).toHaveBeenCalledWith(transactionClient, 'tenant-1', expect.any(Date));
    expect(followUpRules.markAwaitedFollowUps.mock.invocationCallOrder[0])
      .toBeLessThan(database.followUpFindMany.mock.invocationCallOrder[0]);
    expect(database.followUpUpdateMany).not.toHaveBeenCalled();
    expect(database.auditLogCreate).not.toHaveBeenCalled();
  });

  it('marks still-scheduled follow-ups missed after ten minutes, including already-awaited and unlinked records', async () => {
    const now = new Date('2026-12-03T16:34:00.000Z');
    const cutoff = new Date('2026-12-03T16:24:00.000Z');
    database.followUpFindMany.mockResolvedValue([
      { id: 'awaited', leadId: 'lead-1', isMissed: false, missedAt: null, isSystemCancelled: true },
      { id: 'unlinked', leadId: null, isMissed: false, missedAt: null, isSystemCancelled: false },
    ]);

    const marked = await markOverdueFollowUpsMissed(transactionClient as never, 'tenant-1', now);

    expect(marked).toBe(2);
    expect(database.followUpFindMany).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-1', status: 'SCHEDULED', isCompleted: false, dueDate: { lte: cutoff } },
      select: { id: true, leadId: true, isMissed: true, missedAt: true, isSystemCancelled: true },
    });
    expect(database.followUpUpdateMany).toHaveBeenCalledWith({
      where: { id: 'awaited', tenantId: 'tenant-1', status: 'SCHEDULED', isCompleted: false, dueDate: { lte: cutoff } },
      data: { status: 'MISSED', isMissed: true, missedAt: now, isSystemCancelled: false },
    });
    expect(database.auditLogCreate).toHaveBeenCalledTimes(2);
    expect(database.auditLogCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        action: 'FOLLOW_UP_MISSED',
        objectId: 'awaited',
        newValues: expect.objectContaining({ status: 'MISSED' }),
      }),
    }));
    expect(tagging.tagLeadFollowUpEvents).toHaveBeenCalledWith(transactionClient, 'tenant-1', ['lead-1']);
  });

  it('does not log or retag a follow-up that was completed or rescheduled during the job', async () => {
    database.followUpFindMany.mockResolvedValue([
      { id: 'changed', leadId: 'lead-1', isMissed: false, missedAt: null, isSystemCancelled: false },
    ]);
    database.followUpUpdateMany.mockResolvedValue({ count: 0 });

    expect(await markOverdueFollowUpsMissed(transactionClient as never, 'tenant-1', new Date())).toBe(0);
    expect(database.auditLogCreate).not.toHaveBeenCalled();
    expect(tagging.tagLeadFollowUpEvents).not.toHaveBeenCalled();
  });
});
