import type { Prisma } from '@prisma/client';
import { canonicalProfileName } from './workflow';

type Db = Prisma.TransactionClient;

// Local copy (not imported from leadEventTagging) so leadEventTagging can depend on this module.
function asCustomFieldObject(value: Prisma.JsonValue | null | undefined): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
type RuleValue = string | number | boolean | null;

/**
 * Salesforce Lead automation reproduced in the CRM.
 *
 * Every rule quotes the Salesforce source it was traced from (sf-analysis/field_value_rules.json).
 * Values are written to Lead.customFields as `sf_<ApiName>`, like the rest of the tag registry.
 * Each value a rule changes is recorded as an AuditLog row with action SF_TRIGGER_RULE.
 */
export interface SalesforceLeadRule {
  id: string;
  salesforceField: string;
  event: string;
  condition: string;
  value: string;
  sourceRef: string;
}

export const SALESFORCE_LEAD_RULES = {
  firstApproachOn: {
    id: 'LEAD.First_Approach_On__c.create',
    salesforceField: 'First_Approach_On__c',
    event: 'lead created',
    condition: "Creator profile is System Administrator / Admin / Pre Sales (CRM 'Presales') or the lead arrives through an external API, and Is_Under_Allocation__c is not true",
    value: 'now',
    sourceRef: 'triggers/SLeadTrigger.trigger:50,61,82',
  },
  sourceAlias: {
    id: 'LEAD.Lead_source__c.alias',
    salesforceField: 'Lead_source__c',
    event: 'lead created',
    condition: "Same creator condition; incoming source equals 'fb' or 'ig' (Apex string == is case-insensitive)",
    value: "'Facebook' / 'Instagram'",
    sourceRef: 'triggers/SLeadTrigger.trigger:51-57',
  },
  allocationFlag: {
    id: 'LEAD.Is_Under_Allocation__c.create',
    salesforceField: 'Is_Under_Allocation__c',
    event: 'lead created',
    condition: "Creator profile is 'Sales'",
    value: 'true',
    sourceRef: 'triggers/SLeadTrigger.trigger:116-121',
  },
  allocationStatus: {
    id: 'LEAD.Lead_Status__c.allocation',
    salesforceField: 'Lead_Status__c',
    event: 'lead created',
    condition: "Creator profile is 'Sales'; or creator qualifies (see First_Approach_On__c) and Is_Under_Allocation__c is already true",
    value: "'Allocation'",
    sourceRef: 'triggers/SLeadTrigger.trigger:61-62,120',
  },
  createAssigned: {
    id: 'LEAD.Lead_Assigned__c.create',
    salesforceField: 'Lead_Assigned__c',
    event: 'lead created',
    condition: "Creator profile is not 'Sales'; or creator qualifies and Is_Under_Allocation__c is already true",
    value: 'true',
    sourceRef: 'triggers/SLeadTrigger.trigger:63,123-125',
  },
  createReassignedBy: {
    id: 'LEAD.Reassigned_By__c.create',
    salesforceField: 'Reassigned_By__c',
    event: 'lead created',
    condition: "Creator profile is not 'Sales'",
    value: 'creating user id',
    sourceRef: 'triggers/SLeadTrigger.trigger:123-126',
  },
  createReassignedDate: {
    id: 'LEAD.Re_assigned_date__c.create',
    salesforceField: 'Re_assigned_date__c',
    event: 'lead created',
    condition: "Creator profile is not 'Sales'",
    value: 'now',
    sourceRef: 'triggers/SLeadTrigger.trigger:123-127',
  },
  secondaryPhoneWithCode: {
    id: 'LEAD.Secondary_Phone_with_Country_Code__c',
    salesforceField: 'Secondary_Phone_with_Country_Code__c',
    event: 'lead created; lead updated when the secondary phone changes and the primary phone did not',
    condition: 'Insert: always. Update: Phone unchanged and Secondary_Phone__c changed (else-if chain)',
    value: "digits of (Secondary_Country_Code__c + Secondary_Phone__c), '' when no phone; on update a 14-digit value starting '9191' drops the first '91'",
    sourceRef: 'triggers/SLeadTrigger.trigger:31-35,44 (insert); 296-310 (update)',
  },
  tertiaryPhoneWithCode: {
    id: 'LEAD.Tertiary_Phone_with_Country_Code__c',
    salesforceField: 'Tertiary_Phone_with_Country_Code__c',
    event: 'lead created; lead updated when the tertiary phone changes and neither primary nor secondary phone did',
    condition: 'Insert: always. Update: Phone and Secondary_Phone__c unchanged, Tertiary_Phone__c changed (else-if chain)',
    value: "digits of (Tertiary_Country_Code__c + Tertiary_Phone__c), '' when no phone; on update a 14-digit value starting '9191' drops the first '91'",
    sourceRef: 'triggers/SLeadTrigger.trigger:37-41,45 (insert); 311-324 (update)',
  },
  dubaiLead: {
    id: 'LEAD.Is_dubai_lead__c.create',
    salesforceField: 'Is_dubai_lead__c',
    event: 'lead created',
    condition: "Is_NRI_Lead__c = true (Flow entry also has 'Phone__c NotEqualTo false', which every text value satisfies)",
    value: 'true',
    sourceRef: "flows/Dubai_Lead_Update.flow-meta.xml element 'Assign_Dubail_Lead_true'",
  },
  abandonedDate: {
    id: 'LEAD.Abandoned_Date__c.status',
    salesforceField: 'Abandoned_Date__c',
    event: 'lead updated',
    condition: "Lead_Status__c changed to 'Abandoned'",
    value: 'now',
    sourceRef: 'triggers/SLeadTrigger.trigger:219-221',
  },
  pullRequestRejected: {
    id: 'LEAD.Lead_Pull_Requested_By__c.rejected',
    salesforceField: 'Lead_Pull_Requested_By__c',
    event: 'lead updated',
    condition: "Lead_Pull_Request_Status__c changed to 'Rejected'",
    value: 'null',
    sourceRef: 'triggers/SLeadTrigger.trigger:203-206',
  },
  pullRequestLevel2Approved: {
    id: 'LEAD.pull-request.level-2-approved',
    salesforceField: 'Lead_Pull_Request_Status__c, Lead_Status__c, Pre_sales_user__c / Recovery_User__c, Lead_Assigned__c, Pushed_On__c, Pushed_By__c, Lead_Transfer_Note__c, IsPushed__c, Reassigned_By__c, Re_assigned_date__c, OwnerId',
    event: 'lead updated after pull-request approval',
    condition: "Lead_Pull_Request_Status__c changed to 'Level 2 Approved' and Lead_Pull_Requested_By__c is set",
    value: "Recovery_User__c = current owner for Recovery statuses, otherwise Pre_sales_user__c = current owner; Lead_Assigned__c = true; Pushed_On__c / Re_assigned_date__c = now; Pushed_By__c / Reassigned_By__c = current owner; Lead_Transfer_Note__c = 'Lead has been pulled by Sales User'; IsPushed__c = true; Lead_Status__c = 'Site Visit Scheduled'; OwnerId = Lead_Pull_Requested_By__c",
    sourceRef: 'triggers/SLeadTrigger.trigger:504-555; approvalProcesses/Lead.Pull_Request_Lead_By_Sales.approvalProcess-meta.xml; workflows/Lead.workflow-meta.xml fieldUpdate Level_2_Approval',
  },
  recoveryPreSales: {
    id: 'LEAD.recovery-pre-sales',
    salesforceField: 'Pre_sales_user__c, Is_Unqualified__c, Lead_Assigned__c, Reassigned_By__c, Re_assigned_date__c, Pushed_On__c, Pushed_By__c, IsPushed__c',
    event: 'lead updated',
    condition: "Lead_Status__c changed to 'Recovery - Pre Sales'",
    value: 'Pre_sales_user__c = previous owner; Is_Unqualified__c = true; Lead_Assigned__c = false; Reassigned_By__c / Pushed_By__c = acting user; Re_assigned_date__c / Pushed_On__c = now; IsPushed__c = true',
    sourceRef: 'triggers/SLeadTrigger.trigger:424-437 (Unqualified_Lost_By__c / Unqualified_Date__c are listed as MISMATCH and left to the existing Move to Recovery route; RecordTypeId needs Lead record types)',
  },
  recoverySales: {
    id: 'LEAD.recovery-sales',
    salesforceField: 'Sales_User__c, Closed_Lost_By__c, Closed_Lost_Date__c, Is_Closed_Lost__c, Lead_Assigned__c, Reassigned_By__c, Re_assigned_date__c, Pushed_On__c, Pushed_By__c, IsPushed__c',
    event: 'lead updated',
    condition: "Lead_Status__c changed to 'Recovery - Sales'",
    value: 'Sales_User__c = previous owner; Closed_Lost_By__c / Reassigned_By__c / Pushed_By__c = acting user; Closed_Lost_Date__c / Re_assigned_date__c / Pushed_On__c = now; Is_Closed_Lost__c = true; Lead_Assigned__c = false; IsPushed__c = true',
    sourceRef: 'triggers/SLeadTrigger.trigger:439-454 (RecordTypeId needs Lead record types)',
  },
  pushToSales: {
    id: 'LEAD.push-to-sales.site-visit-scheduled',
    salesforceField: 'Pre_sales_user__c / Recovery_User__c, Lead_Assigned__c, Pushed_On__c, Pushed_By__c, IsPushed__c',
    event: 'site visit scheduled (lead moved to SVC)',
    condition: "Lead_Status__c changed to 'Site Visit Scheduled' on a Pre Sales or Recovery record-type lead with no Scheduled follow-ups. Approved substitute for the record type: the previous owner's profile (Presales = Pre Sales, Recovery = Recovery).",
    value: 'Pre_sales_user__c (Pre Sales) or Recovery_User__c (Recovery) = previous owner; Lead_Assigned__c = false; Pushed_On__c = now; Pushed_By__c = acting user; IsPushed__c = true; then the SVC round robin stamps Lead_Assigned__c = true, Reassigned_By__c, Re_assigned_date__c',
    sourceRef: 'triggers/SLeadTrigger.trigger:185-193,349-418 (RecordTypeId = Sales needs Lead record types)',
  },
  ratingHot: {
    id: 'LEAD.Rating.site-visit-scheduled',
    salesforceField: 'Rating',
    event: 'lead updated (before save)',
    condition: "Lead_Status__c changed to 'Site Visit Scheduled'",
    value: "'Hot' (CRM Lead.rating = HOT)",
    sourceRef: "flows/Lead_After_Update.flow-meta.xml element 'Assign_Lead_Interest_as_Hot'",
  },
  roundRobinStamps: {
    id: 'LEAD.round-robin-assignment',
    salesforceField: 'Lead_Assigned__c, Reassigned_By__c, Re_assigned_date__c',
    event: 'lead assigned by round robin (Pre Sales / Sales / Recovery / Channel Partner / SVC)',
    condition: 'A round-robin member was found and the owner was set',
    value: 'Lead_Assigned__c = true; Reassigned_By__c = acting user; Re_assigned_date__c = now',
    sourceRef: 'classes/RoundRobinHandler.cls:44-48,71-74,398-401',
  },
  bookedStatus: {
    id: 'LEAD.Lead_Status__c.booked',
    salesforceField: 'Lead_Status__c',
    event: 'booking created',
    condition: 'The Booking has a Lead',
    value: "'Booked'",
    sourceRef: 'triggers/BookingTrigger.trigger:89-90,114-117 -> classes/BookingController.cls:347-362',
  },
  leadRegistered: {
    id: 'LEAD.Is_Lead_Registered__c',
    salesforceField: 'Is_Lead_Registered__c',
    event: 'booking created / stage changed / cancelled',
    condition: "Recalculated for the Booking's Lead",
    value: "true when the Lead has at least one Booking with Stage 'Registration' (CRM bookingStage REGISTERED), else false",
    sourceRef: 'triggers/BookingTrigger.trigger:152-181 (delete), 184-208 (undelete), 290-318 (update)',
  },
  svCompleted: {
    id: 'LEAD.Is_SV_Completed__c',
    salesforceField: 'Is_SV_Completed__c',
    event: 'site visit status changed',
    condition: "Site visit Status__c changed; Completed -> true, any other status -> false",
    value: 'true / false',
    sourceRef: "flows/Is_SV_Completed_Update_in_Lead.flow-meta.xml elements 'Update_is_SV_Completed' / 'Copy_1_of_Update_is_SV_Completed'",
  },
  svScheduleDate: {
    id: 'LEAD.Site_Visit_Schedule_Date__c.site-visit-created',
    salesforceField: 'Site_Visit_Schedule_Date__c',
    event: 'site visit created',
    condition: 'A Site Visit is inserted with a Lead and Date.',
    value: 'The inserted Site Visit Date.',
    sourceRef: 'triggers/SiteVisitTrigger.trigger:360-376',
  },
  svCompletedLeadStatus: {
    id: 'LEAD.Lead_Status__c.site-visit-completed',
    salesforceField: 'Lead_Status__c',
    event: 'site visit status changed to Completed',
    condition: 'A Site Visit changes to Completed and has a Lead.',
    value: "'Site Visit Completed'",
    sourceRef: 'triggers/SiteVisitTrigger.trigger:294-306',
  },
} as const satisfies Record<string, SalesforceLeadRule>;

