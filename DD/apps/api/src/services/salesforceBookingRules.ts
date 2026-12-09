import { BookingStage, Prisma } from '@prisma/client';
import { recalculateFilesAllottedForBooking } from './salesforceUserRules';

type Db = Prisma.TransactionClient;
type RuleValue = string | number | boolean | null;
type BookingRuleWrite =
  | { ruleId: string; field: string; salesforceField: string; value: RuleValue }
  | { ruleId: string; field: string; salesforceField: string; value: BookingStage; column: 'bookingStage' };

export interface SalesforceBookingRule {
  id: string;
  salesforceField: string;
  event: string;
  condition: string;
  value: string;
  sourceRef: string;
}

export const SALESFORCE_BOOKING_RULES = {
  bookingDateTime: {
    id: 'BOOKING.Booking_DateTime__c.create',
    salesforceField: 'Booking_DateTime__c',
    event: 'booking created',
    condition: 'Every Booking insert',
    value: 'Booking.CreatedDate',
    sourceRef: 'flows/Booking_DateTime_Fill.flow-meta.xml',
  },
  siteVisitCompletedDate: {
    id: 'BOOKING.Site_Visit_Completed_Date__c.create',
    salesforceField: 'Site_Visit_Completed_Date__c',
    event: 'booking created',
    condition: 'The Booking has a Lead and Project; a completed Site Visit exists for both',
    value: 'The most recently completed Site Visit date',
    sourceRef: 'triggers/BookingTrigger.trigger:9-42',
  },
  ownerHierarchy: {
    id: 'BOOKING.owner-hierarchy.create',
    salesforceField: 'Owner_s_TL__c, Owner_s_Manager__c',
    event: 'booking created',
    condition: 'The Booking owner has users in parent roles',
    value: 'Closest active parent-role user / highest-level active parent-role user (up to two)',
    sourceRef: 'triggers/BookingTrigger.trigger:44-73; classes/RoleHierarchyHelper.cls:13-58',
  },
  preSalesUser: {
    id: 'BOOKING.Pre_Sales_User__c.create',
    salesforceField: 'Pre_Sales_User__c',
    event: 'booking created',
    condition: 'The Booking has a Lead',
    value: 'Lead.Pre_sales_user__c',
    sourceRef: 'flows/Pre_Sales_User_Fill.flow-meta.xml',
  },
  rejectedPreBookingCancellation: {
    id: 'BOOKING.pre-booking-cancellation.rejected',
    salesforceField: 'Stage__c, Pre_Booking_Cancellation__c',
    event: 'booking cancellation rejected',
    condition: "Booking_Cancellation_Status__c changes to 'Rejected' while Pre_Booking_Cancellation__c is true",
    value: "Stage__c = 'Blocked'; Pre_Booking_Cancellation__c = false",
    sourceRef: 'triggers/BookingTrigger.trigger:133-140',
  },
  calculationSheetDateTime: {
    id: 'BOOKING.Calculation_Sheet_DateTime__c.update',
    salesforceField: 'Calculation_Sheet_DateTime__c',
    event: 'booking updated',
    condition: 'Calculation_Sheet_Shared_in_WhatsApp__c changes to true',
    value: 'NOW()',
    sourceRef: 'flows/WelcomeCall_Google_Review_Calc_TimeSheet.flow-meta.xml',
  },
  googleReviewDateTime: {
    id: 'BOOKING.Google_Review_DateTime__c.update',
    salesforceField: 'Google_Review_DateTime__c',
    event: 'booking updated',
    condition: 'Google_Review_Done__c changes to true',
    value: 'NOW()',
    sourceRef: 'flows/WelcomeCall_Google_Review_Calc_TimeSheet.flow-meta.xml',
  },
  welcomeCallDateTime: {
    id: 'BOOKING.Welcome_Call_DateTime__c.update',
    salesforceField: 'Welcome_Call_DateTime__c',
    event: 'booking updated',
    condition: 'Welcome_Call_Sent__c changes to true',
    value: 'NOW()',
    sourceRef: 'flows/WelcomeCall_Google_Review_Calc_TimeSheet.flow-meta.xml',
  },
} as const satisfies Record<string, SalesforceBookingRule>;

type BookingState = {
  details: Prisma.JsonValue | null;
  bookingStage: BookingStage;
};

function asObject(value: Prisma.JsonValue | null | undefined): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function sameValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

function detailsWrites(
  ruleId: string,
  salesforceField: string,
  fields: string[],
  value: RuleValue,
): BookingRuleWrite[] {
  return fields.map((field) => ({ ruleId, field, salesforceField, value }));
}

