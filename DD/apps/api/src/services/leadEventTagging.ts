import { Prisma } from '@prisma/client';
import type { Prisma as PrismaTypes } from '@prisma/client';
import type { JsonValue } from '@dct-crm/shared';
import { applySalesforceRuleWrites, leadUpdateRuleWrites } from './salesforceLeadRules';

type Db = PrismaTypes.TransactionClient;

export const LOST_STATUSES = [
  'Abandoned',
  'Recovery - Pre Sales',
  'Recovery - Sales',
  'Recovery Followup',
] as const;

export function isConfiguredLostStatus(value: unknown): value is (typeof LOST_STATUSES)[number] {
  return typeof value === 'string' && LOST_STATUSES.some((status) => status === value);
}

export function classifyMatchedLeadLifecycle(
  operationalStatus: string,
  configuredStatus: unknown,
): 'Re-Engaged' | 'Re-Opened' {
  return operationalStatus === 'LOST' || isConfiguredLostStatus(configuredStatus)
    ? 'Re-Opened'
    : 'Re-Engaged';
}

export interface LeadTagMapping {
  object: 'Lead' | 'Enquiry' | 'FollowUp' | 'SiteVisit' | 'CallDetail' | 'User';
  salesforceField: string;
  crmField: string;
  source: string;
  events: string[];
  condition: string;
  updateBehavior: string;
  page: string;
  /** 'mismatch' = the CRM sets the field but differs from Salesforce; logic left unchanged until approved */
  status: 'implemented' | 'unresolved' | 'mismatch';
  /** Salesforce source the rule was traced from (sf-analysis/field_value_rules.json) */
  sourceRef?: string;
}

