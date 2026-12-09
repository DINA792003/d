import type { Prisma } from '@prisma/client';
import { tagLeadFollowUpEvents } from './leadEventTagging';

type Db = Prisma.TransactionClient;

/**
 * Salesforce Follow_up__c automation reproduced in the CRM (approved FollowUp Phase 3 items 1, 2, 4, 5).
 * Every rule quotes its Salesforce source (sf-analysis/field_value_rules.json, sfObject Follow_up__c).
 * Values a rule changes are recorded as AuditLog rows with action SF_TRIGGER_RULE, objectType FollowUp.
 */
export const SALESFORCE_FOLLOW_UP_RULES = {
  cancelOnRecoveryOrBooked: {
    id: 'FOLLOWUP.cancel-on-recovery-or-booked',
    event: "Lead moved to Recovery ('Recovery - Pre Sales' / 'Recovery - Sales', CRM status LOST) or Booked",
    condition: "Follow-up status is Scheduled",
    value: "status = 'CANCELLED', description = 'Cancelled by System Automation as the lead is moved to Recovery / Booked', isSystemCancelled = false",
    sourceRef: 'triggers/SLeadTrigger.trigger:494-498,605-615 (+ FollowUpTrigger.trigger:77-79 resets Is_System_Cancelled__c on the status change)',
  },
  awaited: {
    id: 'FOLLOWUP.awaited-after-10-minutes',
    event: '10 minutes after the follow-up due time',
    condition: "Follow-up created as Scheduled with a Lead and a due date, and still Scheduled when the path runs",
    value: "awaitedFollowUp = true, comments = 'As follow up due is past 10 Minutes, it's marked as Awaited', isSystemCancelled = true (status stays Scheduled)",
    sourceRef: "flows/Follow_Up_Notification1.flow-meta.xml scheduled path X10_mins_After -> element 'Update_cancelled'",
  },
  resetSystemCancelled: {
    id: 'FOLLOWUP.Is_System_Cancelled__c.status-change',
    event: 'follow-up status changed',
    condition: 'Status differs from the stored status',
    value: 'isSystemCancelled = false',
    sourceRef: 'triggers/FollowUpTrigger.trigger:77-79',
  },
  ownerHierarchy: {
    id: 'FOLLOWUP.owner-tl-manager',
    event: 'follow-up completed',
    condition: "Status changed to Completed",
    value: "ownersTlId = lowest-level and ownersManagerId = highest-level of the first 2 ACTIVE users found walking up the owner's role hierarchy",
    sourceRef: 'triggers/FollowUpTrigger.trigger:43-73 + classes/RoleHierarchyHelper.cls',
  },
} as const;

export const RECOVERY_OR_BOOKED_CANCEL_DESCRIPTION = 'Cancelled by System Automation as the lead is moved to Recovery / Booked';
export const AWAITED_FOLLOW_UP_COMMENT = "As follow up due is past 10 Minutes, it's marked as Awaited";
export const AWAITED_DELAY_MS = 10 * 60 * 1000;
/** Salesforce Lead_Status__c values that cancel scheduled follow-ups (SLeadTrigger:496). */
export const FOLLOW_UP_CANCEL_LEAD_STATUSES = ['Recovery - Pre Sales', 'Recovery - Sales', 'Booked'];

async function logFollowUpRule(
  tx: Db,
  params: { tenantId: string; leadId: string | null; followUpId: string; ruleId: string; event: string; oldValues: Record<string, unknown>; newValues: Record<string, unknown> },
) {
  await tx.auditLog.create({
    data: {
      tenantId: params.tenantId,
      userId: null,
      leadId: params.leadId || undefined,
      action: 'SF_TRIGGER_RULE',
      objectType: 'FollowUp',
      objectId: params.followUpId,
      oldValues: params.oldValues as Prisma.InputJsonObject,
      newValues: { ...params.newValues, ruleId: params.ruleId, event: params.event, actor: 'system' } as Prisma.InputJsonObject,
    },
  });
}

/**
 * Item 1. Cancel the Lead's Scheduled follow-ups when it moves to Recovery or Booked
 * (Salesforce SLeadTrigger after update, lostWinLeads). Returns the number cancelled.
 */
