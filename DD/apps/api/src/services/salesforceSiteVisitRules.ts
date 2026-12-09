import { Prisma } from '@prisma/client';
import type { Prisma as PrismaTypes } from '@prisma/client';
import type { SiteVisitStatus } from '@prisma/client';
import { prisma } from '@dct-crm/db';

type Db = PrismaTypes.TransactionClient;

export const SITE_VISIT_AWAITED_FEEDBACK =
  "As Site Visit due is past 1hour, it's marked as Awaited SiteVisit";

export interface SiteVisitRuleWrite {
  ruleId: string;
  field: string;
  value: string | boolean | Date | null;
  column?: 'feedback' | 'cancelledAt';
}

export function siteVisitStatusFieldRuleWrites(
  status: SiteVisitStatus | null | undefined,
  changedAt = new Date(),
): SiteVisitRuleWrite[] {
  if (!status) return [];
  return [
    {
      ruleId: 'SITEVISIT.Is_System_Cancelled__c.status-change',
      field: 'Is_System_Cancelled__c',
      value: false,
    },
    ...(status === 'CANCELLED'
      ? [{
          ruleId: 'SITEVISIT.Cancelled_Date__c.status-change',
          field: 'Cancelled_Date__c',
          value: changedAt,
          column: 'cancelledAt' as const,
        }]
      : []),
  ];
}

function customFieldObject(value: Prisma.JsonValue): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function valuesEqual(left: unknown, right: unknown): boolean {
  if (left instanceof Date && right instanceof Date) return left.getTime() === right.getTime();
  return (left ?? null) === (right ?? null);
}

function auditValue(value: SiteVisitRuleWrite['value']): Prisma.InputJsonValue {
  return (value instanceof Date ? value.toISOString() : value ?? null) as Prisma.InputJsonValue;
}

export async function applySalesforceSiteVisitRuleWrites(
  tx: Db,
  params: {
    tenantId: string;
    siteVisitId: string;
    event: string;
    writes: SiteVisitRuleWrite[];
    expectedStatus?: SiteVisitStatus;
  },
): Promise<number> {
  if (params.writes.length === 0) return 0;
  const visit = await tx.siteVisit.findFirst({
    where: {
      id: params.siteVisitId,
      tenantId: params.tenantId,
      ...(params.expectedStatus ? { status: params.expectedStatus } : {}),
    },
    select: { id: true, leadId: true, status: true, scheduledAt: true, customFields: true, feedback: true, cancelledAt: true },
  });
  if (!visit) return 0;

  const current = customFieldObject(visit.customFields);
  const finalWrites = new Map<string, SiteVisitRuleWrite>();
  for (const write of params.writes) finalWrites.set(write.column ?? `sf_${write.field}`, write);

  const customFields: Record<string, unknown> = { ...current };
  const data: PrismaTypes.SiteVisitUpdateManyMutationInput = {};
  const changes: Array<{ write: SiteVisitRuleWrite; key: string; oldValue: unknown }> = [];
  for (const [key, write] of finalWrites) {
    const oldValue = write.column
      ? visit[write.column]
      : current[key];
    if (valuesEqual(oldValue, write.value)) continue;
    if (write.column === 'feedback') data.feedback = write.value as string | null;
    else if (write.column === 'cancelledAt') data.cancelledAt = write.value as Date | null;
    else customFields[key] = write.value;
    changes.push({ write, key, oldValue });
  }
  if (changes.length === 0) return 0;
  if (changes.some(({ write }) => !write.column)) {
    data.customFields = customFields as Prisma.InputJsonObject;
  }

  const updated = await tx.siteVisit.updateMany({
    where: {
      id: visit.id,
      tenantId: params.tenantId,
      status: visit.status,
      scheduledAt: visit.scheduledAt,
      customFields: { equals: current as Prisma.InputJsonValue },
      feedback: visit.feedback,
      cancelledAt: visit.cancelledAt,
    },
    data,
  });
  if (updated.count === 0) return 0;

  for (const { write, key, oldValue } of changes) {
    await tx.auditLog.create({
      data: {
        tenantId: params.tenantId,
        userId: null,
        leadId: visit.leadId,
        action: 'SF_TRIGGER_RULE',
        objectType: 'SiteVisit',
        objectId: visit.id,
        oldValues: { field: key, value: auditValue(oldValue as SiteVisitRuleWrite['value']) },
        newValues: {
          field: key,
          salesforceField: write.field,
          value: auditValue(write.value),
          ruleId: write.ruleId,
          event: params.event,
          actor: 'system',
        } as Prisma.InputJsonObject,
      },
    });
  }
  return changes.length;
}

export async function normalizeAwaitedSiteVisits(tenantId: string, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - 60 * 60 * 1000);
  const dueVisits = await prisma.siteVisit.findMany({
    where: { tenantId, status: 'SCHEDULED', scheduledAt: { lte: cutoff } },
    select: { id: true },
  });
  if (dueVisits.length === 0) return 0;

  return prisma.$transaction(async (tx) => {
    let updatedCount = 0;
    for (const visit of dueVisits) {
      updatedCount += await applySalesforceSiteVisitRuleWrites(tx, {
        tenantId,
        siteVisitId: visit.id,
        event: 'site visit due for more than one hour',
        expectedStatus: 'SCHEDULED',
        writes: [
          {
            ruleId: 'SITEVISIT.Awaited_SiteVisit__c.scheduled-path',
            field: 'Awaited_SiteVisit__c',
            value: true,
          },
          {
            ruleId: 'SITEVISIT.Feedback__c.scheduled-path',
            field: 'Feedback__c',
            value: SITE_VISIT_AWAITED_FEEDBACK,
            column: 'feedback',
          },
          {
            ruleId: 'SITEVISIT.Is_System_Cancelled__c.scheduled-path',
            field: 'Is_System_Cancelled__c',
            value: true,
          },
        ],
      });
    }
    return updatedCount;
  });
}