export const FIELD_TAGGING_REGISTRY: LeadTagMapping[] = [
  {
    object: 'Lead',
    salesforceField: 'Lead_Type__c',
    crmField: 'customFields.sf_Lead_Type__c',
    source: 'Processed enquiry lifecycle classification',
    events: ['lead created', 'related enquiry created', 'lead re-opened', 'lead re-engaged'],
    condition: 'Set to one of the configured Fresh, Re-Opened, or Re-Engaged picklist values.',
    updateBehavior: 'Updated for a newly processed enquiry; first and last enquiry history remains on Related Sources.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
  },
  {
    object: 'Lead',
    salesforceField: 'Lead_source__c',
    crmField: 'customFields.sf_Lead_source__c',
    source: 'Current processed Enquiry.source',
    events: ['lead created', 'related enquiry created'],
    condition: 'Updated when an enquiry is successfully processed with a non-empty source.',
    updateBehavior: 'Last-touch source; updated without changing the Lead owner or project relation.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
  },
  {
    object: 'Lead',
    salesforceField: 'Sub_Source__c',
    crmField: 'customFields.sf_Sub_Source__c',
    source: 'Current processed Enquiry.subSource',
    events: ['lead created', 'related enquiry created'],
    condition: 'Updated when an enquiry is successfully processed with a non-empty sub-source.',
    updateBehavior: 'Last-touch sub-source; original Main Lead contact and assignment are preserved.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
  },
  {
    object: 'Lead',
    salesforceField: 'Country_Code__c',
    crmField: 'customFields.sf_Country_Code__c',
    source: 'Lead.countryCode on original Lead creation',
    events: ['lead created'],
    condition: 'Only tagged for a new Main Lead; duplicate-enquiry contact details remain on the Enquiry.',
    updateBehavior: 'Preserved after original creation.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
  },
  {
    object: 'Lead',
    salesforceField: 'Country__c',
    crmField: 'customFields.sf_Country__c',
    source: 'Lead.country on original Lead creation',
    events: ['lead created'],
    condition: 'Only tagged for a new Main Lead.',
    updateBehavior: 'Preserved after original creation.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
  },
  {
    object: 'Lead',
    salesforceField: 'Secondary_Phone__c',
    crmField: 'customFields.sf_Secondary_Phone__c',
    source: 'Enquiry.secondaryPhone on original Lead creation',
    events: ['lead created'],
    condition: 'Only tagged for a new Main Lead; duplicate-enquiry contact details remain on the Enquiry.',
    updateBehavior: 'Preserved after original creation.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
  },
  {
    object: 'Lead',
    salesforceField: 'Secondary_Country_Code__c',
    crmField: 'customFields.sf_Secondary_Country_Code__c',
    source: 'Enquiry.secondaryCountryCode on original Lead creation',
    events: ['lead created'],
    condition: 'Only tagged for a new Main Lead.',
    updateBehavior: 'Preserved after original creation.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
  },
  {
    object: 'Lead',
    salesforceField: 'Tertiary_Phone__c',
    crmField: 'customFields.sf_Tertiary_Phone__c',
    source: 'Enquiry.tertiaryPhone on original Lead creation',
    events: ['lead created'],
    condition: 'Only tagged for a new Main Lead; duplicate-enquiry contact details remain on the Enquiry.',
    updateBehavior: 'Preserved after original creation.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
  },
  {
    object: 'Lead',
    salesforceField: 'Email',
    crmField: 'Lead.email',
    source: 'Lead.email',
    events: ['lead created'],
    condition: 'The CRM standard Lead email field is the destination.',
    updateBehavior: 'Original Main Lead contact value is preserved on duplicate enquiries.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
  },
  {
    object: 'Lead',
    salesforceField: 'Secondary_Email__c',
    crmField: 'customFields.sf_Secondary_Email__c',
    source: 'Enquiry.secondaryEmail on original Lead creation',
    events: ['lead created'],
    condition: 'Only tagged for a new Main Lead.',
    updateBehavior: 'Preserved after original creation.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
  },
  {
    object: 'Lead',
    salesforceField: 'Campaign__c',
    crmField: 'customFields.sf_Campaign__c',
    source: 'Current processed Enquiry.campaignId',
    events: ['lead created', 'related enquiry created'],
    condition: 'Updated when a campaign ID is present.',
    updateBehavior: 'Updated with the incoming campaign ID.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
  },
  {
    object: 'Lead',
    salesforceField: 'Campaign_std__c',
    crmField: 'customFields.sf_Campaign_std__c',
    source: 'Id of the ACTIVE Campaign whose Name or Campaign_ID__c equals Lead.Campaign__c',
    events: ['lead created'],
    condition: 'Before insert, only when Campaign__c is set and Campaign_std__c is blank.',
    updateBehavior: 'Not set: the CRM has no Campaign object to look the Id up in (DEPENDENCY_MISSING).',
    page: 'Lead detail / Lead Information layout',
    status: 'unresolved',
    sourceRef: 'classes/RelatedSourceHandler.cls:150,157,174 (campaignMethod, called from SLeadTrigger:15)',
  },
  {
    object: 'Lead',
    salesforceField: 'Sub_Campaign_ID__c',
    crmField: 'customFields.sf_Sub_Campaign_ID__c',
    source: 'Current processed Enquiry.subCampaignId',
    events: ['lead created', 'related enquiry created'],
    condition: 'Updated when a sub-campaign ID is present.',
    updateBehavior: 'Updated with the incoming sub-campaign ID.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
  },
  {
    object: 'Lead',
    salesforceField: 'Sub_Campaign__c',
    crmField: 'customFields.sf_Sub_Campaign__c',
    source: 'Id of the ACTIVE Sub_Campaign__c whose Name or Sub_Campaign_ID__c equals Lead.Sub_Campaign_ID__c',
    events: ['lead created'],
    condition: 'Before insert, only when Sub_Campaign_ID__c is set and Sub_Campaign__c is blank.',
    updateBehavior: 'Not set: the CRM has no Sub Campaign object (DEPENDENCY_MISSING).',
    page: 'Lead detail / Lead Information layout',
    status: 'unresolved',
    sourceRef: 'classes/RelatedSourceHandler.cls:153,158,181 (campaignMethod, called from SLeadTrigger:15)',
  },
  {
    object: 'Lead',
    salesforceField: 'Allocated_Project__c',
    crmField: 'customFields.sf_Allocated_Project__c',
    source: 'Project associated with the incoming enquiry',
    events: ['lead created', 'related enquiry created'],
    condition: 'Written only when a validated incoming enquiry has a project.',
    updateBehavior: 'Tracks incoming enquiry attribution without changing the Main Lead project relation.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
  },
  {
    object: 'Lead',
    salesforceField: 'Channel_Partner__c',
    crmField: 'customFields.sf_Channel_Partner__c',
    source: 'Incoming duplicate Lead.Channel_Partner__c (lookup to Channel_Partner__c)',
    events: ['lead re-opened'],
    condition: "Only on the Re-Opened branch (Main Lead status Abandoned / Recovery - Pre Sales / Recovery - Sales / Recovery Followup); the value is copied even when null.",
    updateBehavior: 'Salesforce rule traced. Not changed here: buildLeadEnquiryAttributionUpdates already writes Enquiry.channelPartner on every enquiry (reported as MISMATCH) and the CRM has no Channel Partner object (DEPENDENCY_MISSING).',
    page: 'Lead detail / Lead Information layout',
    status: 'unresolved',
    sourceRef: 'classes/RelatedSourceHandler.cls:303,345 (addRelatedSource, after insert via SLeadTrigger:470)',
  },
  {
    object: 'Lead',
    salesforceField: 'Secondary_Country__c',
    crmField: 'customFields.sf_Secondary_Country__c',
    source: 'Country_Code_Mapping__mdt.Label for the code parsed from Secondary_Phone__c',
    events: ['lead created'],
    condition: "Before insert: a '+'-prefixed Secondary_Phone__c is matched against '91' and every CountryCode__c; when Secondary_Phone__c is set and no code was found, the Label for '91' is used.",
    updateBehavior: 'Not set: the 227-record Country_Code_Mapping__mdt table is not in the CRM (DEPENDENCY_MISSING).',
    page: 'Lead detail / Lead Information layout',
    status: 'unresolved',
    sourceRef: 'classes/RelatedSourceHandler.cls:46-74 (checkMobileNumber, called from SLeadTrigger:13)',
  },
  {
    object: 'Lead',
    salesforceField: 'Followup_Count__c',
    crmField: 'customFields.sf_Followup_Count__c',
    source: 'Count of related FollowUp records',
    events: ['follow-up created', 'updated', 'deleted', 'completed', 'reopened', 'reassigned'],
    condition: 'Recalculated for the affected Lead after each persisted FollowUp change.',
    updateBehavior: 'Always recalculated; zero is retained when there are no related records.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
  },
  {
    object: 'Lead',
    salesforceField: 'Next_follow_up_Date__c',
    crmField: 'customFields.sf_Next_follow_up_Date__c',
    source: 'Earliest dueDate among incomplete related FollowUp records',
    events: ['follow-up created', 'updated', 'deleted', 'completed', 'reopened', 'reassigned'],
    condition: 'Incomplete FollowUp records are the CRM equivalent of scheduled FollowUps.',
    updateBehavior: 'Recalculated; cleared when no incomplete FollowUp remains.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
  },
  {
    object: 'Lead',
    salesforceField: 'Lead_Status__c',
    crmField: 'customFields.sf_Lead_Status__c',
    source: 'Follow-up workflow, SiteVisitController, and SiteVisitTrigger',
    events: ['qualifying follow-up scheduled', 'site visit scheduled', 'site visit completed'],
    condition: "Follow-up and schedule actions use their existing CRM transition; a Site Visit status change to Completed writes 'Site Visit Completed'.",
    updateBehavior: 'Writes only on the applicable workflow transition; unrelated Lead status values are preserved.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'triggers/SiteVisitTrigger.trigger:294-306; classes/SiteVisitController.cls:236-239',
  },
  {
    object: 'Lead',
    salesforceField: 'Site_Visit_Schedule_Date__c',
    crmField: 'customFields.sf_Site_Visit_Schedule_Date__c',
    source: 'SiteVisit.scheduledAt',
    events: ['site visit created', 'site visit status changed to anything other than Scheduled'],
    condition: 'After insert, copies the inserted Site Visit Date; after update, clears when Status changes and is not Scheduled.',
    updateBehavior: 'Writes the inserted visit date; status changes do not recalculate from other visits.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'triggers/SiteVisitTrigger.trigger:360-376; classes/SiteVisitTriggerHandler.cls:221-224',
  },
  {
    object: 'Lead',
    salesforceField: 'Next_Site_visit_Date__c',
    crmField: 'customFields.sf_Next_Site_visit_Date__c',
    source: 'Lead re-open automation',
    events: ['lead re-opened'],
    condition: 'Cleared on the Re-Opened branch.',
    updateBehavior: 'Not recalculated from SiteVisit records; cleared when the Lead is re-opened.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'classes/RelatedSourceHandler.cls:352-357',
  },
  {
    object: 'Lead',
    salesforceField: 'Site_visit_Project__c',
    crmField: 'customFields.sf_Site_visit_Project__c',
    source: 'Lead re-open automation and cross-object Salesforce flows',
    events: ['lead re-opened', 'booking / enquiry automation'],
    condition: 'Cleared on the Re-Opened branch; other writes are handled with their source objects.',
    updateBehavior: 'Not set by SiteVisit lifecycle tagging; cleared when the Lead is re-opened.',
    page: 'Lead detail / Lead Information layout',
    status: 'unresolved',
    sourceRef: 'classes/RelatedSourceHandler.cls:352-357; flows/Booking_Credit.flow-meta.xml; flows/Site_visit_credit.flow-meta.xml',
  },
  {
    object: 'Lead',
    salesforceField: 'Site_Visit_Feedback__c',
    crmField: 'customFields.sf_Site_Visit_Feedback__c',
    source: 'Lead re-open automation',
    events: ['lead re-opened'],
    condition: 'Cleared on the Re-Opened branch.',
    updateBehavior: 'Not populated from SiteVisit completion feedback; cleared when the Lead is re-opened.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'classes/RelatedSourceHandler.cls:352-357',
  },
  {
    object: 'Lead',
    salesforceField: 'First_Source_Of_Enquiry__c',
    crmField: 'customFields.sf_First_Source_Of_Enquiry__c',
    source: 'First processed Enquiry.source',
    events: ['lead created', 'related enquiry created'],
    condition: 'Only populated if the first-touch value is blank.',
    updateBehavior: 'First-touch value is preserved.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
  },
  {
    object: 'Lead',
    salesforceField: 'Last_Source_Of_Enquiry__c',
    crmField: 'customFields.sf_Last_Source_Of_Enquiry__c',
    source: 'Current processed Enquiry.source',
    events: ['lead created', 'related enquiry created'],
    condition: 'Updated when an enquiry is successfully processed.',
    updateBehavior: 'Last-touch value is replaced by the current non-empty source.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
  },
  {
    object: 'Lead',
    salesforceField: 'First_Sub_Source__c',
    crmField: 'customFields.sf_First_Sub_Source__c',
    source: 'First processed Enquiry.subSource',
    events: ['lead created', 'related enquiry created'],
    condition: 'Only populated when the incoming sub-source is non-empty and the first-touch value is blank.',
    updateBehavior: 'First-touch value is preserved.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
  },
  {
    object: 'Lead',
    salesforceField: 'Last_Sub_Source__c',
    crmField: 'customFields.sf_Last_Sub_Source__c',
    source: 'Current processed Enquiry.subSource',
    events: ['lead created', 'related enquiry created'],
    condition: 'Updated when an enquiry is successfully processed and contains a sub-source.',
    updateBehavior: 'Last-touch value is replaced when a non-empty sub-source is provided.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
  },
  {
    object: 'Lead',
    salesforceField: 'First_Campaign__c',
    crmField: 'customFields.sf_First_Campaign__c',
    source: 'First processed Enquiry.campaign',
    events: ['lead created', 'related enquiry created'],
    condition: 'Only populated when the incoming campaign is non-empty and the first-touch value is blank.',
    updateBehavior: 'First-touch value is preserved.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
  },
  {
    object: 'Lead',
    salesforceField: 'Last_Campagin__c',
    crmField: 'customFields.sf_Last_Campagin__c',
    source: 'Current processed Enquiry.campaign',
    events: ['lead created', 'related enquiry created'],
    condition: 'Updated when an enquiry is successfully processed and contains a campaign.',
    updateBehavior: 'Last-touch value is replaced when a non-empty campaign is provided.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
  },
  {
    object: 'Lead',
    salesforceField: 'First_Approach_On__c',
    crmField: 'customFields.sf_First_Approach_On__c',
    source: 'Lead creation time',
    events: ['lead created'],
    condition: "Creator profile is System Administrator / Admin / Pre Sales (CRM 'Presales') or the lead arrives through an external API, and Is_Under_Allocation__c is not true.",
    updateBehavior: 'Set once on creation; not changed afterwards.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'triggers/SLeadTrigger.trigger:50,61,82',
  },
  {
    object: 'Lead',
    salesforceField: 'Type_of_lead__c',
    crmField: 'customFields.sf_Type_of_lead__c',
    source: "Constant 'Direct Lead'",
    events: ['lead re-opened'],
    condition: 'Re-Opened branch only (Main Lead status in LOST_STATUSES).',
    updateBehavior: "Set to 'Direct Lead' by buildLeadEnquiryAttributionUpdates isReOpened; not changed on other events.",
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'classes/RelatedSourceHandler.cls:332',
  },
  {
    object: 'Lead',
    salesforceField: 'Last_Re_Engaged_Date__c',
    crmField: 'customFields.sf_Last_Re_Engaged_Date__c',
    source: 'Existing CRM RE_ENGAGED transition timestamp',
    events: ['lead re-engaged'],
    condition: 'Written once for each newly created qualifying re-engagement enquiry.',
    updateBehavior: 'Re-engagement count is incremented in the same transaction; retries that reuse a Related Source do not increment it.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
  },
  {
    object: 'Lead',
    salesforceField: 'Last_Re_Opened_Date__c',
    crmField: 'customFields.sf_Last_Re_Opened_Date__c',
    source: 'A newly processed enquiry matching a Lead with an exact configured lost status',
    events: ['lead re-opened'],
    condition: 'Only written when sf_Lead_Status__c exactly matches LOST_STATUSES.',
    updateBehavior: 'The current operational status is reset to New Enquiry; previous audit and enquiry history is preserved.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
  },
  {
    object: 'Lead',
    salesforceField: 'Lead_source__c',
    crmField: 'customFields.sf_Lead_source__c',
    source: 'Incoming source',
    events: ['lead created'],
    condition: 'Creator takes the admin/API branch and the source is \'fb\' or \'ig\' (case-insensitive).',
    updateBehavior: '\'fb\' -> \'Facebook\', \'ig\' -> \'Instagram\' before First/Last source are copied.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'triggers/SLeadTrigger.trigger:51-58',
  },
  {
    object: 'Lead',
    salesforceField: 'Is_Under_Allocation__c',
    crmField: 'customFields.sf_Is_Under_Allocation__c',
    source: 'Constant true',
    events: ['lead created'],
    condition: 'Creator profile is \'Sales\'.',
    updateBehavior: 'Set once on creation.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'triggers/SLeadTrigger.trigger:116-121',
  },
  {
    object: 'Lead',
    salesforceField: 'Lead_Status__c',
    crmField: 'customFields.sf_Lead_Status__c',
    source: 'Constant \'Allocation\'',
    events: ['lead created'],
    condition: 'Creator profile is \'Sales\', or the creator takes the admin/API branch and Is_Under_Allocation__c is already true.',
    updateBehavior: 'Set on creation.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'triggers/SLeadTrigger.trigger:61-62,120',
  },
  {
    object: 'Lead',
    salesforceField: 'Lead_Status__c',
    crmField: 'customFields.sf_Lead_Status__c',
    source: 'Constant \'Booked\'',
    events: ['booking created'],
    condition: 'Any Booking created for the Lead.',
    updateBehavior: 'Overwrites the current status.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'triggers/BookingTrigger.trigger:89-90,114-117 -> classes/BookingController.cls:347-362',
  },
  {
    object: 'Lead',
    salesforceField: 'Lead_Assigned__c',
    crmField: 'customFields.sf_Lead_Assigned__c',
    source: 'true on creation and round-robin assignment; false on push to Recovery',
    events: ['lead created', 'lead assigned by round robin', 'lead updated'],
    condition: 'Creation: creator profile is not \'Sales\'. Round robin: Pre Sales / Sales / Recovery / Channel Partner / SVC assignment. Recovery: Lead_Status__c changed to \'Recovery - Pre Sales\' or \'Recovery - Sales\'.',
    updateBehavior: 'Overwritten by each event; re-open reset is in the re-open block.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'triggers/SLeadTrigger.trigger:63,125,431,447; classes/RoundRobinHandler.cls:46,72,399',
  },
  {
    object: 'Lead',
    salesforceField: 'Reassigned_By__c',
    crmField: 'customFields.sf_Reassigned_By__c',
    source: 'Acting user id',
    events: ['lead created', 'lead assigned by round robin', 'lead updated'],
    condition: 'Same events as Lead_Assigned__c (not on Recovery-less updates).',
    updateBehavior: 'Overwritten by each event.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'triggers/SLeadTrigger.trigger:126,432,448; classes/RoundRobinHandler.cls:47,73,400',
  },
  {
    object: 'Lead',
    salesforceField: 'Re_assigned_date__c',
    crmField: 'customFields.sf_Re_assigned_date__c',
    source: 'Current time',
    events: ['lead created', 'lead assigned by round robin', 'lead updated'],
    condition: 'Same events as Reassigned_By__c.',
    updateBehavior: 'Overwritten by each event; cleared on re-open.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'triggers/SLeadTrigger.trigger:127,433,449; classes/RoundRobinHandler.cls:48,74,401',
  },
  {
    object: 'Lead',
    salesforceField: 'Secondary_Phone_with_Country_Code__c',
    crmField: 'customFields.sf_Secondary_Phone_with_Country_Code__c',
    source: 'Digits of secondary country code + secondary phone',
    events: ['lead created', 'lead updated'],
    condition: 'Insert: always. Update: only when the secondary phone changed and the primary phone did not (else-if chain).',
    updateBehavior: 'Recalculated; empty string when there is no secondary phone; on update a 14-digit value starting 9191 drops one 91.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'triggers/SLeadTrigger.trigger:31-35,44,296-310',
  },
  {
    object: 'Lead',
    salesforceField: 'Tertiary_Phone_with_Country_Code__c',
    crmField: 'customFields.sf_Tertiary_Phone_with_Country_Code__c',
    source: 'Digits of tertiary country code + tertiary phone',
    events: ['lead created', 'lead updated'],
    condition: 'Insert: always. Update: only when the tertiary phone changed and neither primary nor secondary phone did.',
    updateBehavior: 'Recalculated; empty string when there is no tertiary phone; on update a 14-digit value starting 9191 drops one 91.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'triggers/SLeadTrigger.trigger:37-41,45,311-324',
  },
  {
    object: 'Lead',
    salesforceField: 'Is_dubai_lead__c',
    crmField: 'customFields.sf_Is_dubai_lead__c',
    source: 'Constant true',
    events: ['lead created'],
    condition: 'Is_NRI_Lead__c = true.',
    updateBehavior: 'Set once on creation.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'flows/Dubai_Lead_Update.flow-meta.xml element \'Assign_Dubail_Lead_true\'',
  },
  {
    object: 'Lead',
    salesforceField: 'Abandoned_Date__c',
    crmField: 'customFields.sf_Abandoned_Date__c',
    source: 'Current time',
    events: ['lead updated'],
    condition: 'Lead_Status__c changed to \'Abandoned\'.',
    updateBehavior: 'Overwritten on each change to Abandoned.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'triggers/SLeadTrigger.trigger:219-221',
  },
  {
    object: 'Lead',
    salesforceField: 'Lead_Pull_Requested_By__c',
    crmField: 'customFields.sf_Lead_Pull_Requested_By__c',
    source: 'null',
    events: ['lead updated'],
    condition: 'Lead_Pull_Request_Status__c changed to \'Rejected\'.',
    updateBehavior: 'Cleared.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'triggers/SLeadTrigger.trigger:203-206',
  },
  {
    object: 'Lead',
    salesforceField: 'Lead_Pull_Request_Status__c / Lead_Status__c / Pre_sales_user__c / Recovery_User__c / Lead_Assigned__c / Pushed_On__c / Pushed_By__c / Lead_Transfer_Note__c / IsPushed__c / Reassigned_By__c / Re_assigned_date__c / OwnerId',
    crmField: 'customFields.sf_Lead_Pull_Request_Status__c / sf_Lead_Status__c / sf_Pre_sales_user__c / sf_Recovery_User__c / sf_Lead_Assigned__c / sf_Pushed_On__c / sf_Pushed_By__c / sf_Lead_Transfer_Note__c / sf_IsPushed__c / sf_Reassigned_By__c / sf_Re_assigned_date__c / Lead.ownerId',
    source: 'Salesforce Lead pull-request approval field update and SLeadTrigger after update',
    events: ['lead pull request reaches Level 2 Approved'],
    condition: "Lead_Pull_Request_Status__c changes to 'Level 2 Approved' and Lead_Pull_Requested_By__c is set.",
    updateBehavior: "Sets the requester as owner and stamps the Salesforce pull fields; Recovery statuses use Recovery_User__c, other statuses use Pre_sales_user__c.",
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'triggers/SLeadTrigger.trigger:504-555; approvalProcesses/Lead.Pull_Request_Lead_By_Sales.approvalProcess-meta.xml; workflows/Lead.workflow-meta.xml fieldUpdate Level_2_Approval',
  },
  {
    object: 'Lead',
    salesforceField: 'Pre_sales_user__c',
    crmField: 'customFields.sf_Pre_sales_user__c',
    source: 'Previous Lead owner',
    events: ['lead updated'],
    condition: 'Lead_Status__c changed to \'Recovery - Pre Sales\'.',
    updateBehavior: 'Overwritten; cleared on re-open.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'triggers/SLeadTrigger.trigger:424-425',
  },
  {
    object: 'Lead',
    salesforceField: 'Is_Unqualified__c',
    crmField: 'customFields.sf_Is_Unqualified__c',
    source: 'Constant true',
    events: ['lead updated'],
    condition: 'Lead_Status__c changed to \'Recovery - Pre Sales\'.',
    updateBehavior: 'Set to true.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'triggers/SLeadTrigger.trigger:428',
  },
  {
    object: 'Lead',
    salesforceField: 'Sales_User__c',
    crmField: 'customFields.sf_Sales_User__c',
    source: 'Previous Lead owner',
    events: ['lead updated'],
    condition: 'Lead_Status__c changed to \'Recovery - Sales\'.',
    updateBehavior: 'Overwritten.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'triggers/SLeadTrigger.trigger:439-441',
  },
  {
    object: 'Lead',
    salesforceField: 'Closed_Lost_By__c',
    crmField: 'customFields.sf_Closed_Lost_By__c',
    source: 'Acting user id',
    events: ['lead updated'],
    condition: 'Lead_Status__c changed to \'Recovery - Sales\'.',
    updateBehavior: 'Overwritten.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'triggers/SLeadTrigger.trigger:442',
  },
  {
    object: 'Lead',
    salesforceField: 'Closed_Lost_Date__c',
    crmField: 'customFields.sf_Closed_Lost_Date__c',
    source: 'Current time',
    events: ['lead updated'],
    condition: 'Lead_Status__c changed to \'Recovery - Sales\'.',
    updateBehavior: 'Overwritten.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'triggers/SLeadTrigger.trigger:443',
  },
  {
    object: 'Lead',
    salesforceField: 'Is_Closed_Lost__c',
    crmField: 'customFields.sf_Is_Closed_Lost__c',
    source: 'Constant true',
    events: ['lead updated'],
    condition: 'Lead_Status__c changed to \'Recovery - Sales\'.',
    updateBehavior: 'Set to true.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'triggers/SLeadTrigger.trigger:444',
  },
  {
    object: 'Lead',
    salesforceField: 'Pushed_On__c',
    crmField: 'customFields.sf_Pushed_On__c',
    source: 'Current time',
    events: ['lead updated'],
    condition: 'Lead_Status__c changed to \'Recovery - Pre Sales\' or \'Recovery - Sales\'.',
    updateBehavior: 'Overwritten; cleared on re-open.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'triggers/SLeadTrigger.trigger:434,450',
  },
  {
    object: 'Lead',
    salesforceField: 'Pushed_By__c',
    crmField: 'customFields.sf_Pushed_By__c',
    source: 'Acting user id',
    events: ['lead updated'],
    condition: 'Lead_Status__c changed to \'Recovery - Pre Sales\' or \'Recovery - Sales\'.',
    updateBehavior: 'Overwritten; cleared on re-open.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'triggers/SLeadTrigger.trigger:435,451',
  },
  {
    object: 'Lead',
    salesforceField: 'IsPushed__c',
    crmField: 'customFields.sf_IsPushed__c',
    source: 'Constant true',
    events: ['lead updated'],
    condition: 'Lead_Status__c changed to \'Recovery - Pre Sales\' or \'Recovery - Sales\'.',
    updateBehavior: 'Set to true.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'triggers/SLeadTrigger.trigger:436,452',
  },
  {
    object: 'Lead',
    salesforceField: 'Rating',
    crmField: 'Lead.rating',
    source: 'HOT',
    events: ['lead updated'],
    condition: 'Lead_Status__c changed to \'Site Visit Scheduled\' (lead edit or site-visit scheduling).',
    updateBehavior: 'Overwritten with HOT.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'flows/Lead_After_Update.flow-meta.xml element \'Assign_Lead_Interest_as_Hot\'',
  },
  {
    object: 'Lead',
    salesforceField: 'Is_Lead_Registered__c',
    crmField: 'customFields.sf_Is_Lead_Registered__c',
    source: 'Whether the Lead has a Booking with stage REGISTERED (Salesforce \'Registration\')',
    events: ['booking stage changed to or from REGISTERED'],
    condition: 'Booking stage moves into or out of REGISTERED (registration action, cancellation of a registered booking).',
    updateBehavior: 'Recalculated. Booking delete/undelete do not exist in the CRM.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'triggers/BookingTrigger.trigger:152-208,290-318',
  },
  {
    object: 'Lead',
    salesforceField: 'Is_SV_Completed__c',
    crmField: 'customFields.sf_Is_SV_Completed__c',
    source: 'true when the visit\'s new status is COMPLETED, else false',
    events: ['site visit completed', 'cancelled', 'missed', 'status changed'],
    condition: 'A site visit\'s status changed.',
    updateBehavior: 'Overwritten on every visit status change.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'flows/Is_SV_Completed_Update_in_Lead.flow-meta.xml elements \'Update_is_SV_Completed\' / \'Copy_1_of_Update_is_SV_Completed\'',
  },
  {
    object: 'Lead',
    salesforceField: 'Call_Detail_Count__c / Pre_Sales_Call_Count__c / Sales_Call_Count__c',
    crmField: 'customFields.sf_Call_Detail_Count__c / sf_Pre_Sales_Call_Count__c / sf_Sales_Call_Count__c',
    source: 'Count of the Lead\'s call details; Pre Sales / Sales count = previous value + 1 when the Lead owner profile is Presales / Sales',
    events: ['call detail created'],
    condition: 'Call detail with a Lead is created (manual log, dialpad, inbound telephony).',
    updateBehavior: 'Call_Detail_Count__c recalculated; the profile counts are incremented (salesforceCallDetailRules.leadCallCountWrites).',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'classes/CallDetailTriggerHandler.cls:249-305 (handleAfterInsert)',
  },
  {
    object: 'Lead',
    salesforceField: 'First_Call_Created__c / First_Call_Duration__c / First_Call_Answered__c / First_Answered_Call_Duration__c / First_Call_Reopened_Date__c / First_Reopen_Duration__c / First_Call_Reopened_Answer_Date__c / First_Reopen_Answer_Duration__c',
    crmField: 'customFields.sf_<same API names>',
    source: 'Earliest outbound call (and earliest answered outbound call) of the Lead; durations in whole minutes from Lead creation or Last_Re_Opened_Date__c',
    events: ['call detail created', 'call detail updated'],
    condition: 'Only when the value is blank. Re-opened values only when Lead_Type__c = Re-Opened, counting calls at or after Last_Re_Opened_Date__c. Answered = CRM status COMPLETED / Completed / Ended (Salesforce Call Complete).',
    updateBehavior: 'First-touch (salesforceCallDetailRules.leadCallTatWrites).',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'classes/CallDetailTriggerHandler.cls:314-506 (callDetailsTAT)',
  },
  {
    object: 'Lead',
    salesforceField: 'pre_sales_last_attempt__c / pre_sales_last_contacted__c / sales_last_attempt__c / sales_last_contacted__c',
    crmField: 'customFields.sf_<same API names>',
    source: 'Latest outbound call (attempt) and latest answered outbound call (contacted) whose CALL owner profile is Presales / Sales',
    events: ['call detail created', 'call detail updated'],
    condition: 'A matching call exists.',
    updateBehavior: 'Overwritten with the latest value (salesforceCallDetailRules.leadCallTatWrites); cleared on re-open.',
    page: 'Lead detail / Lead Information layout',
    status: 'implemented',
    sourceRef: 'classes/CallDetailTriggerHandler.cls:314-506 (callDetailsTAT)',
  },
  {
    object: 'CallDetail',
    salesforceField: 'OwnerId',
    crmField: 'CallDetail.ownerId',
    source: 'Active user whose phone equals the called number (exact), else an active System Administrator',
    events: ['call detail created'],
    condition: 'Inbound call with a called number; the admin fallback applies to any call still without an owner.',
    updateBehavior: 'Set on creation (salesforceCallDetailRules.callDetailInsertData).',
    page: 'Call detail',
    status: 'implemented',
    sourceRef: 'classes/CallDetailTriggerHandler.cls:5-9,50-55 (handleBeforeInsert)',
  },
  {
    object: 'CallDetail',
    salesforceField: 'Owner_s_TL__c / Owner_s_Manager__c',
    crmField: 'CallDetail.ownersTlId / CallDetail.ownersManagerId',
    source: "First 2 active users walking up the call owner's role hierarchy; TL = lowest level, Manager = highest level",
    events: ['call detail created (outbound with Call From)', 'call detail updated (inbound with a Lead and no inbound call type)'],
    condition: 'As in the Salesforce handler.',
    updateBehavior: 'Overwritten when the condition holds.',
    page: 'Call detail',
    status: 'implemented',
    sourceRef: 'classes/CallDetailTriggerHandler.cls:11-45, 63-91 + RoleHierarchyHelper.cls',
  },
  {
    object: 'CallDetail',
    salesforceField: 'Inbound_Call_Type__c',
    crmField: 'CallDetail.inboundCallType',
    source: "'Call-back Call' if the Lead has any outbound call, else 'Fresh Call'",
    events: ['call detail updated', 'inbound call received (CRM writes it once)'],
    condition: 'Inbound call with a Lead and no inbound call type yet.',
    updateBehavior: 'Set once.',
    page: 'Call detail',
    status: 'implemented',
    sourceRef: 'classes/CallDetailTriggerHandler.cls:98-112 (handleBeforeUpdate)',
  },
  {
    object: 'CallDetail',
    salesforceField: 'Is_Called_Back__c',
    crmField: 'CallDetail.isCalledBack',
    source: 'true on the Lead\'s missed calls (BUSY / CANCELLED / NO_ANSWER)',
    events: ['call detail updated', 'inbound call received (CRM writes it once)'],
    condition: 'The saved call is an answered inbound call, or an outbound call (Salesforce excludes only EXECUTIVE BUSY, which the CRM does not have).',
    updateBehavior: 'Set once per missed call (salesforceCallDetailRules.markCalledBackCalls).',
    page: 'Call detail',
    status: 'implemented',
    sourceRef: 'classes/CallDetailTriggerHandler.cls:130-133,160-166 (handleAfterUpdate)',
  },
  {
    object: 'Enquiry',
    salesforceField: 'Lead__c',
    crmField: 'Enquiry.leadId',
    source: 'The existing Main Lead selected or matched by processLeadEnquiry',
    events: ['related source created'],
    condition: 'The Enquiry is created in the same transaction as the Lead/source workflow.',
    updateBehavior: 'Required relationship; the original Main Lead is preserved.',
    page: 'Lead detail / Enquiries related list',
    status: 'implemented',
  },
  {
    object: 'Enquiry',
    salesforceField: 'Source__c',
    crmField: 'Enquiry.source',
    source: 'Processed enquiry source',
    events: ['original enquiry created', 'related source created'],
    condition: 'Copied from the current incoming enquiry.',
    updateBehavior: 'Stored per enquiry; prior source records are preserved.',
    page: 'Lead detail / Enquiries related list',
    status: 'implemented',
  },
  {
    object: 'Enquiry',
    salesforceField: 'Sub_Source__c',
    crmField: 'Enquiry.subSource',
    source: 'Processed enquiry sub-source',
    events: ['original enquiry created', 'related source created'],
    condition: 'Copied when supplied.',
    updateBehavior: 'Stored per enquiry; prior source records are preserved.',
    page: 'Lead detail / Enquiries related list',
    status: 'implemented',
  },
  {
    object: 'Enquiry',
    salesforceField: 'Phone__c',
    crmField: 'Enquiry.phone',
    source: 'Normalized incoming primary phone',
    events: ['original enquiry created', 'related source created'],
    condition: 'Copied from the accepted enquiry input.',
    updateBehavior: 'Stored per enquiry, not used to overwrite the Main Lead contact.',
    page: 'Lead detail / Enquiries related list',
    status: 'implemented',
  },
  {
    object: 'Enquiry',
    salesforceField: 'Country_Code__c',
    crmField: 'Enquiry.countryCode',
    source: 'Normalized incoming primary country code',
    events: ['original enquiry created', 'related source created'],
    condition: 'Copied from the accepted enquiry input.',
    updateBehavior: 'Stored per enquiry.',
    page: 'Lead detail / Enquiries related list',
    status: 'implemented',
  },
  {
    object: 'Enquiry',
    salesforceField: 'Secondary_Phone__c',
    crmField: 'Enquiry.secondaryPhone',
    source: 'Normalized incoming secondary phone',
    events: ['original enquiry created', 'related source created'],
    condition: 'Copied when supplied.',
    updateBehavior: 'Stored per enquiry, not used to overwrite the Main Lead contact.',
    page: 'Lead detail / Enquiries related list',
    status: 'implemented',
  },
  {
    object: 'Enquiry',
    salesforceField: 'Tertiary_Phone__c',
    crmField: 'Enquiry.tertiaryPhone',
    source: 'Normalized incoming tertiary phone',
    events: ['original enquiry created', 'related source created'],
    condition: 'Copied when supplied.',
    updateBehavior: 'Stored per enquiry, not used to overwrite the Main Lead contact.',
    page: 'Lead detail / Enquiries related list',
    status: 'implemented',
  },
  {
    object: 'Enquiry',
    salesforceField: 'Secondary_Contry_Code__c',
    crmField: 'Enquiry.secondaryCountryCode',
    source: 'Incoming secondary country code',
    events: ['original enquiry created', 'related source created'],
    condition: 'Copied when supplied.',
    updateBehavior: 'Stored per enquiry.',
    page: 'Lead detail / Enquiries related list',
    status: 'implemented',
  },
  {
    object: 'Enquiry',
    salesforceField: 'Email__c',
    crmField: 'Enquiry.email',
    source: 'Normalized incoming primary email',
    events: ['original enquiry created', 'related source created'],
    condition: 'Copied when supplied.',
    updateBehavior: 'Stored per enquiry, not used to overwrite the Main Lead contact.',
    page: 'Lead detail / Enquiries related list',
    status: 'implemented',
  },
  {
    object: 'Enquiry',
    salesforceField: 'Secondary_Email__c',
    crmField: 'Enquiry.secondaryEmail',
    source: 'Normalized incoming secondary email',
    events: ['original enquiry created', 'related source created'],
    condition: 'Copied when supplied.',
    updateBehavior: 'Stored per enquiry.',
    page: 'Lead detail / Enquiries related list',
    status: 'implemented',
  },
  {
    object: 'Enquiry',
    salesforceField: 'Description__c',
    crmField: 'Enquiry.description',
    source: 'Incoming enquiry description',
    events: ['original enquiry created', 'related source created'],
    condition: 'Copied when supplied.',
    updateBehavior: 'Stored per enquiry.',
    page: 'Lead detail / Enquiries related list',
    status: 'implemented',
  },
  {
    object: 'Enquiry',
    salesforceField: 'Allocated_Project__c',
    crmField: 'Enquiry.projectId',
    source: 'Validated project attached to incoming enquiry',
    events: ['original enquiry created', 'related source created'],
    condition: 'Copied when a valid project is supplied.',
    updateBehavior: 'Stored on Enquiry without replacing the Main Lead project.',
    page: 'Lead detail / Enquiries related list',
    status: 'implemented',
  },
  {
    object: 'Enquiry',
    salesforceField: 'Campaign__c / Campaign_std__c',
    crmField: 'Enquiry.campaignId / Enquiry.campaign',
    source: 'Incoming campaign ID and display value',
    events: ['original enquiry created', 'related source created'],
    condition: 'Copied when supplied; CRM stores both as enquiry data and has no Campaign relation.',
    updateBehavior: 'Stored per enquiry; no campaign relationship is inferred.',
    page: 'Lead detail / Enquiries related list',
    status: 'implemented',
  },
  {
    object: 'Enquiry',
    salesforceField: 'Sub_Campaign_ID__c / Sub_Campaign_Name__c / Sub_Campaign__c',
    crmField: 'Enquiry.subCampaignId / Enquiry.subCampaign',
    source: 'Incoming sub-campaign ID and display value',
    events: ['original enquiry created', 'related source created'],
    condition: 'Copied when supplied; CRM stores values on the Enquiry.',
    updateBehavior: 'Stored per enquiry; no Sub Campaign relationship is inferred.',
    page: 'Lead detail / Enquiries related list',
    status: 'implemented',
  },
  {
    object: 'Enquiry',
    salesforceField: 'type_of_lead__c / Lead_Type__c',
    crmField: 'Enquiry.leadType',
    source: 'Existing processLeadEnquiry action: ORIGINAL, ADDITIONAL, or RE_ENGAGED',
    events: ['original enquiry created', 'duplicate enquiry linked', 'lead re-engaged'],
    condition: 'Copied from the existing CRM duplicate-policy branch.',
    updateBehavior: 'Stored per enquiry.',
    page: 'Lead detail / Enquiries related list',
    status: 'implemented',
  },
  {
    object: 'Enquiry',
    salesforceField: 'Channel_Partner__c',
    crmField: 'Enquiry.channelPartner',
    source: 'Incoming enquiry channelPartner string',
    events: ['original enquiry created', 'related source created'],
    condition: 'Stored as the CRM Enquiry string; whether the value is an ID or display name is unresolved.',
    updateBehavior: 'Original string is preserved on the Enquiry.',
    page: 'Lead detail / Enquiries related list',
    status: 'implemented',
  },
  {
    object: 'FollowUp',
    salesforceField: 'SLead__c',
    crmField: 'FollowUp.leadId',
    source: 'Selected Lead on FollowUp input',
    events: ['follow-up created', 'reassigned'],
    condition: 'Lead access is checked before linking.',
    updateBehavior: 'Old and new Leads are recalculated on reassignment.',
    page: 'Follow-up detail',
    status: 'implemented',
  },
  {
    object: 'FollowUp',
    salesforceField: 'Assigned_To__c / OwnerId',
    crmField: 'FollowUp.ownerId',
    source: 'Assigned user input or current user fallback',
    events: ['follow-up created', 'owner reassigned'],
    condition: 'Assigned user must be active in the same tenant.',
    updateBehavior: 'Saved to ownerId; no Lead owner change.',
    page: 'Follow-up detail',
    status: 'implemented',
  },
  {
    object: 'FollowUp',
    salesforceField: 'Scheduled_Date__c',
    crmField: 'FollowUp.dueDate',
    source: 'Scheduled date input',
    events: ['follow-up created', 'rescheduled'],
    condition: 'Saved from CRM dueDate.',
    updateBehavior: 'Next Lead follow-up date is recalculated.',
    page: 'Follow-up detail',
    status: 'implemented',
  },
  {
    object: 'FollowUp',
    salesforceField: 'Status__c',
    crmField: 'FollowUp.isCompleted / completedAt',
    source: 'CRM completion and reopen actions',
    events: ['follow-up completed', 'follow-up reopened'],
    condition: 'The CRM has Scheduled/Completed state only.',
    updateBehavior: 'Completion removes it from next-date selection; reopening makes it eligible again.',
    page: 'Follow-up detail',
    status: 'implemented',
  },
  {
    object: 'FollowUp',
    salesforceField: 'Owner_s_TL__c / Owner_s_Manager__c',
    crmField: 'FollowUp.ownersTlId / FollowUp.ownersManagerId',
    source: "First 2 active users found walking up the follow-up owner's role hierarchy (User.roleId -> Role.parentRoleId)",
    events: ['follow-up completed'],
    condition: 'Status changes to Completed. TL = user at the lowest level found, Manager = user at the highest level found.',
    updateBehavior: 'Set on each change to Completed (salesforceFollowUpRules.followUpStatusChangeData).',
    page: 'Follow-up detail',
    status: 'implemented',
    sourceRef: 'triggers/FollowUpTrigger.trigger:43-73 + classes/RoleHierarchyHelper.cls',
  },
  {
    object: 'FollowUp',
    salesforceField: 'Is_System_Cancelled__c',
    crmField: 'FollowUp.isSystemCancelled',
    source: 'Status change resets it; the 10-minute Awaited path sets it',
    events: ['follow-up status changed', '10 minutes after due'],
    condition: 'Any status change -> false. At 10 minutes overdue, the Awaited rule sets it to true, then the CRM Missed status change resets it to false.',
    updateBehavior: 'Overwritten on each event (salesforceFollowUpRules.followUpStatusChangeData / markAwaitedFollowUps).',
    page: 'Follow-up detail',
    status: 'implemented',
    sourceRef: "triggers/FollowUpTrigger.trigger:77-79; flows/Follow_Up_Notification1.flow-meta.xml element 'Update_cancelled'",
  },
  {
    object: 'FollowUp',
    salesforceField: 'Awaited_FollowUp__c / Comments__c',
    crmField: 'FollowUp.awaitedFollowUp / FollowUp.comments',
    source: "true / 'As follow up due is past 10 Minutes, it's marked as Awaited'",
    events: ['10 minutes after due'],
    condition: 'Follow-up with a Lead is still Scheduled 10 minutes after the due time. The CRM then marks overdue Scheduled follow-ups Missed.',
    updateBehavior: 'Set once (markAwaitedFollowUps, run every minute); the separate CRM overdue rule changes status to Missed.',
    page: 'Follow-up detail',
    status: 'implemented',
    sourceRef: "flows/Follow_Up_Notification1.flow-meta.xml scheduled path X10_mins_After -> element 'Update_cancelled'",
  },
  {
    object: 'FollowUp',
    salesforceField: 'Status__c / Description__c',
    crmField: 'FollowUp.status / FollowUp.description',
    source: "'CANCELLED' / 'Cancelled by System Automation as the lead is moved to Recovery / Booked'",
    events: ['lead moved to Recovery', 'lead booked', 'booking created'],
    condition: 'Lead_Status__c changes to Recovery - Pre Sales / Recovery - Sales / Booked, or the CRM Lead status changes to LOST / BOOKED; only Scheduled follow-ups.',
    updateBehavior: 'Cancelled once; Lead follow-up tags recalculated afterwards (cancelScheduledFollowUpsForRecoveryOrBooked).',
    page: 'Follow-up detail',
    status: 'implemented',
    sourceRef: 'triggers/SLeadTrigger.trigger:494-498,605-615',
  },
  {
    object: 'SiteVisit',
    salesforceField: 'Lead__c / Project__c / OwnerId / Date__c / Status__c',
    crmField: 'SiteVisit.leadId / projectId / assigneeId / scheduledAt / status',
    source: 'Existing SiteVisit create, reschedule, assignment, completion, cancellation, and revisit routes',
    events: ['site visit scheduled', 'rescheduled', 'completed', 'cancelled', 'reassigned', 'reopened'],
    condition: 'Existing validation and project SVC/Sales routing rules remain authoritative.',
    updateBehavior: 'Persisted to native SiteVisit relations and fields.',
    page: 'Site Visit detail',
    status: 'implemented',
  },
  {
    object: 'SiteVisit',
    salesforceField: 'Feedback__c / Comments__c / Canceled_Reason__c / Reschedule_Date__c / Cancelled_Date__c',
    crmField: 'SiteVisit.feedback / notes / cancellationReason / scheduledAt / cancelledAt',
    source: 'SiteVisit user input, status trigger, and the active Site_Visit scheduled path',
    events: ['site visit scheduled', 'one hour after due time', 'cancelled', 'completed'],
    condition: 'The scheduled path overwrites Feedback__c after one hour for an eligible Scheduled visit; other values follow explicit lifecycle transitions.',
    updateBehavior: 'The fixed Awaited feedback is written on the scheduled path; unrelated fields are preserved.',
    page: 'Site Visit detail',
    status: 'implemented',
    sourceRef: 'flows/Site_Visit.flow-meta.xml:404-418; triggers/SiteVisitTrigger.trigger:273-279',
  },
  {
    object: 'SiteVisit',
    salesforceField: 'Awaited_SiteVisit__c / Is_System_Cancelled__c',
    crmField: 'customFields.sf_Awaited_SiteVisit__c / customFields.sf_Is_System_Cancelled__c',
    source: 'Site_Visit scheduled path and SiteVisitTrigger status-change logic',
    events: ['one hour after due time', 'site visit status changed'],
    condition: 'The active scheduled path applies to Scheduled visits; the CRM does not have a Rescheduled status value.',
    updateBehavior: 'Sets Awaited and system-cancelled true after one hour; any status change resets system-cancelled to false.',
    page: 'Site Visit detail',
    status: 'unresolved',
    sourceRef: 'flows/Site_Visit.flow-meta.xml:404-418; triggers/SiteVisitTrigger.trigger:273-279',
  },
  {
    object: 'SiteVisit',
    salesforceField: 'FLS_TL__c / FLS_Manager__c / Transfer_By_PreSales__c',
    crmField: 'No corresponding reporting or transfer fields',
    source: 'Salesforce hierarchy/transfer helpers not present in the repository.',
    events: ['site visit completed', 'transferred', 'reassigned'],
    condition: 'No User reporting hierarchy or matching persisted fields exist in CRM.',
    updateBehavior: 'Not set.',
    page: 'Site Visit detail',
    status: 'unresolved',
  },
  {
    object: 'SiteVisit',
    salesforceField: 'Missed Site Visit notification',
    crmField: 'SiteVisit.status = MISSED and missedAt',
    source: 'Overdue scheduled SiteVisits are normalized by leadWorkflowExtras.',
    events: ['site visit missed'],
    condition: 'At 12:00 AM in the tenant timezone, a site visit scheduled for the previous day is still incomplete. Completed visits are left unchanged.',
    updateBehavior: 'Persisted MISSED status and missedAt; no notification is emitted.',
    page: 'Site Visit detail / notifications',
    status: 'implemented',
  },
  // ---- Tags added 2026-12-02 for fields whose logic was built but had no registry entry (sf-analysis/field_value_rules.json)
  {
    object: 'Lead',
    salesforceField: 'OwnerId',
    crmField: 'Lead.ownerId',
    source: 'Round-robin member: queue levels project+source / project-only / any project queue, available members first, else any member; least recently assigned user first',
    events: ['lead created (Pre Sales round robin)', 'status New Enquiry / incoming', 'pushed to SVC', 'moved to Recovery', 'lead re-opened'],
    condition: "Lead has a project and is not already assigned; re-opened leads always use Pre Sales round robin. If nobody is found on a re-open created by a Sales user, the Sales user becomes owner (nld.OwnerId).",
    updateBehavior: 'Overwritten on each round-robin assignment (rrQueue.selectSalesforceLeadRRMemberInTransaction); stamps the user\'s last lead assignment time on all their queue memberships.',
    page: 'Lead detail / owner',
    status: 'implemented',
    sourceRef: 'classes/RoundRobinHandler.cls:203-425 (assignLead); triggers/SLeadTrigger.trigger:96,112,181,334,417,461; classes/RelatedSourceHandler.cls:369',
  },
  {
    object: 'Lead',
    salesforceField: 'Followup_Scheduled__c',
    crmField: 'customFields.sf_Followup_Scheduled__c',
    source: 'true when the Lead has at least one follow-up with status Scheduled, else false',
    events: ['follow-up created', 'follow-up updated', 'follow-up deleted'],
    condition: 'Recalculated for the follow-up\'s Lead on every change.',
    updateBehavior: 'Always overwritten (buildLeadFollowUpTagUpdates).',
    page: 'Lead detail',
    status: 'implemented',
    sourceRef: 'classes/FollowUpTriggerHandler.cls:9,16 (updateFollowupScheduled)',
  },
  {
    object: 'Lead',
    salesforceField: 'Closed_Lost_Reason__c / Remark_for_Closed_Lost__c / Subject__c / Lead_Transfered__c',
    crmField: 'customFields.sf_Closed_Lost_Reason__c / sf_Remark_for_Closed_Lost__c / sf_Subject__c / sf_Lead_Transfered__c',
    source: 'Cleared (null) / Lead_Transfered__c = false',
    events: ['lead re-opened (related enquiry on a Lost lead)'],
    condition: "Main Lead status in ('Abandoned','Recovery - Pre Sales','Recovery - Sales','Recovery Followup') / CRM status LOST.",
    updateBehavior: 'Always cleared on re-open (buildLeadEnquiryAttributionUpdates isReOpened block).',
    page: 'Lead detail',
    status: 'implemented',
    sourceRef: 'classes/RelatedSourceHandler.cls:331,355,358,359 (addRelatedSource)',
  },
  {
    object: 'Lead',
    salesforceField: 'RNR_Date__c / Status_Change_Date__c / Last_Comment__c',
    crmField: 'customFields.sf_RNR_Date__c / sf_Status_Change_Date__c / sf_Last_Comment__c',
    source: 'Cleared (null / empty text) on re-open',
    events: ['lead re-opened (related enquiry on a Lost lead)'],
    condition: "Main Lead status in ('Abandoned','Recovery - Pre Sales','Recovery - Sales','Recovery Followup') / CRM status LOST.",
    updateBehavior: "MISMATCH: the CRM writes the keys sf_RNR_date__c / sf_status_change_date__c / sf_Last_comment__c (wrong case), so the real fields are never cleared. Left unchanged pending approval.",
    page: 'Lead detail',
    status: 'mismatch',
    sourceRef: 'classes/RelatedSourceHandler.cls:349-351 (addRelatedSource)',
  },
  {
    object: 'Lead',
    salesforceField: 'Assigment_count__c',
    crmField: 'customFields.sf_Assigment_count__c',
    source: "Salesforce: picklist text '0'",
    events: ['lead re-opened (related enquiry on a Lost lead)'],
    condition: "Main Lead status in ('Abandoned','Recovery - Pre Sales','Recovery - Sales','Recovery Followup') / CRM status LOST.",
    updateBehavior: "MISMATCH: the CRM writes the number 0 instead of the text '0'. Left unchanged pending approval.",
    page: 'Lead detail',
    status: 'mismatch',
    sourceRef: 'classes/RelatedSourceHandler.cls:334 (addRelatedSource)',
  },
  {
    object: 'Lead',
    salesforceField: 'Recovery_User__c / Unqualified_Date__c / Unqualified_Lost_By__c / Unqualified_Reason__c (re-open)',
    crmField: 'customFields.sf_Recovery_User__c / sf_Unqualified_Date__c / sf_Unqualified_Lost_By__c / sf_Unqualified_Reason__c',
    source: 'Salesforce: not changed on re-open (the reset lines are commented out)',
    events: ['lead re-opened (related enquiry on a Lost lead)'],
    condition: 'CRM status LOST.',
    updateBehavior: 'MISMATCH: the CRM clears these fields on re-open; Salesforce keeps them. Left unchanged pending approval.',
    page: 'Lead detail',
    status: 'mismatch',
    sourceRef: 'classes/RelatedSourceHandler.cls:361,365-367 (commented out)',
  },
  {
    object: 'Lead',
    salesforceField: 'Unqualified_Date__c / Unqualified_Lost_By__c (move to Recovery)',
    crmField: 'customFields.sf_Unqualified_Date__c / sf_Unqualified_Lost_By__c',
    source: 'Salesforce: now() / acting user Id',
    events: ["Lead_Status__c changes to 'Recovery - Pre Sales'"],
    condition: "Salesforce: only for 'Recovery - Pre Sales' ('Recovery - Sales' sets Closed_Lost_Date__c / Closed_Lost_By__c instead).",
    updateBehavior: "MISMATCH: the CRM 'Move to Recovery' sets both for every move to recovery and stores the user's full name, not the user Id. Left unchanged pending approval.",
    page: 'Lead detail',
    status: 'mismatch',
    sourceRef: 'triggers/SLeadTrigger.trigger:424-427',
  },
  {
    object: 'Lead',
    salesforceField: 'Re_engaged_Count__c',
    crmField: 'customFields.sf_Re_engaged_Count__c',
    source: 'CRM: incremented on each re-engagement',
    events: ['lead re-engaged'],
    condition: 'Related enquiry on an active (not Lost) lead.',
    updateBehavior: 'MISMATCH: CRM-only behaviour; no Salesforce automation writes this field (RelatedSourceHandler.cls:409 only logs it). Left unchanged pending approval.',
    page: 'Lead detail',
    status: 'mismatch',
    sourceRef: 'classes/RelatedSourceHandler.cls:409 (debug only)',
  },
  {
    object: 'User',
    salesforceField: 'Availability__c',
    crmField: 'User.workMode and RRQueueMember.isAvailable (all memberships of the user)',
    source: 'false',
    events: ['scheduled daily 15:00 / 18:00 / 18:30 / 23:45 (Pre Sales by shift)', 'scheduled daily 20:00 (CRM users, any shift)', 'WorkMode changed on the user or any queue membership'],
    condition: "User active, currently available, profile Pre Sales with the matching Shift_Time__c (RRQueueMember.shiftTime), or profile CRM user for the 20:00 Flow. A manual change on one membership is copied to the user's other memberships.",
    updateBehavior: 'Switched off once per day per Flow in the tenant timezone (salesforceUserRules.runShiftEndAvailability); one switch per user (setUserRRAvailabilityInTransaction).',
    page: 'User and Round Robin queue member',
    status: 'implemented',
    sourceRef: 'flows/Availability_off_at_12_PM, Pre_Sales_Availability_Off_at_3_PM, Pre_Sales_Availability_Off_at_6_30_PM, Pre_Sales_Availability_at_11_45_PM, CRM_User_Availability_OFF (Update_*_Users_Availability_Off); classes/RoundRobinHandler.cls:244',
  },
  {
    object: 'User',
    salesforceField: 'Files_Allotted_to_CRM__c',
    crmField: 'User.filesAllottedToCrm',
    source: "Count of the owner's active bookings (stages NEW_BOOKING, WELCOME_CALL, WELCOME_MAIL_RECEIPT_SENT, PARENT_DOCUMENT_SENT, QUERIES; not cancelled)",
    events: ['booking stage changed', 'booking owner changed', 'booking registered / cancelled / blocked'],
    condition: 'Owner (new and previous) has the CRM user profile.',
    updateBehavior: 'Recalculated and overwritten when the count changes (salesforceUserRules.recalculateFilesAllottedToCrm). Read-only.',
    page: 'User detail',
    status: 'implemented',
    sourceRef: "flows/Active_Booking_Count_for_CRM_User (Update_user_Max_file_size, Copy_1_of_ / Copy_2_of_Update_user_Max_file_size)",
  },
  {
    object: 'User',
    salesforceField: 'LastAssignmentTime1__c',
    crmField: 'RRQueueMember.lastAssignedTimeUser (all memberships of the user)',
    source: 'Current time in milliseconds',
    events: ['lead assigned by round robin', 'lead moved to Recovery / marked Lost (Recovery round robin)', 'channel partner lead assigned'],
    condition: 'Any lead round-robin assignment (all user types except CRM post-sales). Salesforce stamps it in assignLead and in GeneralLeadAssignment (used for Recovery and Channel Partner); the CRM assigns those leads from the project queue (General RoundRobin queue choice not adopted) and stamps the same value.',
    updateBehavior: "Overwritten on every lead assignment; used to order members (Round_Robin_Member__c.Last_Assigned_time_user__c formula).",
    page: 'Round Robin queue member',
    status: 'implemented',
    sourceRef: 'classes/RoundRobinHandler.cls:52,78 (GeneralLeadAssignment), 403-406 (assignLead); objects/Round_Robin_Member__c/fields/Last_Assigned_time_user__c',
  },
];