export interface RuleWrite {
  ruleId: string;
  /** Salesforce API name; stored as customFields.sf_<field> unless `column` is set */
  field: string;
  value: RuleValue;
  /** Native CRM Lead column the Salesforce field maps to */
  column?: 'rating' | 'ownerId';
}

/** Creator profiles that take the SLeadTrigger:50 branch. 'Presales' is the CRM name of Salesforce 'Pre Sales'. */
export const SALESFORCE_ADMIN_BRANCH_PROFILES = ['System Administrator', 'Admin', 'Presales', 'Pre Sales'];
/** Salesforce routes round-robin stamps only for these lead user types (RoundRobinHandler callers). */
export const SALESFORCE_LEAD_RR_USER_TYPES = ['Pre Sales', 'Sales', 'Recovery', 'Channel Partner', 'SVC'];
/** SV status value Salesforce compares against in Is_SV_Completed_Update_in_Lead */
const SITE_VISIT_COMPLETED = 'COMPLETED';

function sameText(left: unknown, right: string): boolean {
  // Apex String == is case-insensitive
  return typeof left === 'string' && left.trim().toLowerCase() === right.toLowerCase();
}

function isTrue(value: unknown): boolean {
  return value === true || value === 'true';
}

export function creatorTakesAdminBranch(profileName: string | null | undefined, origin?: 'user' | 'external'): boolean {
  if (origin === 'external') return true;
  return SALESFORCE_ADMIN_BRANCH_PROFILES.some((name) => sameText(profileName, name));
}