export async function applySalesforceBookingRuleWrites(
  tx: Db,
  params: {
    tenantId: string;
    bookingId: string;
    event: string;
    writes: BookingRuleWrite[];
    current?: BookingState;
  },
): Promise<number> {
  if (params.writes.length === 0) return 0;
  const booking = params.current ?? await tx.booking.findFirst({
    where: { id: params.bookingId, tenantId: params.tenantId },
    select: { details: true, bookingStage: true },
  });
  if (!booking) return 0;

  const currentDetails = asObject(booking.details);
  const nextDetails: Record<string, unknown> = { ...currentDetails };
  const nextStage: { value: BookingStage; write: Extract<BookingRuleWrite, { column: 'bookingStage' }>; oldValue: unknown }[] = [];
  const changes: Array<{ write: Exclude<BookingRuleWrite, { column: 'bookingStage' }>; oldValue: unknown }> = [];
  const finalWrites = new Map<string, BookingRuleWrite>();
  for (const write of params.writes) {
    finalWrites.set('column' in write ? write.column : `details.${write.field}`, write);
  }

  for (const write of finalWrites.values()) {
    if ('column' in write && write.column === 'bookingStage') {
      if (!sameValue(booking.bookingStage, write.value)) {
        nextStage.push({ value: write.value, write, oldValue: booking.bookingStage });
      }
      continue;
    }

    const oldValue = currentDetails[write.field];
    if (sameValue(oldValue, write.value)) continue;
    nextDetails[write.field] = write.value;
    changes.push({ write, oldValue });
  }

  if (changes.length === 0 && nextStage.length === 0) return 0;
  const data: Prisma.BookingUpdateInput = {};
  if (changes.length > 0) data.details = nextDetails as Prisma.InputJsonObject;
  if (nextStage.length > 0) data.bookingStage = nextStage[nextStage.length - 1].value;
  await tx.booking.update({ where: { id: params.bookingId }, data });
  if (nextStage.length > 0) {
    // Flow Active_Booking_Count_for_CRM_User: stage changed -> recalculate the owner's files allotted
    await recalculateFilesAllottedForBooking(tx, { tenantId: params.tenantId, bookingId: params.bookingId, event: `booking stage changed to ${data.bookingStage}` });
  }

  for (const { write, oldValue } of changes) {
    await tx.auditLog.create({
      data: {
        tenantId: params.tenantId,
        userId: null,
        action: 'SF_TRIGGER_RULE',
        objectType: 'Booking',
        objectId: params.bookingId,
        oldValues: { field: `details.${write.field}`, value: (oldValue ?? null) as Prisma.InputJsonValue },
        newValues: {
          field: `details.${write.field}`,
          salesforceField: write.salesforceField,
          value: write.value as Prisma.InputJsonValue,
          ruleId: write.ruleId,
          event: params.event,
          actor: 'system',
        } as Prisma.InputJsonObject,
      },
    });
  }
  for (const { value, write, oldValue } of nextStage) {
    await tx.auditLog.create({
      data: {
        tenantId: params.tenantId,
        userId: null,
        action: 'SF_TRIGGER_RULE',
        objectType: 'Booking',
        objectId: params.bookingId,
        oldValues: { field: 'bookingStage', value: oldValue as Prisma.InputJsonValue },
        newValues: {
          field: 'bookingStage',
          salesforceField: write.salesforceField,
          value,
          ruleId: write.ruleId,
          event: params.event,
          actor: 'system',
        } as Prisma.InputJsonObject,
      },
    });
  }
  return changes.length + nextStage.length;
}

async function getOwnerHierarchy(
  tx: Db,
  tenantId: string,
  ownerId: string,
): Promise<{ teamLeadId: string | null; managerId: string | null }> {
  const owner = await tx.user.findFirst({
    where: { id: ownerId, tenantId },
    select: { roleId: true },
  });
  if (!owner?.roleId) return { teamLeadId: null, managerId: null };

  const parentUsers: Array<{ id: string; level: number }> = [];
  const visitedRoleIds = new Set<string>();
  let roleId: string | null = owner.roleId;
  while (roleId && parentUsers.length < 2 && !visitedRoleIds.has(roleId)) {
    visitedRoleIds.add(roleId);
    const roleRecord: { parentRoleId: string | null } | null = await tx.role.findFirst({
      where: { id: roleId, tenantId },
      select: { parentRoleId: true },
    });
    roleId = roleRecord?.parentRoleId ?? null;
    if (!roleId) break;

    const level = visitedRoleIds.size;
    const users = await tx.user.findMany({
      where: { tenantId, roleId, isActive: true },
      orderBy: { id: 'asc' },
      take: 2 - parentUsers.length,
      select: { id: true },
    });
    parentUsers.push(...users.map(({ id }) => ({ id, level })));
  }

  const closest = parentUsers.reduce<{ id: string; level: number } | null>(
    (selected, current) => !selected || current.level < selected.level ? current : selected,
    null,
  );
  const highest = parentUsers.reduce<{ id: string; level: number } | null>(
    (selected, current) => !selected || current.level > selected.level ? current : selected,
    null,
  );
  return { teamLeadId: closest?.id ?? null, managerId: highest?.id ?? null };
}