export function asCustomFieldObject(value: Prisma.JsonValue | null | undefined): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function mergeOperationalLeadCustomFields(
  current: Prisma.JsonValue | Prisma.InputJsonValue | null | undefined,
  values: {
    source?: string | null;
    status?: string | null;
    rating?: string | null;
    description?: string | null;
    score?: number | null;
  },
): Record<string, JsonValue> {
  return {
    ...asCustomFieldObject(current as Prisma.JsonValue | null | undefined),
    ...Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)),
  } as Record<string, JsonValue>;
}

export function updateSalesforceCustomFields(
  current: Prisma.JsonValue | null | undefined,
  updates: Record<string, unknown>,
): Prisma.InputJsonObject {
  return {
    ...asCustomFieldObject(current),
    ...Object.fromEntries(
      Object.entries(updates).map(([apiName, value]) => [`sf_${apiName}`, value]),
    ),
  } as Prisma.InputJsonObject;
}

export function buildLeadFollowUpTagUpdates(
  current: Prisma.JsonValue | null | undefined,
  followUps: Array<{
    dueDate: Date;
    isCompleted: boolean;
    isMissed?: boolean;
    isSystemCancelled?: boolean;
    status?: string | null;
  }>,
  leadStatus?: string,
  transitionToScheduled = false,
): Prisma.InputJsonObject {
  const scheduled = followUps
    .filter((followUp) => (
      !followUp.isCompleted
      && !followUp.isMissed
      && !followUp.isSystemCancelled
      && (followUp.status == null || followUp.status === 'SCHEDULED')
    ))
    .sort((left, right) => left.dueDate.getTime() - right.dueDate.getTime());
  const customStatus = asCustomFieldObject(current).sf_Lead_Status__c;
  const nextStatus = transitionToScheduled && scheduled.length > 0
    ? customStatus === 'Recovery - Pre Sales' || customStatus === 'Recovery - Sales'
      ? 'Recovery Followup'
      : customStatus === 'New Enquiry' || (!customStatus && ['NEW', 'INCOMING'].includes(leadStatus || ''))
        ? 'Follow Up'
        : undefined
    : undefined;
  return updateSalesforceCustomFields(current, {
    Followup_Count__c: followUps.length,
    Followup_Scheduled__c: scheduled.length > 0,
    Next_follow_up_Date__c: scheduled[0]?.dueDate.toISOString() ?? null,
    ...(nextStatus ? { Lead_Status__c: nextStatus } : {}),
  });
}

