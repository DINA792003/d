import type { Prisma } from '@prisma/client';
import { resolveOwnersTlAndManager } from './salesforceFollowUpRules';
import { applySalesforceRuleWrites, type RuleWrite } from './salesforceLeadRules';

type Db = Prisma.TransactionClient;

/**
 * Salesforce Call_Detail__c automation (CallDetail_Trigger -> CallDetailTriggerHandler) reproduced in the CRM.
 * Approved CallDetail Phase 3 (2026-12-02): call owner, Owner's TL / Manager, Inbound Call Type, Called Back,
 * and the 15 Lead fields written from call details.
 *
 * Value mapping (approved): Salesforce Call_Type__c 'Inbound Call' / 'Outbound Call' = CRM callType INBOUND / OUTBOUND;
 * Status__c 'ANSWER' (inbound) and 'Call Complete' (outbound) = CRM COMPLETED / Completed / Ended;
 * BUSY / CANCEL / NOANSWER = BUSY / CANCELLED / NO_ANSWER; 'EXECUTIVE BUSY' has no CRM value;
 * owner profile 'Pre Sales' / 'Sales' = CRM profile 'Presales' (or 'Pre Sales') / 'Sales'.
 *
 * The CRM writes an inbound call once, already finished, while Salesforce inserts it and the provider then
 * updates it. The before/after-update rules therefore also run when the CRM creates an inbound call.
 */
export const SALESFORCE_CALL_DETAIL_RULES = {
  inboundOwner: { id: 'CALLDETAIL.OwnerId.inbound-phone-match', sourceRef: 'classes/CallDetailTriggerHandler.cls:7-9,50-51 (before insert)' },
  adminOwner: { id: 'CALLDETAIL.OwnerId.admin-fallback', sourceRef: 'classes/CallDetailTriggerHandler.cls:5,54-55 (before insert)' },
  ownerHierarchy: { id: 'CALLDETAIL.owner-tl-manager', sourceRef: 'classes/CallDetailTriggerHandler.cls:11-45 (before insert, outbound), 63-91 (before update, inbound) + RoleHierarchyHelper.cls' },
  inboundCallType: { id: 'CALLDETAIL.Inbound_Call_Type__c', sourceRef: 'classes/CallDetailTriggerHandler.cls:98-112 (before update)' },
  calledBack: { id: 'CALLDETAIL.Is_Called_Back__c', sourceRef: 'classes/CallDetailTriggerHandler.cls:130-133,160-166 (after update)' },
  leadCallCounts: { id: 'LEAD.call-detail-counts', sourceRef: 'classes/CallDetailTriggerHandler.cls:249-305 (handleAfterInsert)' },
  leadCallTat: { id: 'LEAD.call-detail-tat', sourceRef: 'classes/CallDetailTriggerHandler.cls:314-506 (callDetailsTAT, called at 147 after update and 265 after insert)' },
} as const;

export const INBOUND_CALL_TYPE_CALL_BACK = 'Call-back Call';
export const INBOUND_CALL_TYPE_FRESH = 'Fresh Call';

const ANSWERED_STATUSES = ['COMPLETED', 'Completed', 'Ended', 'ANSWER', 'Call Complete'];
const MISSED_STATUSES = ['BUSY', 'CANCELLED', 'NO_ANSWER', 'CANCEL', 'NOANSWER'];
const EXECUTIVE_BUSY = 'EXECUTIVE BUSY';

export const isInbound = (callType?: string | null) => (callType || '').toUpperCase() === 'INBOUND' || callType === 'Inbound Call';
export const isOutbound = (callType?: string | null) => (callType || '').toUpperCase() === 'OUTBOUND' || callType === 'Outbound Call';
export const isAnsweredStatus = (status?: string | null) => ANSWERED_STATUSES.includes(status || '');
export const isMissedStatus = (status?: string | null) => MISSED_STATUSES.includes(status || '');

function profileIs(profileName: string | null | undefined, salesforceName: 'Pre Sales' | 'Sales'): boolean {
  const name = (profileName || '').trim().toLowerCase();
  return salesforceName === 'Sales' ? name === 'sales' : name === 'pre sales' || name === 'presales';
}

