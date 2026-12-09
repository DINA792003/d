import { Prisma } from '@prisma/client';

type Db = Prisma.TransactionClient;
type CancellationStatus = 'Pending' | 'Approved';

export const SALESFORCE_UNIT_RULES = {
  bookingCancellationPending: {
    id: 'UNIT.Unit_Cancellation_Status__c.booking-cancellation-pending',
    field: 'Unit_Cancellation_Status__c',
    value: 'Pending',
    sourceRef: 'flows/Booking_Cancellation_Pending_Status.flow-meta.xml:Update_Unit',
  },
  bookingCancellationApproved: {
    id: 'UNIT.Unit_Cancellation_Status__c.booking-cancellation-approved',
    field: 'Unit_Cancellation_Status__c',
    value: 'Approved',
    sourceRef: 'flows/Booking_Cancellation_Pending_Status.flow-meta.xml:Copy_1_of_Update_Unit',
  },
} as const;

function asObject(value: Prisma.JsonValue | null | undefined): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export async function applySalesforceBookingCancellationUnitRule(
  tx: Db,
  params: {
    tenantId: string;
    unitId: string | null;
    status: CancellationStatus;
    event: string;
  },
): Promise<number> {
  if (!params.unitId) return 0;
  const unit = await tx.unit.findFirst({
    where: { id: params.unitId, tenantId: params.tenantId },
    select: { id: true, customFields: true },
  });
  if (!unit) throw new Error(`Unit ${params.unitId} was not found while applying its Salesforce cancellation rule`);

  const rule = params.status === 'Pending'
    ? SALESFORCE_UNIT_RULES.bookingCancellationPending
    : SALESFORCE_UNIT_RULES.bookingCancellationApproved;
  const current = asObject(unit.customFields);
  const oldValue = current[rule.field];
  if (params.status === 'Approved' && oldValue !== 'Pending') return 0;
  if (oldValue === rule.value) return 0;

  await tx.unit.update({
    where: { id: unit.id },
    data: { customFields: { ...current, [rule.field]: rule.value } as Prisma.InputJsonObject },
  });
  await tx.auditLog.create({
    data: {
      tenantId: params.tenantId,
      userId: null,
      action: 'SF_TRIGGER_RULE',
      objectType: 'Unit',
      objectId: unit.id,
      oldValues: { field: `customFields.${rule.field}`, value: (oldValue ?? null) as Prisma.InputJsonValue },
      newValues: {
        field: `customFields.${rule.field}`,
        salesforceField: rule.field,
        value: rule.value,
        ruleId: rule.id,
        sourceRef: rule.sourceRef,
        event: params.event,
        actor: 'system',
      } as Prisma.InputJsonObject,
    },
  });
  return 1;
}