export function buildLeadSiteVisitTagUpdates(
  current: Prisma.JsonValue | null | undefined,
  options: {
    leadStatus?: string;
  } = {},
): Prisma.InputJsonObject {
  return updateSalesforceCustomFields(current, options.leadStatus
    ? { Lead_Status__c: options.leadStatus }
    : {});
}

export function buildLeadEnquiryAttributionUpdates(
  current: Prisma.JsonValue | null | undefined,
  params: {
    source: string;
    subSource?: string;
    campaign?: string;
    campaignId?: string;
    subCampaignId?: string;
    projectName?: string;
    countryCode?: string;
    country?: string;
    secondaryPhone?: string;
    secondaryCountryCode?: string;
    tertiaryPhone?: string;
    secondaryEmail?: string;
    channelPartner?: string;
    occurredAt: Date;
    lifecycleType?: 'Fresh' | 'Re-Engaged' | 'Re-Opened';
    isLeadCreation?: boolean;
    isReEngaged?: boolean;
    isReOpened?: boolean;
  },
): Prisma.InputJsonObject {
  const currentTags = asCustomFieldObject(current);
  const updates: Record<string, unknown> = {};
  const source = params.source.trim();
  const subSource = params.subSource?.trim();
  const campaign = params.campaign?.trim();

  if (source) {
    updates.Lead_source__c = source;
    if (!currentTags.sf_First_Source_Of_Enquiry__c) updates.First_Source_Of_Enquiry__c = source;
    updates.Last_Source_Of_Enquiry__c = source;
  }
  if (subSource) {
    updates.Sub_Source__c = subSource;
    if (!currentTags.sf_First_Sub_Source__c) updates.First_Sub_Source__c = subSource;
    updates.Last_Sub_Source__c = subSource;
  }
  if (campaign) {
    if (!currentTags.sf_First_Campaign__c) updates.First_Campaign__c = campaign;
    updates.Last_Campagin__c = campaign;
  }
  if (params.lifecycleType) updates.Lead_Type__c = params.lifecycleType;
  if (params.campaignId) updates.Campaign__c = params.campaignId;
  if (params.subCampaignId) updates.Sub_Campaign_ID__c = params.subCampaignId;
  if (params.projectName) updates.Allocated_Project__c = params.projectName;
  if (params.channelPartner) updates.Channel_Partner__c = params.channelPartner;
  if (params.isLeadCreation) {
    if (params.countryCode) updates.Country_Code__c = params.countryCode;
    if (params.country) updates.Country__c = params.country;
    if (params.secondaryPhone) updates.Secondary_Phone__c = params.secondaryPhone;
    if (params.secondaryCountryCode) updates.Secondary_Country_Code__c = params.secondaryCountryCode;
    if (params.tertiaryPhone) updates.Tertiary_Phone__c = params.tertiaryPhone;
    if (params.secondaryEmail) updates.Secondary_Email__c = params.secondaryEmail;
  }
  if (params.isReEngaged) {
    const previousCount = Number(currentTags.sf_Re_engaged_Count__c);
    updates.Last_Re_Engaged_Date__c = params.occurredAt.toISOString();
    updates.Re_engaged_Count__c = Number.isSafeInteger(previousCount) && previousCount >= 0
      ? previousCount + 1
      : 1;
  }
  if (params.isReOpened) {
    updates.Lead_Status__c = 'New Enquiry';
    updates.Last_Re_Opened_Date__c = params.occurredAt.toISOString();
    updates.Lead_Assigned__c = false;
    updates.Lead_Transfered__c = false;
    updates.Assigment_count__c = 0;
    updates.Pre_Sales_Call_Count__c = 0;
    updates.Sales_Call_Count__c = 0;
    updates.pre_sales_last_attempt__c = null;
    updates.pre_sales_last_contacted__c = null;
    updates.sales_last_attempt__c = null;
    updates.sales_last_contacted__c = null;
    updates.status_change_date__c = null;
    updates.Last_comment__c = '';
    updates.Site_Visit_Schedule_Date__c = null;
    updates.Site_visit_Project__c = null;
    updates.Site_Visit_Feedback__c = null;
    updates.Next_Site_visit_Date__c = null;
    updates.Subject__c = null;
    updates.Closed_Lost_Reason__c = null;
    updates.Remark_for_Closed_Lost__c = null;
    updates.Re_assigned_date__c = null;
    updates.RNR_date__c = null;
    updates.Pre_sales_user__c = null;
    updates.Recovery_User__c = null;
    updates.Pushed_On__c = null;
    updates.Pushed_By__c = null;
    updates.Abandoned_Date__c = null;
    updates.Is_Unqualified__c = false;
    updates.Unqualified_Date__c = null;
    updates.Unqualified_Lost_By__c = null;
    updates.Unqualified_Reason__c = null;
    updates.Is_Closed_Lost__c = false;
    updates.Closed_Lost_Date__c = null;
    updates.Closed_Lost_By__c = null;
    updates.IsPushed__c = false;
    updates.Lead_Pull_Requested_By__c = null;
    updates.Type_of_lead__c = 'Direct Lead';
  }

  return updateSalesforceCustomFields(current, updates);
}

