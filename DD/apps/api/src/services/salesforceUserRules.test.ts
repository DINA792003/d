import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  auditFindFirst: vi.fn(),
  auditCreate: vi.fn(),
  memberFindMany: vi.fn(),
  memberUpdate: vi.fn(),
  userUpdate: vi.fn(),
}));

vi.mock('@dct-crm/db', () => ({
  prisma: {
    $transaction: (callback: (tx: unknown) => Promise<unknown>) => callback({
      auditLog: { findFirst: db.auditFindFirst, create: db.auditCreate },
      rRQueueMember: { findMany: db.memberFindMany, update: db.memberUpdate },
      user: { update: db.userUpdate },
    }),
  },
}));
vi.mock('./tenantTimezone', () => ({ getTenantTimezone: vi.fn(async () => 'Asia/Kolkata') }));

import {
  dueShiftOffSchedules,
  FILES_ALLOTTED_ACTIVE_STAGES,
  recalculateFilesAllottedToCrm,
  runShiftEndAvailability,
} from './salesforceUserRules';

// 18:05 in Asia/Kolkata = 12:35 UTC
const at1805Ist = new Date('2026-12-02T12:35:00.000Z');

beforeEach(() => {
  vi.clearAllMocks();
  db.auditFindFirst.mockResolvedValue(null);
  db.memberFindMany.mockResolvedValue([{ id: 'member-1', userId: 'user-1' }]);
});

describe('shift-end availability (scheduled Flows)', () => {
  it('is due shortly after the Flow time in the tenant timezone, and not before or long after', () => {
    expect(dueShiftOffSchedules(at1805Ist, 'Asia/Kolkata').map((s) => s.flow)).toEqual(['Availability_off_at_12_PM']);
    expect(dueShiftOffSchedules(new Date('2026-12-02T12:25:00.000Z'), 'Asia/Kolkata')).toEqual([]); // 17:55
    expect(dueShiftOffSchedules(new Date('2026-12-02T13:25:00.000Z'), 'Asia/Kolkata').map((s) => s.flow))
      .toEqual(['Pre_Sales_Availability_Off_at_6_30_PM']); // 18:55: the 18:00 window has passed
  });

  it('switches off available Pre Sales members on the matching shift once per day and logs it', async () => {
    expect(await runShiftEndAvailability('tenant-1', at1805Ist)).toBe(1);
    expect(db.memberFindMany).toHaveBeenCalledWith({
      where: {
        isAvailable: true,
        shiftTime: '09:00 Am - 06:00 Pm',
        user: { tenantId: 'tenant-1', isActive: true, profile: { name: { in: ['Pre Sales', 'Presales'] } } },
      },
      select: { id: true, userId: true },
    });
    expect(db.memberUpdate).toHaveBeenCalledWith({ where: { id: 'member-1' }, data: { isAvailable: false } });
    expect(db.userUpdate).toHaveBeenCalledWith({ where: { id: 'user-1', tenantId: 'tenant-1' }, data: { workMode: false } });
    expect(db.auditCreate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'SF_TRIGGER_RULE', objectType: 'RRQueueMember' }) }));
    expect(db.auditCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: 'SF_SCHEDULED_FLOW_RUN', objectId: 'Availability_off_at_12_PM', newValues: expect.objectContaining({ runDate: '2026-12-02' }) }),
    }));
  });

  it('does not run twice on the same day', async () => {
    db.auditFindFirst.mockResolvedValue({ id: 'already' });
    expect(await runShiftEndAvailability('tenant-1', at1805Ist)).toBe(0);
    expect(db.memberUpdate).not.toHaveBeenCalled();
  });

  it('switches off CRM users at 20:00 regardless of shift', async () => {
    await runShiftEndAvailability('tenant-1', new Date('2026-12-02T14:31:00.000Z')); // 20:01 IST
    expect(db.memberFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { isAvailable: true, user: { tenantId: 'tenant-1', isActive: true, profile: { name: { in: ['CRM user', 'CRM'] } } } },
    }));
  });
});

describe('files allotted to CRM (Active_Booking_Count_for_CRM_User)', () => {
  function tx(users: Array<{ id: string; filesAllottedToCrm: number }>, count: number) {
    return {
      user: { findMany: vi.fn().mockResolvedValue(users), update: vi.fn() },
      booking: { count: vi.fn().mockResolvedValue(count) },
      auditLog: { create: vi.fn() },
    };
  }

  it('counts active (pre-registration, not cancelled) bookings for CRM-profile owners only', async () => {
    const client = tx([{ id: 'crm-1', filesAllottedToCrm: 1 }], 3);
    expect(await recalculateFilesAllottedToCrm(client as never, { tenantId: 't', userIds: ['crm-1', 'sales-1', null], event: 'e' })).toBe(1);
    expect(client.user.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: { in: ['crm-1', 'sales-1'] }, tenantId: 't', profile: { name: { in: ['CRM user', 'CRM'] } } },
    }));
    expect(client.booking.count).toHaveBeenCalledWith({
      where: { tenantId: 't', ownerId: 'crm-1', bookingStage: { in: [...FILES_ALLOTTED_ACTIVE_STAGES] }, status: { not: 'CANCELLED' } },
    });
    expect(client.user.update).toHaveBeenCalledWith({ where: { id: 'crm-1' }, data: { filesAllottedToCrm: 3 } });
  });

  it('writes nothing when the count is unchanged', async () => {
    const client = tx([{ id: 'crm-1', filesAllottedToCrm: 2 }], 2);
    expect(await recalculateFilesAllottedToCrm(client as never, { tenantId: 't', userIds: ['crm-1'], event: 'e' })).toBe(0);
    expect(client.user.update).not.toHaveBeenCalled();
  });
});