/** SLeadTrigger:55-58: 'fb' -> 'Facebook', 'ig' -> 'Instagram' for the admin/API branch. */
export function salesforceSourceAlias(source: string, takesAdminBranch: boolean): string {
  if (!takesAdminBranch) return source;
  if (sameText(source, 'fb')) return 'Facebook';
  if (sameText(source, 'ig')) return 'Instagram';
  return source;
}

/** digits of code + phone, as SLeadTrigger builds Secondary/Tertiary_Phone_with_Country_Code__c */
export function phoneWithCountryCode(
  phone: string | null | undefined,
  countryCode: string | null | undefined,
  options: { stripDoubleIndia?: boolean } = {},
): string {
  if (!phone) return '';
  // The CRM keeps phones in E.164; Salesforce concatenated code + national number. Avoid doubling the code.
  const code = (countryCode || '').replace(/\D/g, '');
  const digits = phone.replace(/\D/g, '');
  let cleaned = phone.trim().startsWith('+') || (code && digits.startsWith(code) && digits.length > 10)
    ? digits
    : `${code}${digits}`;
  if (options.stripDoubleIndia && cleaned.length === 14 && cleaned.startsWith('9191')) cleaned = cleaned.substring(2);
  return cleaned;
}

export interface LeadCreateRuleInput {
  customFields: Prisma.JsonValue | null | undefined;
  creatorId: string;
  creatorProfileName?: string | null;
  origin?: 'user' | 'external';
  secondaryPhone?: string | null;
  secondaryCountryCode?: string | null;
  tertiaryPhone?: string | null;
  tertiaryCountryCode?: string | null;
  now: Date;
}