export async function tagLeadEnquiryAttribution(
  tx: Db,
  params: {
    tenantId: string;
    leadId: string;
    source: string;
    subSource?: string;
    campaign?: string;
    campaignId?: string;
    subCampaignId?: string;
    projectId?: string;
    countryCode?: string;
    country?: string;
    secondaryPhone?: string;
    secondaryCountryCode?: string;
    tertiaryPhone?: string;
    secondaryEmail?: string;
    channelPartner?: string;
    occurredAt: Date;
    lifecycleType?: 'Fresh' | 'Re-Engaged' | 'Re-Opened';
    isLeadCreation?: boolean;
    isReEngaged?: boolean;
    isReOpened?: boolean;
    preloaded?: { leadCustomFields: PrismaTypes.JsonValue | null; projectName: string | null };
  },
): Promise<void> {
  const [lead, project] = params.preloaded
    ? [
      { id: params.leadId, customFields: params.preloaded.leadCustomFields },
      params.projectId ? { name: params.preloaded.projectName ?? undefined } : null,
    ]
    : await Promise.all([
      tx.lead.findFirst({
        where: { id: params.leadId, tenantId: params.tenantId },
        select: { id: true, customFields: true },
      }),
      params.projectId
        ? tx.project.findFirst({
            where: { id: params.projectId, tenantId: params.tenantId },
            select: { name: true },
          })
        : Promise.resolve(null),
    ]);
  if (!lead) return;
  const customFields = buildLeadEnquiryAttributionUpdates(lead.customFields, {
    ...params,
    projectName: project?.name,
  });
  if (JSON.stringify(customFields) === JSON.stringify(asCustomFieldObject(lead.customFields))) return;

  await tx.lead.update({
    where: { id: params.leadId },
    data: { customFields },
  });
}