export async function cancelScheduledFollowUpsForRecoveryOrBooked(
  tx: Db,
  params: { tenantId: string; leadId: string; event: string },
): Promise<number> {
  const scheduled = await tx.followUp.findMany({
    where: { tenantId: params.tenantId, leadId: params.leadId, status: 'SCHEDULED' },
    select: { id: true, description: true, isSystemCancelled: true },
  });
  let cancelledCount = 0;
  for (const followUp of scheduled) {
    const updated = await tx.followUp.updateMany({
      where: { id: followUp.id, tenantId: params.tenantId, leadId: params.leadId, status: 'SCHEDULED' },
      data: { status: 'CANCELLED', description: RECOVERY_OR_BOOKED_CANCEL_DESCRIPTION, isSystemCancelled: false },
    });
    if (updated.count === 0) continue;
    cancelledCount += updated.count;
    await logFollowUpRule(tx, {
      tenantId: params.tenantId,
      leadId: params.leadId,
      followUpId: followUp.id,
      ruleId: SALESFORCE_FOLLOW_UP_RULES.cancelOnRecoveryOrBooked.id,
      event: params.event,
      oldValues: { status: 'SCHEDULED', description: followUp.description, isSystemCancelled: followUp.isSystemCancelled },
      newValues: { status: 'CANCELLED', description: RECOVERY_OR_BOOKED_CANCEL_DESCRIPTION, isSystemCancelled: false },
    });
  }
  // FollowUpTrigger after update recalculates the Lead follow-up fields after the status change
  if (cancelledCount > 0) await tagLeadFollowUpEvents(tx, params.tenantId, params.leadId);
  return cancelledCount;
}

/** True when a Lead change is a move to Recovery or Booked, in Salesforce status or CRM status terms. */
export function isMoveToRecoveryOrBooked(
  previous: { status?: string | null; legacyStatus?: unknown },
  next: { status?: string | null; legacyStatus?: unknown },
): boolean {
  const legacyChanged = next.legacyStatus !== previous.legacyStatus
    && typeof next.legacyStatus === 'string'
    && FOLLOW_UP_CANCEL_LEAD_STATUSES.includes(next.legacyStatus);
  const crmChanged = next.status !== previous.status && (next.status === 'LOST' || next.status === 'BOOKED');
  return legacyChanged || crmChanged;
}

/**
 * Item 2. Follow_Up_Notification1 scheduled path: 10 minutes after the due time a follow-up that is still
 * Scheduled is marked Awaited (status stays Scheduled). Salesforce does not recalculate Lead fields here.
 */
export async function markAwaitedFollowUps(tx: Db, tenantId: string, now = new Date()): Promise<number> {
  const due = await tx.followUp.findMany({
    where: {
      tenantId,
      status: 'SCHEDULED',
      isCompleted: false,
      awaitedFollowUp: false,
      leadId: { not: null },
      dueDate: { lte: new Date(now.getTime() - AWAITED_DELAY_MS) },
    },
    select: { id: true, leadId: true, comments: true, isSystemCancelled: true },
  });
  let marked = 0;
  for (const followUp of due) {
    const updated = await tx.followUp.updateMany({
      where: { id: followUp.id, status: 'SCHEDULED', isCompleted: false, awaitedFollowUp: false },
      data: { awaitedFollowUp: true, comments: AWAITED_FOLLOW_UP_COMMENT, isSystemCancelled: true },
    });
    if (updated.count === 0) continue;
    marked += 1;
    await logFollowUpRule(tx, {
      tenantId,
      leadId: followUp.leadId,
      followUpId: followUp.id,
      ruleId: SALESFORCE_FOLLOW_UP_RULES.awaited.id,
      event: '10 minutes after due',
      oldValues: { awaitedFollowUp: false, comments: followUp.comments, isSystemCancelled: followUp.isSystemCancelled },
      newValues: { awaitedFollowUp: true, comments: AWAITED_FOLLOW_UP_COMMENT, isSystemCancelled: true },
    });
  }
  return marked;
}