/** SLeadTrigger before insert + Dubai_Lead_Update flow. */
export function leadCreateRuleWrites(input: LeadCreateRuleInput): RuleWrite[] {
  const fields = asCustomFieldObject(input.customFields);
  const writes: RuleWrite[] = [];
  const now = input.now.toISOString();
  const r = SALESFORCE_LEAD_RULES;
  const adminBranch = creatorTakesAdminBranch(input.creatorProfileName, input.origin);
  const salesCreator = sameText(input.creatorProfileName, 'Sales');
  const underAllocation = isTrue(fields.sf_Is_Under_Allocation__c);

  writes.push(
    { ruleId: r.secondaryPhoneWithCode.id, field: 'Secondary_Phone_with_Country_Code__c', value: phoneWithCountryCode(input.secondaryPhone, input.secondaryCountryCode) },
    { ruleId: r.tertiaryPhoneWithCode.id, field: 'Tertiary_Phone_with_Country_Code__c', value: phoneWithCountryCode(input.tertiaryPhone, input.tertiaryCountryCode) },
  );
  if (adminBranch) {
    if (underAllocation) {
      writes.push(
        { ruleId: r.allocationStatus.id, field: 'Lead_Status__c', value: 'Allocation' },
        { ruleId: r.createAssigned.id, field: 'Lead_Assigned__c', value: true },
      );
    } else {
      writes.push({ ruleId: r.firstApproachOn.id, field: 'First_Approach_On__c', value: now });
    }
  }
  if (salesCreator) {
    writes.push(
      { ruleId: r.allocationFlag.id, field: 'Is_Under_Allocation__c', value: true },
      { ruleId: r.allocationStatus.id, field: 'Lead_Status__c', value: 'Allocation' },
    );
  } else {
    writes.push(
      { ruleId: r.createAssigned.id, field: 'Lead_Assigned__c', value: true },
      { ruleId: r.createReassignedBy.id, field: 'Reassigned_By__c', value: input.creatorId },
      { ruleId: r.createReassignedDate.id, field: 'Re_assigned_date__c', value: now },
    );
  }
  if (isTrue(fields.sf_Is_NRI_Lead__c)) {
    writes.push({ ruleId: r.dubaiLead.id, field: 'Is_dubai_lead__c', value: true });
  }
  return writes;
}