export async function applySalesforceBookingCreateRules(
  tx: Db,
  params: {
    tenantId: string;
    bookingId: string;
    leadId: string;
    projectId: string;
    createdById: string;
    ownerId: string | null;
    createdAt: Date;
    leadCustomFields: Prisma.JsonValue | null;
  },
): Promise<number> {
  const bookingDate = params.createdAt.toISOString();
  const leadFields = asObject(params.leadCustomFields);
  const preSalesUserId = typeof leadFields.sf_Pre_sales_user__c === 'string' ? leadFields.sf_Pre_sales_user__c : null;
  const writes: BookingRuleWrite[] = [
    ...detailsWrites(
      SALESFORCE_BOOKING_RULES.bookingDateTime.id,
      SALESFORCE_BOOKING_RULES.bookingDateTime.salesforceField,
      ['Booking_DateTime__c'],
      bookingDate,
    ),
    ...detailsWrites(
      SALESFORCE_BOOKING_RULES.preSalesUser.id,
      SALESFORCE_BOOKING_RULES.preSalesUser.salesforceField,
      ['Pre_Sales_User__c'],
      preSalesUserId,
    ),
  ];

  const completedVisit = await tx.siteVisit.findFirst({
    where: {
      tenantId: params.tenantId,
      leadId: params.leadId,
      projectId: params.projectId,
      status: 'COMPLETED',
    },
    orderBy: { completedAt: 'desc' },
    select: { completedAt: true },
  });
  if (completedVisit) {
    const completedAt = completedVisit.completedAt?.toISOString() ?? null;
    writes.push(...detailsWrites(
      SALESFORCE_BOOKING_RULES.siteVisitCompletedDate.id,
      SALESFORCE_BOOKING_RULES.siteVisitCompletedDate.salesforceField,
      ['siteVisitCompletedDate', 'Site_Visit_Completed_Date__c'],
      completedAt,
    ));
  }

  const ownerHierarchy = await getOwnerHierarchy(tx, params.tenantId, params.ownerId ?? params.createdById);
  writes.push(
    ...detailsWrites(
      SALESFORCE_BOOKING_RULES.ownerHierarchy.id,
      'Owner_s_TL__c',
      ['bookingSalesTl', 'Owner_s_TL__c'],
      ownerHierarchy.teamLeadId,
    ),
    ...detailsWrites(
      SALESFORCE_BOOKING_RULES.ownerHierarchy.id,
      'Owner_s_Manager__c',
      ['bookingFlsManager', 'Owner_s_Manager__c'],
      ownerHierarchy.managerId,
    ),
  );

  return applySalesforceBookingRuleWrites(tx, {
    tenantId: params.tenantId,
    bookingId: params.bookingId,
    event: SALESFORCE_BOOKING_RULES.bookingDateTime.event,
    current: { details: {}, bookingStage: BookingStage.NEW_BOOKING },
    writes,
  });
}

export function bookingDetailFlowRuleWrites(
  previous: Record<string, unknown>,
  changed: Record<string, unknown>,
  now: Date,
): BookingRuleWrite[] {
  const timestamp = now.toISOString();
  const flagRules = [
    {
      rule: SALESFORCE_BOOKING_RULES.calculationSheetDateTime,
      flags: ['calculationSheetSharedInWhatsapp', 'Calculation_Sheet_Shared_in_WhatsApp__c'],
      fields: ['calculationSheetDateTime', 'Calculation_Sheet_DateTime__c'],
    },
    {
      rule: SALESFORCE_BOOKING_RULES.googleReviewDateTime,
      flags: ['googleReviewDone', 'Google_Review_Done__c'],
      fields: ['googleReviewDateTime', 'Google_Review_DateTime__c'],
    },
    {
      rule: SALESFORCE_BOOKING_RULES.welcomeCallDateTime,
      flags: ['welcomeCallSent', 'Welcome_Call_Sent__c'],
      fields: ['welcomeCallDateTime', 'Welcome_Call_DateTime__c'],
    },
  ];

  return flagRules.flatMap(({ rule, flags, fields }) => {
    const flagChangedToTrue = flags.some((field) => changed[field] === true && previous[field] !== true);
    return flagChangedToTrue
      ? detailsWrites(rule.id, rule.salesforceField, fields, timestamp)
      : [];
  });
}

export function bookingCancellationRejectionRuleWrites(details: Prisma.JsonValue | null): BookingRuleWrite[] {
  const current = asObject(details);
  if (current.preBookingCancellation !== true && current.Pre_Booking_Cancellation__c !== true) return [];
  return [
    { ruleId: SALESFORCE_BOOKING_RULES.rejectedPreBookingCancellation.id, field: 'bookingStage', salesforceField: 'Stage__c', value: BookingStage.BLOCKED, column: 'bookingStage' },
    ...detailsWrites(
      SALESFORCE_BOOKING_RULES.rejectedPreBookingCancellation.id,
      'Stage__c',
      ['Stage__c'],
      'Blocked',
    ),
    ...detailsWrites(
      SALESFORCE_BOOKING_RULES.rejectedPreBookingCancellation.id,
      'Pre_Booking_Cancellation__c',
      ['preBookingCancellation', 'Pre_Booking_Cancellation__c'],
      false,
    ),
  ];
}