/**
 * Item 5. RoleHierarchyHelper.getReportingUsersWithLevel(ownerId, 2): walk up the owner's role hierarchy and
 * collect up to 2 ACTIVE users of the parent roles. TL = first user at the lowest level, Manager = first user
 * at the highest level (FollowUpTrigger:52-73 uses strict < / > comparisons). Salesforce's query has no
 * ORDER BY; the CRM takes users of a role in creation order to be deterministic.
 */
export async function resolveOwnersTlAndManager(
  tx: Db,
  tenantId: string,
  ownerId: string,
): Promise<{ ownersTlId: string | null; ownersManagerId: string | null }> {
  const maxUsers = 2;
  const owner = await tx.user.findFirst({ where: { id: ownerId, tenantId }, select: { roleId: true } });
  const found: Array<{ id: string; level: number }> = [];
  let currentRoleId = owner?.roleId ?? null;
  let level = 0;
  const visited = new Set<string>();
  while (currentRoleId && found.length < maxUsers && !visited.has(currentRoleId)) {
    visited.add(currentRoleId);
    const role = await tx.role.findFirst({ where: { id: currentRoleId, tenantId }, select: { parentRoleId: true } });
    if (!role?.parentRoleId) break;
    level += 1;
    const parentUsers = await tx.user.findMany({
      where: { tenantId, roleId: role.parentRoleId, isActive: true },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
      take: maxUsers - found.length,
    });
    for (const user of parentUsers) found.push({ id: user.id, level });
    currentRoleId = role.parentRoleId;
  }
  let tl: { id: string; level: number } | null = null;
  let manager: { id: string; level: number } | null = null;
  for (const user of found) {
    if (!tl || user.level < tl.level) tl = user;
    if (!manager || user.level > manager.level) manager = user;
  }
  return { ownersTlId: tl?.id ?? null, ownersManagerId: manager?.id ?? null };
}

/**
 * Items 4 and 5 for a status change (FollowUpTrigger before update). Returns the extra columns to write
 * together with the status change.
 */
export async function followUpStatusChangeData(
  tx: Db,
  params: { tenantId: string; ownerId: string; previousStatus: string | null | undefined; nextStatus: string | null | undefined },
): Promise<{ isSystemCancelled?: false; ownersTlId?: string | null; ownersManagerId?: string | null }> {
  if (!params.nextStatus || params.nextStatus === params.previousStatus) return {};
  const data: { isSystemCancelled?: false; ownersTlId?: string | null; ownersManagerId?: string | null } = { isSystemCancelled: false };
  if (params.nextStatus === 'COMPLETED') {
    Object.assign(data, await resolveOwnersTlAndManager(tx, params.tenantId, params.ownerId));
  }
  return data;
}

export async function logFollowUpStatusChangeRules(
  tx: Db,
  params: { tenantId: string; leadId: string | null; followUpId: string; previous: { isSystemCancelled: boolean; ownersTlId?: string | null; ownersManagerId?: string | null }; data: Awaited<ReturnType<typeof followUpStatusChangeData>> },
): Promise<void> {
  if (params.data.isSystemCancelled === false && params.previous.isSystemCancelled !== false) {
    await logFollowUpRule(tx, {
      tenantId: params.tenantId, leadId: params.leadId, followUpId: params.followUpId,
      ruleId: SALESFORCE_FOLLOW_UP_RULES.resetSystemCancelled.id, event: 'follow-up status changed',
      oldValues: { isSystemCancelled: params.previous.isSystemCancelled }, newValues: { isSystemCancelled: false },
    });
  }
  if ('ownersTlId' in params.data
    && (params.data.ownersTlId !== (params.previous.ownersTlId ?? null) || params.data.ownersManagerId !== (params.previous.ownersManagerId ?? null))) {
    await logFollowUpRule(tx, {
      tenantId: params.tenantId, leadId: params.leadId, followUpId: params.followUpId,
      ruleId: SALESFORCE_FOLLOW_UP_RULES.ownerHierarchy.id, event: 'follow-up completed',
      oldValues: { ownersTlId: params.previous.ownersTlId ?? null, ownersManagerId: params.previous.ownersManagerId ?? null },
      newValues: { ownersTlId: params.data.ownersTlId ?? null, ownersManagerId: params.data.ownersManagerId ?? null },
    });
  }
}