export interface LeadSnapshot {
  customFields: Prisma.JsonValue | null | undefined;
  ownerId?: string | null;
  phone?: string | null;
  secondaryPhone?: string | null;
  secondaryCountryCode?: string | null;
  tertiaryPhone?: string | null;
  tertiaryCountryCode?: string | null;
}

function changedTo(previous: Record<string, unknown>, next: Record<string, unknown>, key: string, value: string): boolean {
  return !sameText(previous[key], value) && sameText(next[key], value);
}

/** SLeadTrigger before update + Lead_After_Update flow, given the record before and after the change. */
export function leadUpdateRuleWrites(
  previous: LeadSnapshot,
  next: LeadSnapshot,
  context: { actorId: string; now: Date },
): RuleWrite[] {
  const before = asCustomFieldObject(previous.customFields);
  const after = asCustomFieldObject(next.customFields);
  const now = context.now.toISOString();
  const r = SALESFORCE_LEAD_RULES;
  const writes: RuleWrite[] = [];

  if (changedTo(before, after, 'sf_Lead_Pull_Request_Status__c', 'Rejected')) {
    writes.push({ ruleId: r.pullRequestRejected.id, field: 'Lead_Pull_Requested_By__c', value: null });
  }
  if (changedTo(before, after, 'sf_Lead_Pull_Request_Status__c', 'Level 2 Approved')) {
    const submitterId = typeof before.sf_Lead_Pull_Requested_By__c === 'string'
      ? before.sf_Lead_Pull_Requested_By__c
      : null;
    if (submitterId) {
      const recoveryStatus = [
        'Recovery - Pre Sales',
        'Recovery - Sales',
        'Recovery Followup',
      ].includes(typeof before.sf_Lead_Status__c === 'string' ? before.sf_Lead_Status__c : '');
      writes.push(
        { ruleId: r.pullRequestLevel2Approved.id, field: recoveryStatus ? 'Recovery_User__c' : 'Pre_sales_user__c', value: previous.ownerId ?? null },
        { ruleId: r.pullRequestLevel2Approved.id, field: 'Lead_Assigned__c', value: true },
        { ruleId: r.pullRequestLevel2Approved.id, field: 'Pushed_On__c', value: now },
        { ruleId: r.pullRequestLevel2Approved.id, field: 'Pushed_By__c', value: previous.ownerId ?? null },
        { ruleId: r.pullRequestLevel2Approved.id, field: 'Lead_Transfer_Note__c', value: 'Lead has been pulled by Sales User' },
        { ruleId: r.pullRequestLevel2Approved.id, field: 'IsPushed__c', value: true },
        { ruleId: r.pullRequestLevel2Approved.id, field: 'Reassigned_By__c', value: previous.ownerId ?? null },
        { ruleId: r.pullRequestLevel2Approved.id, field: 'Re_assigned_date__c', value: now },
        { ruleId: r.pullRequestLevel2Approved.id, field: 'Lead_Status__c', value: 'Site Visit Scheduled' },
        { ruleId: r.pullRequestLevel2Approved.id, field: 'OwnerId', value: submitterId, column: 'ownerId' },
      );
    }
  }
  if (changedTo(before, after, 'sf_Lead_Status__c', 'Abandoned')) {
    writes.push({ ruleId: r.abandonedDate.id, field: 'Abandoned_Date__c', value: now });
  }
  const pushStamps = (ruleId: string): RuleWrite[] => [
    { ruleId, field: 'Lead_Assigned__c', value: false },
    { ruleId, field: 'Reassigned_By__c', value: context.actorId },
    { ruleId, field: 'Re_assigned_date__c', value: now },
    { ruleId, field: 'Pushed_On__c', value: now },
    { ruleId, field: 'Pushed_By__c', value: context.actorId },
    { ruleId, field: 'IsPushed__c', value: true },
  ];
  if (changedTo(before, after, 'sf_Lead_Status__c', 'Recovery - Pre Sales')) {
    writes.push(
      { ruleId: r.recoveryPreSales.id, field: 'Pre_sales_user__c', value: previous.ownerId ?? null },
      { ruleId: r.recoveryPreSales.id, field: 'Is_Unqualified__c', value: true },
      ...pushStamps(r.recoveryPreSales.id),
    );
  }
  if (changedTo(before, after, 'sf_Lead_Status__c', 'Recovery - Sales')) {
    writes.push(
      { ruleId: r.recoverySales.id, field: 'Sales_User__c', value: previous.ownerId ?? null },
      { ruleId: r.recoverySales.id, field: 'Closed_Lost_By__c', value: context.actorId },
      { ruleId: r.recoverySales.id, field: 'Closed_Lost_Date__c', value: now },
      { ruleId: r.recoverySales.id, field: 'Is_Closed_Lost__c', value: true },
      ...pushStamps(r.recoverySales.id),
    );
  }
  // SLeadTrigger:280-324 is an if / else if / else if chain: only the first changed phone is recomputed.
  // Phone_with_Country_Code__c (first branch) has no CRM field, but the branch still blocks the others.
  const phoneChanged = (previous.phone ?? null) !== (next.phone ?? null);
  const secondaryChanged = (previous.secondaryPhone ?? null) !== (next.secondaryPhone ?? null);
  const tertiaryChanged = (previous.tertiaryPhone ?? null) !== (next.tertiaryPhone ?? null);
  if (!phoneChanged && secondaryChanged) {
    writes.push({
      ruleId: r.secondaryPhoneWithCode.id,
      field: 'Secondary_Phone_with_Country_Code__c',
      value: phoneWithCountryCode(next.secondaryPhone, next.secondaryCountryCode, { stripDoubleIndia: true }),
    });
  } else if (!phoneChanged && !secondaryChanged && tertiaryChanged) {
    writes.push({
      ruleId: r.tertiaryPhoneWithCode.id,
      field: 'Tertiary_Phone_with_Country_Code__c',
      value: phoneWithCountryCode(next.tertiaryPhone, next.tertiaryCountryCode, { stripDoubleIndia: true }),
    });
  }
  if (changedTo(before, after, 'sf_Lead_Status__c', 'Site Visit Scheduled')) {
    writes.push({ ruleId: r.ratingHot.id, field: 'Rating', value: 'HOT', column: 'rating' });
  }
  return writes;
}

