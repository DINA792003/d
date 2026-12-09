import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AWAITED_DELAY_MS,
  AWAITED_FOLLOW_UP_COMMENT,
  cancelScheduledFollowUpsForRecoveryOrBooked,
  followUpStatusChangeData,
  markAwaitedFollowUps,
  resolveOwnersTlAndManager,
} from './salesforceFollowUpRules';

const database = vi.hoisted(() => ({
  followUpFindMany: vi.fn(),
  followUpUpdateMany: vi.fn(),
  auditLogCreate: vi.fn(),
  userFindFirst: vi.fn(),
  userFindMany: vi.fn(),
  roleFindFirst: vi.fn(),
}));

const tagging = vi.hoisted(() => ({
  tagLeadFollowUpEvents: vi.fn(),
}));

vi.mock('./leadEventTagging', () => tagging);

function transaction() {
  return {
    followUp: { findMany: database.followUpFindMany, updateMany: database.followUpUpdateMany },
    auditLog: { create: database.auditLogCreate },
    user: { findFirst: database.userFindFirst, findMany: database.userFindMany },
    role: { findFirst: database.roleFindFirst },
  } as never;
}

describe('Salesforce follow-up automation rules', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    database.followUpFindMany.mockResolvedValue([]);
    database.followUpUpdateMany.mockResolvedValue({ count: 1 });
    database.auditLogCreate.mockResolvedValue({});
    database.userFindFirst.mockResolvedValue({ roleId: 'owner-role' });
    database.roleFindFirst.mockResolvedValue({ parentRoleId: null });
    database.userFindMany.mockResolvedValue([]);
  });

  it('cancels only still-scheduled follow-ups and logs only successful changes', async () => {
    database.followUpFindMany.mockResolvedValue([
      { id: 'follow-up-1', description: 'Existing note', isSystemCancelled: true },
      { id: 'follow-up-2', description: null, isSystemCancelled: false },
    ]);
    database.followUpUpdateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    const changed = await cancelScheduledFollowUpsForRecoveryOrBooked(transaction(), {
      tenantId: 'tenant-1',
      leadId: 'lead-1',
      event: 'lead moved to Recovery',
    });

    expect(changed).toBe(1);
    expect(database.followUpFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { tenantId: 'tenant-1', leadId: 'lead-1', status: 'SCHEDULED' },
    }));
    expect(database.followUpUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'follow-up-1', tenantId: 'tenant-1', leadId: 'lead-1', status: 'SCHEDULED' },
      data: expect.objectContaining({ status: 'CANCELLED', isSystemCancelled: false }),
    }));
    expect(database.auditLogCreate).toHaveBeenCalledTimes(1);
    expect(tagging.tagLeadFollowUpEvents).toHaveBeenCalledTimes(1);
  });

  it('marks scheduled follow-ups awaited only after the Salesforce 10-minute delay', async () => {
    const now = new Date('2026-12-01T10:30:00.000Z');
    database.followUpFindMany.mockResolvedValue([
      { id: 'follow-up-1', leadId: 'lead-1', comments: null, isSystemCancelled: false },
    ]);

    const changed = await markAwaitedFollowUps(transaction(), 'tenant-1', now);

    expect(changed).toBe(1);
    expect(database.followUpFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        tenantId: 'tenant-1',
        status: 'SCHEDULED',
        dueDate: { lte: new Date(now.getTime() - AWAITED_DELAY_MS) },
      }),
    }));
    expect(database.followUpUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: { awaitedFollowUp: true, comments: AWAITED_FOLLOW_UP_COMMENT, isSystemCancelled: true },
    }));
    expect(database.auditLogCreate).toHaveBeenCalledTimes(1);
  });

  it('does not log a scheduled-path update when the follow-up changed before the job runs', async () => {
    database.followUpFindMany.mockResolvedValue([
      { id: 'follow-up-1', leadId: 'lead-1', comments: null, isSystemCancelled: false },
    ]);
    database.followUpUpdateMany.mockResolvedValue({ count: 0 });

    const changed = await markAwaitedFollowUps(transaction(), 'tenant-1', new Date());

    expect(changed).toBe(0);
    expect(database.auditLogCreate).not.toHaveBeenCalled();
  });

  it('resolves the first two active reporting users by role level on completion', async () => {
    database.roleFindFirst
      .mockResolvedValueOnce({ parentRoleId: 'team-lead-role' })
      .mockResolvedValueOnce({ parentRoleId: 'manager-role' })
      .mockResolvedValueOnce({ parentRoleId: null });
    database.userFindMany
      .mockResolvedValueOnce([{ id: 'team-lead' }])
      .mockResolvedValueOnce([{ id: 'manager' }]);

    const data = await followUpStatusChangeData(transaction(), {
      tenantId: 'tenant-1',
      ownerId: 'owner-1',
      previousStatus: 'SCHEDULED',
      nextStatus: 'COMPLETED',
    });

    expect(data).toEqual({ isSystemCancelled: false, ownersTlId: 'team-lead', ownersManagerId: 'manager' });
    expect(database.userFindMany).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: { tenantId: 'tenant-1', roleId: 'team-lead-role', isActive: true },
    }));
  });

  it('does not apply status-change tags when the status is unchanged', async () => {
    const data = await followUpStatusChangeData(transaction(), {
      tenantId: 'tenant-1',
      ownerId: 'owner-1',
      previousStatus: 'SCHEDULED',
      nextStatus: 'SCHEDULED',
    });

    expect(data).toEqual({});
    expect(database.userFindFirst).not.toHaveBeenCalled();
  });

  it('resolves no hierarchy tags when the owner has no role', async () => {
    database.userFindFirst.mockResolvedValue({ roleId: null });

    await expect(resolveOwnersTlAndManager(transaction(), 'tenant-1', 'owner-1')).resolves.toEqual({
      ownersTlId: null,
      ownersManagerId: null,
    });
    expect(database.roleFindFirst).not.toHaveBeenCalled();
  });
});