export async function tagLeadFollowUpEvents(
  tx: Db,
  tenantId: string,
  leadIds: string | Array<string | null | undefined>,
  options: { transitionToScheduled?: boolean } = {},
): Promise<void> {
  const affectedLeadIds = [...new Set((Array.isArray(leadIds) ? leadIds : [leadIds]).filter(
    (leadId): leadId is string => Boolean(leadId),
  ))];
  if (affectedLeadIds.length === 0) return;

  const [leads, followUps] = await Promise.all([
    tx.lead.findMany({
      where: { id: { in: affectedLeadIds }, tenantId },
      select: { id: true, customFields: true, status: true },
    }),
    tx.followUp.findMany({
      where: { tenantId, leadId: { in: affectedLeadIds } },
      select: {
        leadId: true,
        dueDate: true,
        isCompleted: true,
        isMissed: true,
        isSystemCancelled: true,
        status: true,
      },
    }),
  ]);

  const followUpsByLead = new Map<string, typeof followUps>();
  for (const followUp of followUps) {
    if (!followUp.leadId) continue;
    const leadFollowUps = followUpsByLead.get(followUp.leadId) ?? [];
    leadFollowUps.push(followUp);
    followUpsByLead.set(followUp.leadId, leadFollowUps);
  }

  const updates = leads.flatMap((lead) => {
    const customFields = buildLeadFollowUpTagUpdates(
      lead.customFields,
      followUpsByLead.get(lead.id) ?? [],
      lead.status,
      options.transitionToScheduled,
    );
    return JSON.stringify(customFields) === JSON.stringify(lead.customFields)
      ? []
      : [{ id: lead.id, customFields }];
  });
  if (updates.length === 0) return;

  const cases = updates.map(({ id, customFields }) => (
    Prisma.sql`WHEN ${id} THEN ${JSON.stringify(customFields)}::jsonb`
  ));
  await tx.$executeRaw(Prisma.sql`
    UPDATE "Lead"
    SET "customFields" = CASE "id" ${Prisma.join(cases, ' ')} ELSE "customFields" END,
        "updatedAt" = CURRENT_TIMESTAMP
    WHERE "tenantId" = ${tenantId}
      AND "id" IN (${Prisma.join(updates.map(({ id }) => id))})
  `);
}

export async function tagLeadSiteVisitEvents(
  tx: Db,
  params: {
    tenantId: string;
    leadId: string;
    leadStatus?: string;
  },
): Promise<void> {
  const lead = await tx.lead.findFirst({
    where: { id: params.leadId, tenantId: params.tenantId },
    select: { id: true, customFields: true },
  });
  if (!lead) return;

  const customFields = buildLeadSiteVisitTagUpdates(lead.customFields, params);
  if (params.leadStatus) {
    await tx.lead.update({
      where: { id: params.leadId },
      data: { customFields },
    });
  }
  // Flow Lead_After_Update: Lead_Status__c changed to 'Site Visit Scheduled' -> Rating = Hot.
  // Only the status-driven rules apply here; no actor is involved.
  const writes = leadUpdateRuleWrites(
    { customFields: lead.customFields },
    { customFields: customFields as Prisma.JsonValue },
    { actorId: 'system', now: new Date() },
  ).filter((write) => write.ruleId === 'LEAD.Rating.site-visit-scheduled');
  await applySalesforceRuleWrites(tx, { tenantId: params.tenantId, leadId: params.leadId, event: 'site visit scheduled', writes });
}