export function roundRobinRuleWrites(userType: string, context: { actorId: string; now: Date }): RuleWrite[] {
  if (!SALESFORCE_LEAD_RR_USER_TYPES.includes(userType)) return [];
  const ruleId = SALESFORCE_LEAD_RULES.roundRobinStamps.id;
  return [
    { ruleId, field: 'Lead_Assigned__c', value: true },
    { ruleId, field: 'Reassigned_By__c', value: context.actorId },
    { ruleId, field: 'Re_assigned_date__c', value: context.now.toISOString() },
  ];
}

/**
 * Push to Sales when a site visit is scheduled (SLeadTrigger.trigger:185-193 collects the lead, :349-418 stamps it
 * when it has no Scheduled follow-ups, then RoundRobinHandler.assignLead(..., 'SVC')). The CRM has no Lead record
 * types; approved substitute: previous owner profile Presales = 'Pre Sales' record type, Recovery = 'Recovery'.
 * Returns no writes for any other owner or when a Scheduled follow-up exists.
 */
export function isPushToSalesOwnerProfile(profileName: string | null | undefined): boolean {
  const profile = canonicalProfileName(profileName || '');
  return profile === 'Presales' || profile === 'Recovery';
}

export function siteVisitPushRuleWrites(params: {
  previousOwnerId: string | null;
  previousOwnerProfile: string | null;
  hasScheduledFollowUps: boolean;
  actorId: string;
  now: Date;
}): RuleWrite[] {
  if (params.hasScheduledFollowUps) return [];
  const profile = canonicalProfileName(params.previousOwnerProfile || '');
  const ownerField = profile === 'Presales' ? 'Pre_sales_user__c' : profile === 'Recovery' ? 'Recovery_User__c' : null;
  if (!ownerField) return [];
  const ruleId = SALESFORCE_LEAD_RULES.pushToSales.id;
  const now = params.now.toISOString();
  return [
    { ruleId, field: ownerField, value: params.previousOwnerId },
    { ruleId, field: 'Lead_Assigned__c', value: false },
    { ruleId, field: 'Pushed_On__c', value: now },
    { ruleId, field: 'Pushed_By__c', value: params.actorId },
    { ruleId, field: 'IsPushed__c', value: true },
  ];
}