async function logCallDetailRule(
  tx: Db,
  params: { tenantId: string; callDetailId: string; leadId?: string | null; ruleId: string; event: string; oldValues: Record<string, unknown>; newValues: Record<string, unknown> },
) {
  await tx.auditLog.create({
    data: {
      tenantId: params.tenantId,
      userId: null,
      leadId: params.leadId || undefined,
      action: 'SF_TRIGGER_RULE',
      objectType: 'CallDetail',
      objectId: params.callDetailId,
      oldValues: params.oldValues as Prisma.InputJsonObject,
      newValues: { ...params.newValues, ruleId: params.ruleId, event: params.event, actor: 'system' } as Prisma.InputJsonObject,
    },
  });
}

/**
 * CallDetailTriggerHandler.handleBeforeInsert: values to add to a CallDetail being created.
 * Outbound with callFrom -> Owner's TL / Manager from the owner's role hierarchy.
 * Inbound with callTo -> owner = active user whose phone equals callTo (exact match, as in Salesforce).
 * Owner still empty -> first active user with profile 'System Administrator'.
 */
export async function callDetailInsertData(
  tx: Db,
  call: { tenantId: string; callType: string; callFrom?: string | null; callTo?: string | null; ownerId?: string | null },
): Promise<{ ownerId?: string; ownersTlId?: string | null; ownersManagerId?: string | null; ruleIds: string[] }> {
  const data: { ownerId?: string; ownersTlId?: string | null; ownersManagerId?: string | null; ruleIds: string[] } = { ruleIds: [] };
  let ownerId = call.ownerId ?? null;
  if (isOutbound(call.callType) && call.callFrom) {
    if (ownerId) {
      Object.assign(data, await resolveOwnersTlAndManager(tx, call.tenantId, ownerId));
    } else {
      // Salesforce passes a null OwnerId to RoleHierarchyHelper, which then finds no role: both stay null
      Object.assign(data, { ownersTlId: null, ownersManagerId: null });
    }
    data.ruleIds.push(SALESFORCE_CALL_DETAIL_RULES.ownerHierarchy.id);
  } else if (isInbound(call.callType) && call.callTo) {
    const user = await tx.user.findFirst({
      where: { tenantId: call.tenantId, isActive: true, phone: call.callTo },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    ownerId = user?.id ?? null;
    if (ownerId) {
      data.ownerId = ownerId;
      data.ruleIds.push(SALESFORCE_CALL_DETAIL_RULES.inboundOwner.id);
    }
  }
  if (!ownerId) {
    const admin = await tx.user.findFirst({
      where: { tenantId: call.tenantId, isActive: true, profile: { name: 'System Administrator' } },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    if (admin) {
      data.ownerId = admin.id;
      data.ruleIds.push(SALESFORCE_CALL_DETAIL_RULES.adminOwner.id);
    }
  }
  return data;
}

/**
 * CallDetailTriggerHandler.handleBeforeUpdate: inbound call with a Lead and no Inbound Call Type yet ->
 * Owner's TL / Manager and Inbound Call Type ('Call-back Call' if the Lead has any outbound call, else 'Fresh Call').
 */
export async function callDetailUpdateData(
  tx: Db,
  call: { id?: string; tenantId: string; callType: string; leadId?: string | null; ownerId?: string | null; inboundCallType?: string | null },
): Promise<{ ownersTlId?: string | null; ownersManagerId?: string | null; inboundCallType?: string }> {
  if (!isInbound(call.callType) || !call.leadId || call.inboundCallType) return {};
  const hierarchy = call.ownerId
    ? await resolveOwnersTlAndManager(tx, call.tenantId, call.ownerId)
    : { ownersTlId: null, ownersManagerId: null };
  const outbound = await tx.callDetail.count({
    where: { tenantId: call.tenantId, leadId: call.leadId, callType: { in: ['OUTBOUND', 'Outbound Call'] } },
  });
  return { ...hierarchy, inboundCallType: outbound > 0 ? INBOUND_CALL_TYPE_CALL_BACK : INBOUND_CALL_TYPE_FRESH };
}

/** Record the insert / update values above for one saved call (history only). */
export async function logCallDetailFieldRules(
  tx: Db,
  params: { tenantId: string; callDetailId: string; leadId?: string | null; event: string; values: Record<string, unknown>; ruleIds?: string[] },
): Promise<void> {
  const fields = Object.entries(params.values).filter(([key]) => key !== 'ruleIds');
  if (!fields.length) return;
  await logCallDetailRule(tx, {
    tenantId: params.tenantId,
    callDetailId: params.callDetailId,
    leadId: params.leadId,
    ruleId: (params.ruleIds && params.ruleIds.join(',')) || ('inboundCallType' in params.values ? SALESFORCE_CALL_DETAIL_RULES.inboundCallType.id : SALESFORCE_CALL_DETAIL_RULES.ownerHierarchy.id),
    event: params.event,
    oldValues: Object.fromEntries(fields.map(([key]) => [key, null])),
    newValues: Object.fromEntries(fields),
  });
}

/**
 * CallDetailTriggerHandler.handleAfterUpdate (Is_Called_Back__c): when a Lead's call is an answered inbound call,
 * or an outbound call whose status is not 'EXECUTIVE BUSY', every call of that Lead with status BUSY / CANCELLED /
 * NO_ANSWER and isCalledBack = false is marked called back.
 */
export async function markCalledBackCalls(
  tx: Db,
  call: { tenantId: string; leadId?: string | null; callType: string; status?: string | null },
): Promise<number> {
  if (!call.leadId) return 0;
  const qualifies = (isInbound(call.callType) && isAnsweredStatus(call.status))
    || (isOutbound(call.callType) && call.status !== EXECUTIVE_BUSY);
  if (!qualifies) return 0;
  const missed = await tx.callDetail.findMany({
    where: { tenantId: call.tenantId, leadId: call.leadId, isCalledBack: false, status: { in: MISSED_STATUSES } },
    select: { id: true },
  });
  for (const row of missed) {
    await tx.callDetail.update({ where: { id: row.id }, data: { isCalledBack: true } });
    await logCallDetailRule(tx, {
      tenantId: call.tenantId, callDetailId: row.id, leadId: call.leadId,
      ruleId: SALESFORCE_CALL_DETAIL_RULES.calledBack.id, event: 'call detail updated (call-back)',
      oldValues: { isCalledBack: false }, newValues: { isCalledBack: true },
    });
  }
  return missed.length;
}

const minutesBetween = (later: Date, earlier: Date) => Math.trunc((later.getTime() - earlier.getTime()) / (1000 * 60));
const asDate = (value: unknown) => (typeof value === 'string' || value instanceof Date ? new Date(value) : null);

/**
 * CallDetailTriggerHandler.handleAfterInsert counts (Lead): Call_Detail_Count__c = number of calls of the Lead;
 * Pre_Sales_Call_Count__c / Sales_Call_Count__c = previous value + 1 when the LEAD owner profile is Pre Sales / Sales.
 * Only on call creation.
 */
export async function leadCallCountWrites(tx: Db, tenantId: string, leadId: string): Promise<RuleWrite[]> {
  const lead = await tx.lead.findFirst({
    where: { id: leadId, tenantId },
    select: { customFields: true, owner: { select: { profile: { select: { name: true } } } } },
  });
  if (!lead) return [];
  const fields = (lead.customFields && typeof lead.customFields === 'object' && !Array.isArray(lead.customFields) ? lead.customFields : {}) as Record<string, unknown>;
  const ruleId = SALESFORCE_CALL_DETAIL_RULES.leadCallCounts.id;
  const writes: RuleWrite[] = [{
    ruleId, field: 'Call_Detail_Count__c', value: await tx.callDetail.count({ where: { tenantId, leadId } }),
  }];
  const ownerProfile = lead.owner?.profile?.name;
  if (profileIs(ownerProfile, 'Pre Sales')) {
    writes.push({ ruleId, field: 'Pre_Sales_Call_Count__c', value: (Number(fields.sf_Pre_Sales_Call_Count__c) || 0) + 1 });
  }
  if (profileIs(ownerProfile, 'Sales')) {
    writes.push({ ruleId, field: 'Sales_Call_Count__c', value: (Number(fields.sf_Sales_Call_Count__c) || 0) + 1 });
  }
  return writes;
}

/**
 * CallDetailTriggerHandler.callDetailsTAT (Lead), after insert and after update. Times are the call createdAt
 * (Salesforce CreatedDate); durations are whole minutes. "First" values are only set when blank; last attempt /
 * contacted are overwritten. Pre Sales / Sales split uses the CALL owner's profile.
 */
export async function leadCallTatWrites(tx: Db, tenantId: string, leadId: string): Promise<RuleWrite[]> {
  const lead = await tx.lead.findFirst({ where: { id: leadId, tenantId }, select: { customFields: true, createdAt: true } });
  if (!lead) return [];
  const fields = (lead.customFields && typeof lead.customFields === 'object' && !Array.isArray(lead.customFields) ? lead.customFields : {}) as Record<string, unknown>;
  const outbound = await tx.callDetail.findMany({
    where: { tenantId, leadId, callType: { in: ['OUTBOUND', 'Outbound Call'] } },
    orderBy: { createdAt: 'asc' },
    select: { createdAt: true, status: true, owner: { select: { profile: { select: { name: true } } } } },
  });
  if (!outbound.length) return [];
  const ruleId = SALESFORCE_CALL_DETAIL_RULES.leadCallTat.id;
  const writes: RuleWrite[] = [];
  const answered = outbound.filter((call) => isAnsweredStatus(call.status));

  if (!fields.sf_First_Call_Created__c) {
    writes.push(
      { ruleId, field: 'First_Call_Created__c', value: outbound[0].createdAt.toISOString() },
      { ruleId, field: 'First_Call_Duration__c', value: minutesBetween(outbound[0].createdAt, lead.createdAt) },
    );
  }
  if (!fields.sf_First_Call_Answered__c && answered[0]) {
    writes.push(
      { ruleId, field: 'First_Call_Answered__c', value: answered[0].createdAt.toISOString() },
      { ruleId, field: 'First_Answered_Call_Duration__c', value: minutesBetween(answered[0].createdAt, lead.createdAt) },
    );
  }
  const reopenedAt = fields.sf_Lead_Type__c === 'Re-Opened' ? asDate(fields.sf_Last_Re_Opened_Date__c) : null;
  if (reopenedAt && !Number.isNaN(reopenedAt.getTime())) {
    const afterReopen = outbound.filter((call) => call.createdAt.getTime() >= reopenedAt.getTime());
    const answeredAfterReopen = afterReopen.filter((call) => isAnsweredStatus(call.status));
    if (!fields.sf_First_Call_Reopened_Date__c && afterReopen[0]) {
      writes.push(
        { ruleId, field: 'First_Call_Reopened_Date__c', value: afterReopen[0].createdAt.toISOString() },
        { ruleId, field: 'First_Reopen_Duration__c', value: minutesBetween(afterReopen[0].createdAt, reopenedAt) },
      );
    }
    if (!fields.sf_First_Call_Reopened_Answer_Date__c && answeredAfterReopen[0]) {
      writes.push(
        { ruleId, field: 'First_Call_Reopened_Answer_Date__c', value: answeredAfterReopen[0].createdAt.toISOString() },
        { ruleId, field: 'First_Reopen_Answer_Duration__c', value: minutesBetween(answeredAfterReopen[0].createdAt, reopenedAt) },
      );
    }
  }
  const latest = (rows: typeof outbound) => rows.length ? rows[rows.length - 1].createdAt.toISOString() : null;
  const byProfile = (profile: 'Pre Sales' | 'Sales') => outbound.filter((call) => profileIs(call.owner?.profile?.name, profile));
  const lastPreSales = latest(byProfile('Pre Sales'));
  const lastPreSalesAnswered = latest(byProfile('Pre Sales').filter((call) => isAnsweredStatus(call.status)));
  const lastSales = latest(byProfile('Sales'));
  const lastSalesAnswered = latest(byProfile('Sales').filter((call) => isAnsweredStatus(call.status)));
  if (lastPreSales) writes.push({ ruleId, field: 'pre_sales_last_attempt__c', value: lastPreSales });
  if (lastPreSalesAnswered) writes.push({ ruleId, field: 'pre_sales_last_contacted__c', value: lastPreSalesAnswered });
  if (lastSales) writes.push({ ruleId, field: 'sales_last_attempt__c', value: lastSales });
  if (lastSalesAnswered) writes.push({ ruleId, field: 'sales_last_contacted__c', value: lastSalesAnswered });
  return writes;
}

/**
 * Run the Salesforce after-insert / after-update rules for one saved call: Called Back on other calls, and the
 * Lead count (insert only) and TAT fields.
 */
export async function applyCallDetailAfterSaveRules(
  tx: Db,
  call: { tenantId: string; leadId?: string | null; callType: string; status?: string | null },
  event: 'insert' | 'update',
): Promise<void> {
  if (!call.leadId) return;
  if (event === 'update') await markCalledBackCalls(tx, call);
  const writes = [
    ...(event === 'insert' ? await leadCallCountWrites(tx, call.tenantId, call.leadId) : []),
    ...await leadCallTatWrites(tx, call.tenantId, call.leadId),
  ];
  await applySalesforceRuleWrites(tx, { tenantId: call.tenantId, leadId: call.leadId, event: `call detail ${event}`, writes });
}
