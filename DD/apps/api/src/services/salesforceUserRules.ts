import type { Prisma } from '@prisma/client';
import { prisma } from '@dct-crm/db';
import { getTenantTimezone } from './tenantTimezone';
import { isEligibleRRQueueMember } from './rrQueue';

type Db = Prisma.TransactionClient;

/**
 * Salesforce User automation reproduced in the CRM (approved 2026-12-02).
 *
 * 1. Shift-end availability: five scheduled Flows switch User.Availability__c off daily. In the CRM availability
 *    is stored on the user and copied to round-robin members; the Salesforce shift is stored on the
 *    member as shiftTime (Salesforce User.Shift_Time__c values). Times are the Flows' CronTrigger times
 *    (0 0 15 / 0 0 18 / 0 30 18 / 0 45 23 / 0 0 20) in the tenant timezone.
 * 2. Files allotted: Flow Active_Booking_Count_for_CRM_User keeps User.Files_Allotted_to_CRM__c = number of the
 *    owner's active bookings. Approved stage mapping: Salesforce Booked / Welcome Call / Agreement / NOC (all
 *    before Registration) = CRM NEW_BOOKING, WELCOME_CALL, WELCOME_MAIL_RECEIPT_SENT, PARENT_DOCUMENT_SENT, QUERIES;
 *    Final_NOC_Approval_Status__c blank is always true (no CRM NOC approval); profile 'CRM user' = CRM 'CRM'.
 */
export const SHIFT_TIME_VALUES = ['06:00 Am - 03:00 Pm', '09:00 Am - 06:00 Pm', '09:30 Am - 06:30 Pm', '09:30 Am - 07:00 Pm', '03:00 Pm - 12:00 Am'];

export interface ShiftOffSchedule {
  flow: string;
  time: string; // HH:mm, tenant timezone
  profiles: string[];
  shiftTime: string | null; // null = any shift
  sourceRef: string;
}

export const SHIFT_OFF_SCHEDULES: ShiftOffSchedule[] = [
  { flow: 'Pre_Sales_Availability_Off_at_3_PM', time: '15:00', profiles: ['Pre Sales', 'Presales'], shiftTime: '06:00 Am - 03:00 Pm', sourceRef: "flows/Pre_Sales_Availability_Off_at_3_PM.flow-meta.xml element 'Update_3_PM_Users_Availability_Off' (CronTrigger 0 0 15)" },
  { flow: 'Availability_off_at_12_PM', time: '18:00', profiles: ['Pre Sales', 'Presales'], shiftTime: '09:00 Am - 06:00 Pm', sourceRef: "flows/Availability_off_at_12_PM.flow-meta.xml element 'Update_6_PM_Users_Availability_Off' (CronTrigger 0 0 18)" },
  { flow: 'Pre_Sales_Availability_Off_at_6_30_PM', time: '18:30', profiles: ['Pre Sales', 'Presales'], shiftTime: '09:30 Am - 06:30 Pm', sourceRef: "flows/Pre_Sales_Availability_Off_at_6_30_PM.flow-meta.xml element 'Update_6_30_PM_Users_Availability_Off' (CronTrigger 0 30 18)" },
  { flow: 'Pre_Sales_Availability_at_11_45_PM', time: '23:45', profiles: ['Pre Sales', 'Presales'], shiftTime: '03:00 Pm - 12:00 Am', sourceRef: "flows/Pre_Sales_Availability_at_11_45_PM.flow-meta.xml element 'Update_11_45_PM_Users_Availability_Off' (CronTrigger 0 45 23)" },
  { flow: 'CRM_User_Availability_OFF', time: '20:00', profiles: ['CRM user', 'CRM'], shiftTime: null, sourceRef: "flows/CRM_User_Availability_OFF.flow-meta.xml element 'Update_11_45_PM_Users_Availability_Off' (CronTrigger 0 0 20)" },
];

/** A run that is missed (server down) is caught up only within this window, so a later manual "available" is not undone. */
export const SHIFT_OFF_CATCH_UP_MINUTES = 30;