export function siteVisitStatusRuleWrites(newStatus: string | null | undefined): RuleWrite[] {
  if (!newStatus) return [];
  const writes: RuleWrite[] = [
    { ruleId: SALESFORCE_LEAD_RULES.svCompleted.id, field: 'Is_SV_Completed__c', value: newStatus === SITE_VISIT_COMPLETED },
  ];
  if (newStatus !== 'SCHEDULED') {
    writes.push({
      ruleId: SALESFORCE_LEAD_RULES.svScheduleDate.id,
      field: 'Site_Visit_Schedule_Date__c',
      value: null,
    });
  }
  if (newStatus === SITE_VISIT_COMPLETED) {
    writes.push({
      ruleId: SALESFORCE_LEAD_RULES.svCompletedLeadStatus.id,
      field: 'Lead_Status__c',
      value: 'Site Visit Completed',
    });
  }
  return writes;
}

export function siteVisitCreatedRuleWrites(scheduledAt: Date): RuleWrite[] {
  return [{
    ruleId: SALESFORCE_LEAD_RULES.svScheduleDate.id,
    field: 'Site_Visit_Schedule_Date__c',
    value: scheduledAt.toISOString(),
  }];
}

function sameValue(left: unknown, right: unknown): boolean {
  return (left ?? null) === (right ?? null);
}

