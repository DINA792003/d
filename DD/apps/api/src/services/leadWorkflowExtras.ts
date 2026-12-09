import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from '@dct-crm/db';
import { canTransitionStatus } from './workflow';
import { AWAITED_DELAY_MS, logFollowUpStatusChangeRules, markAwaitedFollowUps } from './salesforceFollowUpRules';
import { tagLeadFollowUpEvents } from './leadEventTagging';
import { runShiftEndAvailability } from './salesforceUserRules';

type Db = Prisma.TransactionClient | PrismaClient;

/**
 * First meaningful activity on a NEW lead promotes it to INCOMING.
 * Only runs when the creating profile is allowed NEW→INCOMING by workflow rules.
 * Additional activities on an already-INCOMING lead do nothing.
 * Must be called inside the caller's transaction when one is open.
 */
export async function promoteNewLeadOnFirstActivity(
  db: Db,
  params: {
    tenantId: string;
    leadId: string;
    userId: string;
    profileName?: string | null;
    activityLabel: string;
  },
): Promise<boolean> {
  const profileName = params.profileName || 'Admin';
  if (!canTransitionStatus(profileName, 'NEW', 'INCOMING')) return false;

  const lead = await db.lead.findFirst({
    where: { id: params.leadId, tenantId: params.tenantId },
    select: { id: true, status: true },
  });
  if (!lead || lead.status !== 'NEW') return false;

  await db.lead.update({
    where: { id: lead.id },
    data: { status: 'INCOMING' },
  });

  await db.auditLog.create({
    data: {
      tenantId: params.tenantId,
      userId: params.userId,
      leadId: lead.id,
      action: 'STATUS_CHANGE',
      objectType: 'Lead',
      objectId: lead.id,
      oldValues: { status: 'NEW' },
      newValues: {
        status: 'INCOMING',
        reason: `First activity: ${params.activityLabel}`,
        note: `First activity: ${params.activityLabel}`,
      },
    },
  });

  return true;
}

/** Tenant-safe sequential Site Visit number using existing Sequence infrastructure. */
export async function getNextSiteVisitNumber(
  db: Db,
  tenantId: string,
): Promise<string> {
  const seq = await db.sequence.upsert({
    where: { tenantId_type: { tenantId, type: 'SITE_VISIT' } },
    update: { nextValue: { increment: 1 } },
    create: { tenantId, type: 'SITE_VISIT', nextValue: 1 },
  });
  return `SV${String(seq.nextValue).padStart(6, '0')}`;
}

export async function getNextSiteVisitNumberDefault(tenantId: string): Promise<string> {
  return getNextSiteVisitNumber(prisma, tenantId);
}

export { AUTO_MISSED_REASON, normalizeOverdueSiteVisits } from './siteVisitMissedJob';

/**
 * Apply the Awaited flow and the CRM's missed-follow-up rule after the 10-minute grace period.
 * Runs every minute and when follow-up or lead details load.
 */
export async function normalizeOverdueFollowUps(tenantId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const now = new Date();
    await markAwaitedFollowUps(tx, tenantId, now);
    await markOverdueFollowUpsMissed(tx, tenantId, now);
  });
}

export async function markOverdueFollowUpsMissed(tx: Db, tenantId: string, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - AWAITED_DELAY_MS);
  const due = await tx.followUp.findMany({
    where: { tenantId, status: 'SCHEDULED', isCompleted: false, dueDate: { lte: cutoff } },
    select: { id: true, leadId: true, isMissed: true, missedAt: true, isSystemCancelled: true },
  });
  const affectedLeadIds: string[] = [];
  let marked = 0;
  for (const followUp of due) {
    const updated = await tx.followUp.updateMany({
      where: { id: followUp.id, tenantId, status: 'SCHEDULED', isCompleted: false, dueDate: { lte: cutoff } },
      data: { status: 'MISSED', isMissed: true, missedAt: now, isSystemCancelled: false },
    });
    if (updated.count === 0) continue;
    marked += 1;
    if (followUp.leadId) affectedLeadIds.push(followUp.leadId);
    await logFollowUpStatusChangeRules(tx, {
      tenantId,
      leadId: followUp.leadId,
      followUpId: followUp.id,
      previous: followUp,
      data: { isSystemCancelled: false },
    });
    await tx.auditLog.create({
      data: {
        tenantId,
        leadId: followUp.leadId || undefined,
        action: 'FOLLOW_UP_MISSED',
        objectType: 'FollowUp',
        objectId: followUp.id,
        oldValues: { status: 'SCHEDULED', isMissed: followUp.isMissed, missedAt: followUp.missedAt?.toISOString() ?? null },
        newValues: { status: 'MISSED', isMissed: true, missedAt: now.toISOString(), reason: '10 minutes after scheduled time' },
      },
    });
  }
  if (affectedLeadIds.length > 0) await tagLeadFollowUpEvents(tx, tenantId, affectedLeadIds);
  return marked;
}

export async function normalizeOverdueScheduledItems(): Promise<void> {
  const tenants = await prisma.tenant.findMany({ select: { id: true } });
  for (const tenant of tenants) {
    await normalizeOverdueFollowUps(tenant.id);
    // Salesforce scheduled Flows: switch round-robin availability off at shift end (once per day per Flow)
    await runShiftEndAvailability(tenant.id).catch((error) => {
      console.error('Shift-end availability error:', error instanceof Error ? error.message : error);
    });
  }
}