function localParts(now: Date, timeZone: string): { date: string; minutes: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map((part) => [part.type, part.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

/** Schedules whose time has passed (within the catch-up window) at `now` in the tenant timezone. */
export function dueShiftOffSchedules(now: Date, timeZone: string): Array<ShiftOffSchedule & { runDate: string }> {
  const { date, minutes } = localParts(now, timeZone);
  return SHIFT_OFF_SCHEDULES.filter((schedule) => {
    const [h, m] = schedule.time.split(':').map(Number);
    const offset = minutes - (h * 60 + m);
    return offset >= 0 && offset < SHIFT_OFF_CATCH_UP_MINUTES;
  }).map((schedule) => ({ ...schedule, runDate: date }));
}

/**
 * Salesforce keeps Availability__c on the User: one switch for every round-robin queue the user is in
 * (RoundRobinHandler.cls:244 filters user__r.Availability__c). A change is copied to all memberships of the user.
 */
export async function setUserRRAvailabilityInTransaction(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    userId: string;
    isAvailable: boolean;
    excludeMemberId?: string;
    history?: { userId: string; userName: string };
  },
): Promise<Array<{ id: string; rrQueueId?: string; name?: string }>> {
  await tx.user.update({
    where: { id: params.userId, tenantId: params.tenantId },
    data: { workMode: params.isAvailable },
  });
  const members = await tx.rRQueueMember.findMany({
    where: {
      tenantId: params.tenantId,
      userId: params.userId,
      isAvailable: !params.isAvailable,
      ...(params.excludeMemberId ? { id: { not: params.excludeMemberId } } : {}),
    },
    include: { user: { select: { isActive: true } } },
  });
  for (const member of members) {
    await tx.rRQueueMember.update({ where: { id: member.id }, data: { isAvailable: params.isAvailable } });
    const wasEligible = isEligibleRRQueueMember(member);
    const willBeEligible = isEligibleRRQueueMember({ ...member, isAvailable: params.isAvailable });
    if (member.rrQueueId && wasEligible !== willBeEligible) {
      await tx.rRQueue.update({ where: { id: member.rrQueueId }, data: { noOfUsers: { increment: willBeEligible ? 1 : -1 } } });
    }
    if (params.history && member.rrQueueId) {
      await tx.rRQueueHistory.create({
        data: {
          tenantId: params.tenantId,
          rrQueueId: member.rrQueueId,
          field: `${member.name} - Available`,
          userId: params.history.userId,
          userName: params.history.userName,
          originalValue: member.isAvailable ? 'Yes' : 'No',
          newValue: params.isAvailable ? 'Yes' : 'No',
        },
      });
    }
  }
  return members;
}

/** Run the due shift-end Flows once per day per tenant. Returns the number of members switched off. */
export async function runShiftEndAvailability(tenantId: string, now = new Date()): Promise<number> {
  const due = dueShiftOffSchedules(now, await getTenantTimezone(tenantId));
  let switchedOff = 0;
  for (const schedule of due) {
    switchedOff += await prisma.$transaction(async (tx) => {
      const alreadyRun = await tx.auditLog.findFirst({
        where: { tenantId, action: 'SF_SCHEDULED_FLOW_RUN', objectType: 'Flow', objectId: schedule.flow, newValues: { path: ['runDate'], equals: schedule.runDate } },
        select: { id: true },
      });
      if (alreadyRun) return 0;
      const members = await tx.rRQueueMember.findMany({
        where: {
          isAvailable: true,
          ...(schedule.shiftTime ? { shiftTime: schedule.shiftTime } : {}),
          user: { tenantId, isActive: true, profile: { name: { in: schedule.profiles } } },
        },
        select: { id: true, userId: true },
      });
      // the Flow switches the User off, i.e. every queue membership of that user
      const switched: Array<{ id: string }> = [];
      for (const userId of [...new Set(members.map((member) => member.userId))]) {
        switched.push(...await setUserRRAvailabilityInTransaction(tx, { tenantId, userId, isAvailable: false }));
      }
      for (const member of switched) {
        await tx.auditLog.create({
          data: {
            tenantId,
            userId: null,
            action: 'SF_TRIGGER_RULE',
            objectType: 'RRQueueMember',
            objectId: member.id,
            oldValues: { isAvailable: true },
            newValues: { isAvailable: false, ruleId: `USER.Availability__c.${schedule.flow}`, event: `scheduled ${schedule.time}`, salesforceField: 'Availability__c', actor: 'system' },
          },
        });
      }
      await tx.auditLog.create({
        data: {
          tenantId, userId: null, action: 'SF_SCHEDULED_FLOW_RUN', objectType: 'Flow', objectId: schedule.flow,
          newValues: { runDate: schedule.runDate, time: schedule.time, membersSwitchedOff: switched.length, sourceRef: schedule.sourceRef },
        },
      });
      return switched.length;
    });
  }
  return switchedOff;
}

export const FILES_ALLOTTED_ACTIVE_STAGES = ['NEW_BOOKING', 'WELCOME_CALL', 'WELCOME_MAIL_RECEIPT_SENT', 'PARENT_DOCUMENT_SENT', 'QUERIES'] as const;
const CRM_USER_PROFILES = ['CRM user', 'CRM'];

/**
 * Flow Active_Booking_Count_for_CRM_User: recalculate filesAllottedToCrm for the given booking owners (new owner,
 * and the previous owner when the owner changed). Only users whose profile is CRM are updated, as in Salesforce.
 * Call after a booking stage change or owner change.
 */
export async function recalculateFilesAllottedToCrm(
  tx: Db,
  params: { tenantId: string; userIds: Array<string | null | undefined>; event: string },
): Promise<number> {
  const userIds = [...new Set(params.userIds.filter((id): id is string => Boolean(id)))];
  if (!userIds.length) return 0;
  const users = await tx.user.findMany({
    where: { id: { in: userIds }, tenantId: params.tenantId, profile: { name: { in: CRM_USER_PROFILES } } },
    select: { id: true, filesAllottedToCrm: true },
  });
  let changed = 0;
  for (const user of users) {
    const count = await tx.booking.count({
      where: { tenantId: params.tenantId, ownerId: user.id, bookingStage: { in: [...FILES_ALLOTTED_ACTIVE_STAGES] }, status: { not: 'CANCELLED' } },
    });
    if (count === user.filesAllottedToCrm) continue;
    await tx.user.update({ where: { id: user.id }, data: { filesAllottedToCrm: count } });
    await tx.auditLog.create({
      data: {
        tenantId: params.tenantId,
        userId: null,
        action: 'SF_TRIGGER_RULE',
        objectType: 'User',
        objectId: user.id,
        oldValues: { filesAllottedToCrm: user.filesAllottedToCrm },
        newValues: {
          filesAllottedToCrm: count,
          ruleId: 'USER.Files_Allotted_to_CRM__c',
          salesforceField: 'Files_Allotted_to_CRM__c',
          event: params.event,
          sourceRef: "flows/Active_Booking_Count_for_CRM_User.flow-meta.xml elements 'Update_user_Max_file_size' / 'Copy_1_of_…' / 'Copy_2_of_…'",
          actor: 'system',
        },
      },
    });
    changed += 1;
  }
  return changed;
}

/** Recalculate files allotted for a booking's current owner and, when given, its previous owner. */
export async function recalculateFilesAllottedForBooking(
  tx: Db,
  params: { tenantId: string; bookingId: string; previousOwnerId?: string | null; event: string },
): Promise<number> {
  const booking = await tx.booking.findFirst({ where: { id: params.bookingId, tenantId: params.tenantId }, select: { ownerId: true } });
  return recalculateFilesAllottedToCrm(tx, {
    tenantId: params.tenantId,
    userIds: [booking?.ownerId, params.previousOwnerId],
    event: params.event,
  });
}