/**
 * Apply rule writes to one Lead inside the caller's transaction: merge into customFields (or the mapped
 * native column), then record one SF_TRIGGER_RULE audit row per value that actually changed.
 * Later writes to the same field win, matching Salesforce's "last assignment wins" inside a trigger.
 */
export async function applySalesforceRuleWrites(
  tx: Db,
  params: { tenantId: string; leadId: string; event: string; writes: RuleWrite[] },
): Promise<number> {
  if (params.writes.length === 0) return 0;
  const lead = await tx.lead.findFirst({
    where: { id: params.leadId, tenantId: params.tenantId },
    select: { id: true, customFields: true, rating: true },
  });
  if (!lead) return 0;

  const current = asCustomFieldObject(lead.customFields);
  const finalWrites = new Map<string, RuleWrite>();
  for (const write of params.writes) finalWrites.set(write.column ?? `sf_${write.field}`, write);

  const customFields: Record<string, unknown> = { ...current };
  const data: Record<string, unknown> = {};
  const changes: Array<{ write: RuleWrite; key: string; oldValue: unknown }> = [];
  for (const [key, write] of finalWrites) {
    const oldValue = write.column ? (lead as Record<string, unknown>)[write.column] : current[key];
    if (sameValue(oldValue, write.value)) continue;
    if (write.column) data[write.column] = write.value;
    else customFields[key] = write.value;
    changes.push({ write, key, oldValue });
  }
  if (changes.length === 0) return 0;
  if (changes.some((change) => !change.write.column)) data.customFields = customFields as Prisma.InputJsonObject;

  await tx.lead.update({ where: { id: lead.id }, data });
  for (const { write, key, oldValue } of changes) {
    await tx.auditLog.create({
      data: {
        tenantId: params.tenantId,
        userId: null,
        leadId: lead.id,
        action: 'SF_TRIGGER_RULE',
        objectType: 'Lead',
        objectId: lead.id,
        oldValues: { field: key, value: (oldValue ?? null) as Prisma.InputJsonValue },
        newValues: {
          field: key,
          salesforceField: write.field,
          value: write.value as Prisma.InputJsonValue,
          ruleId: write.ruleId,
          event: params.event,
          actor: 'system',
        } as Prisma.InputJsonObject,
      },
    });
  }
  return changes.length;
}

/** Lead.Is_Lead_Registered__c from the Lead's bookings (BookingTrigger LdCountMap). */
export async function tagLeadBookingRegistration(
  tx: Db,
  params: { tenantId: string; leadId: string; event: string },
): Promise<number> {
  const registered = await tx.booking.count({
    where: { tenantId: params.tenantId, leadId: params.leadId, bookingStage: 'REGISTERED' },
  });
  return applySalesforceRuleWrites(tx, {
    ...params,
    writes: [{ ruleId: SALESFORCE_LEAD_RULES.leadRegistered.id, field: 'Is_Lead_Registered__c', value: registered > 0 }],
  });
}

/** Rebase a customFields object that was built from a stale copy onto the current stored value. */
export function rebaseCustomFields(
  stale: Prisma.JsonValue | null | undefined,
  next: Record<string, unknown>,
  fresh: Prisma.JsonValue | null | undefined,
): Record<string, unknown> {
  const staleObject = asCustomFieldObject(stale);
  const delta = Object.fromEntries(
    Object.entries(next).filter(([key, value]) => JSON.stringify(staleObject[key]) !== JSON.stringify(value)),
  );
  return { ...asCustomFieldObject(fresh), ...delta };
}
