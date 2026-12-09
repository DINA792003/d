import { Prisma } from '@prisma/client';
import { leadCreateSchema } from '@dct-crm/shared';
import { prisma } from '@dct-crm/db';
import { getNextSiteVisitNumber } from './leadWorkflowExtras';
import { createOwnerHistory } from './ownerHistory';
import { moveLeadToBookedBucket } from './bookedBucket';
import {
  acquireLeadDuplicateLocks,
  duplicateLeadFields,
  findLeadDuplicatesBatch,
  findLeadDuplicates,
  oldestLeadDuplicate,
  type LeadDuplicateInput,
  type LeadDuplicateMatch,
  normalizeLeadEmail,
  normalizeLeadPhone,
  oldestPhoneDuplicate,
  validateLeadContactInput,
} from './leadDuplicateDetection';
import {
  assignLeadToProjectRoundRobinInTransaction,
  assignSiteVisitToSVCInTransaction,
  createSalesforceLeadRRBatchContext,
  persistSalesforceLeadRRBatchContext,
  rollbackSalesforceLeadRRBatchAssignments,
  type SalesforceLeadRRBatchContext,
  type RRMemberUserType,
} from './rrQueue';
import {
  createEnquiryInTransaction,
  createEnquiryInTransactionWithStatus,
  reserveEnquiryNumbers,
} from './enquiryService';
import { extractEnquiryAttributes, extractMatchedEnquiryAttributes } from './enquiryFieldMap';
import {
  asCustomFieldObject,
  classifyMatchedLeadLifecycle,
  mergeOperationalLeadCustomFields,
  tagLeadEnquiryAttribution,
  updateSalesforceCustomFields,
} from './leadEventTagging';
import { applyReopenedLeadSideEffects, getReopenedRoundRobinUserType, moveScheduledChildrenToLeadOwner } from './leadReopenLifecycle';
import {
  applySalesforceRuleWrites,
  creatorTakesAdminBranch,
  leadCreateRuleWrites,
  SALESFORCE_LEAD_RULES,
  salesforceSourceAlias,
  siteVisitCreatedRuleWrites,
} from './salesforceLeadRules';

export type EnquiryAction =
  | 'NEW_LEAD'
  | 'EXISTING_ACTIVE'
  | 'RE_ENGAGED'
  | 'RE_OPENED'
  | 'OUTSIDE_REENGAGEMENT_WINDOW'
  | 'DUPLICATE_CONFLICT'
  | 'IDEMPOTENT_REPLAY';

export interface EnquiryMetadata {
  source: string;
  subSource?: string;
  campaign?: string;
  subCampaign?: string;
  secondaryPhone?: string;
  tertiaryPhone?: string;
  secondaryEmail?: string;
  tertiaryEmail?: string;
  originalSubmissionId?: string;
  countryCode?: string;
  secondaryCountryCode?: string;
  tertiaryCountryCode?: string;
  medium?: string;
  description?: string;
  channelPartner?: string;
  campaignId?: string;
  subCampaignId?: string;
  enquiryDate?: Date;
  details?: Record<string, unknown>;
}

type LeadCreateData = ReturnType<typeof leadCreateSchema.parse>;
type PreloadedLeadOwner = { id: string; profile: { name: string } | null };

const idempotentEnquiryInclude = Prisma.validator<Prisma.EnquiryInclude>()({
  project: { select: { id: true, name: true } },
  lead: {
    include: {
      owner: { select: { id: true, firstName: true, lastName: true } },
      project: { select: { id: true, name: true } },
    },
  },
});
type IdempotentEnquiry = Prisma.EnquiryGetPayload<{ include: typeof idempotentEnquiryInclude }>;

const DEFAULT_REENGAGEMENT_DAYS = 25;

export function leadRequiresRoundRobin(input: Pick<LeadEnquiryInput, 'origin' | 'creatorIsAdmin' | 'importAssignment'>): boolean {
  return input.origin === 'external' || Boolean(input.creatorIsAdmin) || Boolean(input.importAssignment);
}

export interface LeadEnquiryInput {
  tenantId: string;
  userId: string;
  salesUserId?: string;
  /** 'external' = API key, webhook, portal, telephony or import; always Round Robin. */
  origin?: 'user' | 'external';
  /** Creator is an Admin / Super Admin; their leads always go through Round Robin. */
  creatorIsAdmin?: boolean;
  profileName?: string | null;
  expectedLeadId?: string;
  importAssignment?: {
    status: string;
    fallbackOwnerId: string;
    importJobId: string;
    ownerId?: string;
    userType?: RRMemberUserType;
    profileNames?: string[];
  };
  bookedBucketSource?: 'import';
  lead: LeadCreateData;
  enquiry: EnquiryMetadata;
  siteVisit?: { projectId?: string; scheduledAt: Date; notes?: string };
}

function originalSubmissionIdForInput(input: LeadEnquiryInput): string | undefined {
  const submissionId = input.enquiry.originalSubmissionId?.trim();
  return submissionId
    ? `${input.enquiry.source.trim().toUpperCase()}:${submissionId}`
    : undefined;
}

export function leadDuplicateInputForEnquiry(input: LeadEnquiryInput): LeadDuplicateInput {
  return {
    phones: [
      { field: 'phone', value: input.lead.phone, countryCode: input.enquiry.countryCode },
      { field: 'mobile', value: input.lead.mobile, countryCode: input.enquiry.countryCode },
      { field: 'secondaryPhone', value: input.enquiry.secondaryPhone, countryCode: input.enquiry.secondaryCountryCode || input.enquiry.countryCode },
      { field: 'tertiaryPhone', value: input.enquiry.tertiaryPhone, countryCode: input.enquiry.tertiaryCountryCode || input.enquiry.secondaryCountryCode || input.enquiry.countryCode },
    ],
    emails: [
      { field: 'email', value: normalizeLeadEmail(input.lead.email) },
      { field: 'secondaryEmail', value: normalizeLeadEmail(input.enquiry.secondaryEmail) },
      { field: 'tertiaryEmail', value: normalizeLeadEmail(input.enquiry.tertiaryEmail) },
    ],
  };
}

function settingDays(settings: unknown): number {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    return DEFAULT_REENGAGEMENT_DAYS;
  }
  const value = (settings as Record<string, unknown>).reEngagementValidationDays
    ?? (settings as Record<string, unknown>).RE_ENGAGEMENT_VALIDATION_DAYS;
  return Number.isSafeInteger(value) && Number(value) > 0
    ? Number(value)
    : DEFAULT_REENGAGEMENT_DAYS;
}

function normalizeDateParts(date: Date, timezone: string): [number, number, number] {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return [Number(values.year), Number(values.month), Number(values.day)];
}

export function getCalendarDaysBetween(start: Date, end: Date, timezone = 'UTC'): number {
  const [startYear, startMonth, startDay] = normalizeDateParts(start, timezone);
  const [endYear, endMonth, endDay] = normalizeDateParts(end, timezone);
  return Math.floor(
    (Date.UTC(endYear, endMonth - 1, endDay) - Date.UTC(startYear, startMonth - 1, startDay)) /
    86_400_000,
  );
}

export function classifyEnquiryAction(
  status: string,
  daysSinceLost: number | null,
  validationDays: number,
): Exclude<EnquiryAction, 'DUPLICATE_CONFLICT' | 'NEW_LEAD'> {
  if (status !== 'LOST') return 'EXISTING_ACTIVE';
  return daysSinceLost !== null && daysSinceLost >= validationDays
    ? 'RE_ENGAGED'
    : 'OUTSIDE_REENGAGEMENT_WINDOW';
}

async function getLostDate(
  tx: Prisma.TransactionClient,
  lead: { id: string; tenantId: string; lostAt: Date | null; createdAt: Date },
): Promise<Date> {
  if (lead.lostAt) return lead.lostAt;
  const lastLostAudit = await tx.auditLog.findFirst({
    where: {
      tenantId: lead.tenantId,
      leadId: lead.id,
      newValues: { path: ['status'], equals: 'LOST' },
    },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  return lastLostAudit?.createdAt || lead.createdAt;
}

async function getNextLeadNumber(tx: Prisma.TransactionClient, tenantId: string): Promise<string> {
  const sequence = await tx.sequence.upsert({
    where: { tenantId_type: { tenantId, type: 'LEAD' } },
    update: { nextValue: { increment: 1 } },
    create: { tenantId, type: 'LEAD', nextValue: 1 },
  });
  return `LN${String(sequence.nextValue).padStart(6, '0')}`;
}

async function reserveLeadNumbers(tenantId: string, count: number): Promise<string[]> {
  const sequence = await prisma.sequence.upsert({
    where: { tenantId_type: { tenantId, type: 'LEAD' } },
    update: { nextValue: { increment: count } },
    create: { tenantId, type: 'LEAD', nextValue: count },
  });
  const firstValue = sequence.nextValue - count + 1;
  return Array.from({ length: count }, (_, index) => `LN${String(firstValue + index).padStart(6, '0')}`);
}

export function sourceEnumValue(source: string): LeadCreateData['source'] {
  return source.trim() || 'OTHER';
}

export function canonicalizeLeadSource(source: string): string {
  const normalized = source.trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (['FB', 'FB_AD', 'FB_ADS', 'FACEBOOK_AD', 'FACEBOOK_ADS', 'FACEBOOK_LEAD', 'FACEBOOK_LEAD_AD', 'META', 'META_ADS'].includes(normalized)) {
    return 'FACEBOOK';
  }
  return normalized || 'OTHER';
}

function serializeDetails(details: Record<string, unknown> | undefined): Prisma.InputJsonValue | undefined {
  if (!details) return undefined;
  return JSON.parse(JSON.stringify(details)) as Prisma.InputJsonValue;
}

export async function processLeadEnquiry(
  input: LeadEnquiryInput,
  options: {
    transaction?: Prisma.TransactionClient;
    duplicateMatches?: LeadDuplicateMatch[];
    duplicateLocksAcquired?: boolean;
    rejectDuplicates?: boolean;
    phoneOnlyDuplicates?: boolean;
    preferOldestDuplicate?: boolean;
    reservedLeadNumber?: string;
    roundRobinBatchContext?: SalesforceLeadRRBatchContext | null;
    preloadedOwners?: ReadonlyMap<string, PreloadedLeadOwner | null>;
    preloadedProjectIds?: ReadonlySet<string>;
    preloadedProjects?: ReadonlyMap<string, { name: string }>;
    preloadedSubmissionIds?: ReadonlySet<string>;
    priorEnquiriesBySubmissionId?: ReadonlyMap<string, IdempotentEnquiry | null>;
    reservedEnquiryNumber?: string;
  } = {},
) {
  const validationErrors = validateLeadContactInput({
    phones: [
      { field: 'phone', value: input.lead.phone, countryCode: input.enquiry.countryCode },
      { field: 'mobile', value: input.lead.mobile, countryCode: input.enquiry.countryCode },
      { field: 'secondaryPhone', value: input.enquiry.secondaryPhone, countryCode: input.enquiry.secondaryCountryCode || input.enquiry.countryCode },
      { field: 'tertiaryPhone', value: input.enquiry.tertiaryPhone, countryCode: input.enquiry.tertiaryCountryCode || input.enquiry.secondaryCountryCode || input.enquiry.countryCode },
    ],
    emails: [
      { field: 'email', value: input.lead.email },
      { field: 'secondaryEmail', value: input.enquiry.secondaryEmail },
      { field: 'tertiaryEmail', value: input.enquiry.tertiaryEmail },
    ],
  });
  if (validationErrors.length) {
    throw Object.assign(new Error('LEAD_CONTACT_VALIDATION'), { validationErrors });
  }
  const normalizedPhone = normalizeLeadPhone(input.lead.phone, input.enquiry.countryCode)?.e164;
  if (!normalizedPhone) throw new Error('PHONE_REQUIRED');
  const metadata = {
    ...input.enquiry,
    source: canonicalizeLeadSource(input.enquiry.source) || input.lead.source,
    secondaryPhone: input.enquiry.secondaryPhone
      ? normalizeLeadPhone(input.enquiry.secondaryPhone, input.enquiry.secondaryCountryCode || input.enquiry.countryCode)?.e164
      : undefined,
    tertiaryPhone: input.enquiry.tertiaryPhone
      ? normalizeLeadPhone(input.enquiry.tertiaryPhone, input.enquiry.tertiaryCountryCode || input.enquiry.secondaryCountryCode || input.enquiry.countryCode)?.e164
      : undefined,
    countryCode: input.enquiry.countryCode ? `+${input.enquiry.countryCode.replace(/\D/g, '')}` : undefined,
    secondaryCountryCode: input.enquiry.secondaryCountryCode
      ? `+${input.enquiry.secondaryCountryCode.replace(/\D/g, '')}`
      : undefined,
    tertiaryCountryCode: input.enquiry.tertiaryCountryCode
      ? `+${input.enquiry.tertiaryCountryCode.replace(/\D/g, '')}`
      : undefined,
    secondaryEmail: normalizeLeadEmail(input.enquiry.secondaryEmail) || undefined,
    tertiaryEmail: normalizeLeadEmail(input.enquiry.tertiaryEmail) || undefined,
    originalSubmissionId: originalSubmissionIdForInput(input),
  };

  const submissionIdAlreadyChecked = Boolean(
    metadata.originalSubmissionId
    && options.preloadedSubmissionIds?.has(metadata.originalSubmissionId),
  );
  const processInTransaction = async (tx: Prisma.TransactionClient) => {
    if (metadata.originalSubmissionId) {
      if (!submissionIdAlreadyChecked) {
        await tx.$executeRaw(Prisma.sql`
          SELECT pg_advisory_xact_lock(hashtextextended(
            ${`LEAD_SUBMISSION:${input.tenantId}:${metadata.originalSubmissionId}`}, 0
          ))
        `);
      }
      const priorEnquiry = submissionIdAlreadyChecked
        ? options.priorEnquiriesBySubmissionId?.get(metadata.originalSubmissionId) ?? null
        : await tx.enquiry.findFirst({
          where: {
            tenantId: input.tenantId,
            originalSubmissionId: metadata.originalSubmissionId,
          },
          include: idempotentEnquiryInclude,
        });
      if (priorEnquiry) {
        return {
          action: 'IDEMPOTENT_REPLAY' as const,
          lead: priorEnquiry.lead,
          leadId: priorEnquiry.leadId,
          enquiry: priorEnquiry,
        };
      }
    }

    const roundRobinRequired = leadRequiresRoundRobin(input);
    const salesUserId = roundRobinRequired ? undefined : input.salesUserId;
    const importOwnerId = input.importAssignment?.ownerId || input.importAssignment?.fallbackOwnerId;
    const selectedOwner = importOwnerId
      ? options.preloadedOwners
        ? options.preloadedOwners.get(importOwnerId) ?? null
        : await tx.user.findFirst({
          where: { id: importOwnerId, tenantId: input.tenantId, isActive: true },
          select: { id: true, profile: { select: { name: true } } },
        })
      : salesUserId
      ? options.preloadedOwners
        ? options.preloadedOwners.get(salesUserId) ?? null
        : await tx.user.findFirst({
          where: { id: salesUserId, tenantId: input.tenantId, isActive: true },
          select: { id: true, profile: { select: { name: true } } },
        })
      : null;
    if (input.importAssignment && !selectedOwner) throw new Error('IMPORT_OWNER_INVALID');
    if (salesUserId && !/^sales(?:\b|$)/i.test(selectedOwner?.profile?.name || '')) {
      throw new Error('SALES_USER_INVALID');
    }
    const ownerId = selectedOwner?.id || input.userId;
    const ownerProfileName = selectedOwner?.profile?.name || input.profileName || null;

    const ensureActiveProject = async (projectId: string) => {
      if (options.preloadedProjectIds) {
        if (!options.preloadedProjectIds.has(projectId)) throw new Error('INVALID_PROJECT');
        return;
      }
      const project = await tx.project.findFirst({
        where: { id: projectId, tenantId: input.tenantId, isActive: true },
        select: { id: true },
      });
      if (!project) throw new Error('INVALID_PROJECT');
    };

    const enquiryDuplicateInput = leadDuplicateInputForEnquiry(input);
    const duplicateInput = options.phoneOnlyDuplicates
      ? { ...enquiryDuplicateInput, emails: [] }
      : enquiryDuplicateInput;
    if (!options.duplicateLocksAcquired) {
      await acquireLeadDuplicateLocks(tx, input.tenantId, duplicateInput);
    }
    for (const projectId of new Set([input.lead.projectId, input.siteVisit?.projectId].filter(Boolean))) {
      await ensureActiveProject(projectId!);
    }
    const createSiteVisit = async (leadId: string) => {
      if (!input.siteVisit) return null;
      const projectId = input.siteVisit.projectId || input.lead.projectId || null;
      if (!projectId) throw new Error('INVALID_PROJECT');
      await ensureActiveProject(projectId);
      const siteVisitNumber = await getNextSiteVisitNumber(tx, input.tenantId);
      const siteVisit = await tx.siteVisit.create({
        data: {
          tenantId: input.tenantId,
          leadId,
          projectId,
          creatorId: input.userId,
          siteVisitNumber,
          scheduledAt: input.siteVisit.scheduledAt,
          status: 'SCHEDULED',
          notes: input.siteVisit.notes,
        },
        select: { id: true, siteVisitNumber: true, projectId: true, scheduledAt: true, status: true },
      });
      await applySalesforceRuleWrites(tx, {
        tenantId: input.tenantId,
        leadId,
        event: 'site visit created',
        writes: siteVisitCreatedRuleWrites(input.siteVisit.scheduledAt),
      });
      await assignSiteVisitToSVCInTransaction(tx, {
        siteVisitId: siteVisit.id,
        tenantId: input.tenantId,
        actorId: input.userId,
      });
      await tx.auditLog.create({
        data: {
          tenantId: input.tenantId,
          userId: input.userId,
          action: 'SITE_VISIT_CREATED',
          objectType: 'SiteVisit',
          objectId: siteVisit.id,
          newValues: { leadId, scheduledAt: siteVisit.scheduledAt, siteVisitNumber, source: 'GRE' },
        },
      });
      return siteVisit;
    };

    let duplicateMatches = options.duplicateMatches
      || await findLeadDuplicates(tx, input.tenantId, duplicateInput);
    if (options.preferOldestDuplicate && duplicateMatches.length > 1) {
      duplicateMatches = oldestLeadDuplicate(duplicateMatches);
    } else if (duplicateMatches.length > 1) {
      duplicateMatches = oldestPhoneDuplicate(duplicateMatches);
    }
    const matchingIds = duplicateMatches.map((match) => match.lead.id);
    const existingLeads = matchingIds.length
      ? await tx.lead.findMany({
          where: { tenantId: input.tenantId, id: { in: matchingIds } },
          include: {
            owner: { select: { id: true, firstName: true, lastName: true } },
            project: { select: { id: true, name: true } },
          },
        })
      : [];

    if (options.rejectDuplicates && !input.expectedLeadId && duplicateMatches.length) {
      throw Object.assign(new Error('DUPLICATE_LEAD'), {
        code: 'DUPLICATE_LEAD',
        duplicateFields: duplicateLeadFields(duplicateMatches),
      });
    }

    if (existingLeads.length > 1 || duplicateMatches.some((match) => match.ambiguous)) {
      await tx.auditLog.create({
        data: {
          tenantId: input.tenantId,
          userId: input.userId,
          action: 'DUPLICATE_MATCH_AMBIGUOUS',
          objectType: 'LeadDuplicate',
          newValues: {
            leadIds: existingLeads.map((lead) => lead.id),
            matchingFields: duplicateMatches.map((match) => ({
              leadId: match.lead.id,
              fields: match.matchedFields,
            })),
            source: metadata.source,
            projectId: input.lead.projectId || null,
            campaign: metadata.campaign || null,
            at: new Date().toISOString(),
          },
        },
      });
      return {
        action: 'DUPLICATE_CONFLICT' as const,
        leadIds: existingLeads.map((lead) => lead.id),
        duplicateFields: duplicateLeadFields(duplicateMatches),
      };
    }
    if (
      input.expectedLeadId &&
      (existingLeads.length !== 1 || existingLeads[0].id !== input.expectedLeadId)
    ) {
      if (existingLeads.length === 1) {
        await tx.auditLog.create({
          data: {
            tenantId: input.tenantId,
            userId: input.userId,
            leadId: existingLeads[0].id,
            action: 'DUPLICATE_MATCH_REJECTED',
            objectType: 'LeadDuplicate',
            newValues: {
              expectedLeadId: input.expectedLeadId,
              matchedLeadId: existingLeads[0].id,
              matchingFields: duplicateMatches[0]?.matchedFields || [],
              source: metadata.source,
              projectId: input.lead.projectId || null,
              action: 'LINK_TO_DIFFERENT_LEAD_REJECTED',
            },
          },
        });
      }
      return {
        action: 'LEAD_MISMATCH' as const,
        leadIds: existingLeads.map((lead) => lead.id),
        duplicateFields: duplicateLeadFields(duplicateMatches),
      };
    }

    const source = sourceEnumValue(input.lead.source || metadata.source);
    const now = new Date();
    if (existingLeads.length === 1) {
      const existing = existingLeads[0];
      const tenant = await tx.tenant.findUnique({
        where: { id: input.tenantId },
        select: { settings: true, timezone: true },
      });
      const validationDays = settingDays(tenant?.settings);
      const lostDate = existing.status === 'LOST' ? await getLostDate(tx, existing) : null;
      const timezone = tenant?.timezone || 'UTC';
      const daysDifference = lostDate ? getCalendarDaysBetween(lostDate, now, timezone) : null;
      const legacyLeadStatus = asCustomFieldObject(existing.customFields).sf_Lead_Status__c;
      const matchedLifecycle = classifyMatchedLeadLifecycle(existing.status, legacyLeadStatus);
      const isReOpened = matchedLifecycle === 'Re-Opened';
      const classifiedAction = classifyEnquiryAction(existing.status, daysDifference, validationDays);
      const action = isReOpened ? 'RE_OPENED' as const : classifiedAction;
      const proposedLeadType = isReOpened
        ? 'RE_OPENED'
        : classifiedAction === 'OUTSIDE_REENGAGEMENT_WINDOW'
          ? 'OUTSIDE_REENGAGEMENT_WINDOW'
          : 'RE_ENGAGED';
      const proposedEnquiryType = proposedLeadType;
      const enquiryResult = await createEnquiryInTransactionWithStatus(tx, {
        tenantId: input.tenantId,
        leadId: existing.id,
        leadType: proposedLeadType,
        enquiryType: proposedEnquiryType,
        source: metadata.source,
        subSource: metadata.subSource,
        campaignId: metadata.campaignId,
        campaign: metadata.campaign,
        subCampaignId: metadata.subCampaignId,
        subCampaign: metadata.subCampaign,
        projectId: input.lead.projectId || undefined,
        phone: input.lead.phone,
        countryCode: metadata.countryCode,
        secondaryPhone: input.enquiry.secondaryPhone,
        secondaryCountryCode: metadata.secondaryCountryCode,
        tertiaryPhone: input.enquiry.tertiaryPhone,
        tertiaryCountryCode: metadata.tertiaryCountryCode,
        email: input.lead.email,
        secondaryEmail: input.enquiry.secondaryEmail,
        tertiaryEmail: input.enquiry.tertiaryEmail,
        originalSubmissionId: metadata.originalSubmissionId,
        submissionIdAlreadyChecked,
        reservedEnquiryNumber: options.reservedEnquiryNumber,
        medium: metadata.medium,
        description: metadata.description,
        channelPartner: metadata.channelPartner,
        ownerId: existing.ownerId,
        // Allocated_Project__c / type_of_lead__c come from the incoming enquiry, as in Salesforce
        attributes: extractMatchedEnquiryAttributes(existing.customFields, input.lead.customFields),
        details: serializeDetails({
          ...metadata.details,
          previousLeadStatus: existing.status,
        }),
        enquiryDate: metadata.enquiryDate,
        userId: input.userId,
        skipSourceDeduplication: isReOpened,
      });
      const { enquiry, created: enquiryCreated } = enquiryResult;
      const lifecycleType = enquiryCreated
        ? proposedLeadType
        : enquiry.leadType === 'RE_OPENED'
          ? 'RE_OPENED'
          : enquiry.leadType === 'RE_ENGAGED'
            ? 'RE_ENGAGED'
            : null;
      const processReOpened = enquiryCreated && lifecycleType === 'RE_OPENED';
      const processReEngaged = enquiryCreated && lifecycleType === 'RE_ENGAGED';

      const leadUpdates: Prisma.LeadUpdateInput = {};
      const contactOldValues: Record<string, string | null> = {};
      const contactNewValues: Record<string, string> = {};
      if (enquiryCreated) {
        const phoneSlots = [
          { field: 'phone', value: existing.phone, countryCode: existing.countryCode },
          { field: 'mobile', value: existing.mobile, countryCode: existing.countryCode },
          { field: 'secondaryPhone', value: existing.secondaryPhone, countryCode: existing.secondaryCountryCode },
          { field: 'tertiaryPhone', value: existing.tertiaryPhone, countryCode: existing.tertiaryCountryCode },
        ];
        const incomingPhones = [
          { field: 'phone', value: input.lead.phone, countryCode: metadata.countryCode },
          { field: 'mobile', value: input.lead.mobile, countryCode: metadata.countryCode },
          { field: 'secondaryPhone', value: input.enquiry.secondaryPhone, countryCode: metadata.secondaryCountryCode || metadata.countryCode },
          { field: 'tertiaryPhone', value: input.enquiry.tertiaryPhone, countryCode: metadata.tertiaryCountryCode || metadata.secondaryCountryCode || metadata.countryCode },
        ];
        for (const incoming of incomingPhones) {
          const normalized = normalizeLeadPhone(incoming.value, incoming.countryCode);
          if (!normalized) continue;
          const alreadyStored = phoneSlots.some((slot) =>
            normalizeLeadPhone(slot.value, slot.countryCode)?.e164 === normalized.e164,
          );
          if (alreadyStored) continue;
          const slot = phoneSlots.find((candidate) => !candidate.value);
          if (!slot) continue;
          contactOldValues[slot.field] = null;
          contactNewValues[slot.field] = normalized.e164;
          if (slot.field === 'phone') {
            leadUpdates.phone = normalized.e164;
            leadUpdates.countryCode = normalized.countryCode ? `+${normalized.countryCode}` : undefined;
          } else if (slot.field === 'mobile') {
            leadUpdates.mobile = normalized.e164;
            const secondarySlot = phoneSlots.find((candidate) => candidate.field === 'secondaryPhone');
            if (!secondarySlot?.value) {
              leadUpdates.secondaryPhone = normalized.e164;
              leadUpdates.secondaryCountryCode = normalized.countryCode ? `+${normalized.countryCode}` : undefined;
              if (secondarySlot) {
                secondarySlot.value = normalized.e164;
                secondarySlot.countryCode = normalized.countryCode ? `+${normalized.countryCode}` : null;
              }
            }
          } else if (slot.field === 'secondaryPhone') {
            leadUpdates.secondaryPhone = normalized.e164;
            leadUpdates.secondaryCountryCode = normalized.countryCode ? `+${normalized.countryCode}` : undefined;
            const mobileSlot = phoneSlots.find((candidate) => candidate.field === 'mobile');
            if (!mobileSlot?.value) {
              leadUpdates.mobile = normalized.e164;
              if (mobileSlot) {
                mobileSlot.value = normalized.e164;
                mobileSlot.countryCode = normalized.countryCode ? `+${normalized.countryCode}` : null;
              }
            }
          } else {
            leadUpdates.tertiaryPhone = normalized.e164;
            leadUpdates.tertiaryCountryCode = normalized.countryCode ? `+${normalized.countryCode}` : undefined;
          }
          slot.value = normalized.e164;
          slot.countryCode = normalized.countryCode ? `+${normalized.countryCode}` : null;
        }

        const emailSlots = [
          { field: 'email', value: existing.email },
          { field: 'secondaryEmail', value: existing.secondaryEmail },
          { field: 'tertiaryEmail', value: existing.tertiaryEmail || existing.alternateEmail },
        ];
        const incomingEmails = [
          input.lead.email,
          input.enquiry.secondaryEmail,
          input.enquiry.tertiaryEmail,
        ];
        for (const incoming of incomingEmails) {
          const normalized = normalizeLeadEmail(incoming);
          if (!normalized || emailSlots.some((slot) => normalizeLeadEmail(slot.value) === normalized)) continue;
          const slot = emailSlots.find((candidate) => !candidate.value);
          if (!slot) continue;
          contactOldValues[slot.field] = null;
          contactNewValues[slot.field] = normalized;
          if (slot.field === 'email') leadUpdates.email = normalized;
          else if (slot.field === 'secondaryEmail') leadUpdates.secondaryEmail = normalized;
          else leadUpdates.tertiaryEmail = normalized;
          slot.value = normalized;
        }
        leadUpdates.lastSource = metadata.source;
        leadUpdates.lastSubSource = metadata.subSource || null;
        leadUpdates.lastCampaign = metadata.campaign || null;
        leadUpdates.lastEnquiryAt = now;
        leadUpdates.enquiryCount = { increment: 1 };
        if (!existing.firstCampaign && metadata.campaign) leadUpdates.firstCampaign = metadata.campaign;
      }
      if (enquiryCreated && processReOpened) {
        Object.assign(leadUpdates, {
          status: 'NEW',
          leadType: 'RE_OPENED',
          lostAt: null,
          ownerId: existing.ownerId,
          ...(input.lead.projectId ? { projectId: input.lead.projectId } : {}),
          ...(metadata.campaign ? { campaign: metadata.campaign } : {}),
          ...(metadata.subSource ? { leadSubSource: metadata.subSource } : {}),
        });
      } else if (enquiryCreated && processReEngaged) {
        leadUpdates.leadType = 'RE_ENGAGED';
        leadUpdates.lastReEngagedAt = now;
      }
      if (Object.keys(leadUpdates).length) {
        await tx.lead.update({ where: { id: existing.id }, data: leadUpdates });
      }
      if (Object.keys(contactNewValues).length) {
        await tx.auditLog.create({
          data: {
            tenantId: input.tenantId,
            userId: input.userId,
            leadId: existing.id,
            action: 'LEAD_CONTACT_DETAILS_SYNCHRONIZED',
            objectType: 'Lead',
            objectId: existing.id,
            oldValues: contactOldValues,
            newValues: contactNewValues,
          },
        });
      }
      if (enquiryCreated && lifecycleType) {
        await tagLeadEnquiryAttribution(tx, {
          tenantId: input.tenantId,
          leadId: existing.id,
          source: metadata.source,
          subSource: metadata.subSource,
          campaign: metadata.campaign,
          campaignId: metadata.campaignId,
          subCampaignId: metadata.subCampaignId,
          projectId: input.lead.projectId || undefined,
          countryCode: metadata.countryCode,
          country: input.lead.country,
          secondaryPhone: metadata.secondaryPhone,
          secondaryCountryCode: metadata.secondaryCountryCode,
          tertiaryPhone: metadata.tertiaryPhone,
          secondaryEmail: metadata.secondaryEmail,
          channelPartner: metadata.channelPartner,
          occurredAt: now,
          lifecycleType: lifecycleType === 'RE_OPENED' ? 'Re-Opened' : 'Re-Engaged',
          isReEngaged: processReEngaged,
          isReOpened: processReOpened,
        });
      }
      if (processReOpened) {
        await applyReopenedLeadSideEffects(tx, {
          tenantId: input.tenantId,
          leadId: existing.id,
          previousCustomFields: existing.customFields,
        });
      }
      if (enquiryCreated) {
        await tx.auditLog.create({
          data: {
            tenantId: input.tenantId,
            userId: input.userId,
            leadId: existing.id,
            action: processReOpened ? 'LEAD_REOPENED' : processReEngaged ? 'RE_ENGAGED' : 'DUPLICATE_ENQUIRY_LINKED',
            objectType: 'Enquiry',
            objectId: enquiry.id,
            oldValues: { status: existing.status, leadType: existing.leadType, ownerId: existing.ownerId },
            newValues: {
              leadId: existing.id,
              enquiryId: enquiry.id,
              previousLeadStatus: existing.status,
              newLeadStatus: processReOpened || action === 'RE_ENGAGED' ? 'NEW' : existing.status,
              previousLeadType: existing.leadType,
              newLeadType: processReOpened ? 'RE_OPENED' : 'RE_ENGAGED',
              previousOwnerId: existing.ownerId,
              newOwnerId: ownerId,
              matchingFields: duplicateMatches.find((match) => match.lead.id === existing.id)?.matchedFields || [],
              source: metadata.source,
              subSource: metadata.subSource || null,
              campaign: metadata.campaign || null,
              projectId: input.lead.projectId || null,
              at: now.toISOString(),
              action: processReOpened ? 'RE_OPENED' : 'RELATED_SOURCE_LINKED',
            },
          },
        });
      }

      let assignment: unknown = null;
      let assignmentWarning: string | undefined;
      let noEligibleRoundRobinMember = false;
      if (enquiryCreated && processReOpened) {
        const projectId = input.lead.projectId || existing.projectId;
        // Salesforce: the re-open update sets the Main Lead to 'New Enquiry' with Lead_Assigned__c = false
        // (RelatedSourceHandler.cls:330-331), which runs Pre Sales round robin whoever created the enquiry
        // (SLeadTrigger.trigger:181-182, 328-335).
        const userType = 'Pre Sales' as const;
        try {
          assignment = await assignLeadToProjectRoundRobinInTransaction(tx, {
            tenantId: input.tenantId,
            leadId: existing.id,
            projectId,
            userType,
            actorId: input.userId,
            reason: `Lost lead reopened and assigned to ${userType} round robin`,
            roundRobinBatchContext: options.roundRobinBatchContext,
          });
        } catch (error) {
          if (!(error instanceof Error)) throw error;
          if (error.message === 'RR_PROJECT_REQUIRED') {
            assignmentWarning = 'No project is configured for this reopened lead; round-robin assignment is pending.';
          } else if (error.message === `RR_QUEUE_NOT_CONFIGURED:${userType}`) {
            assignmentWarning = `No ${userType} round-robin queue is configured; assignment is pending.`;
          } else if (error.message === `NO_ELIGIBLE_RR_MEMBER:${userType}`) {
            noEligibleRoundRobinMember = true;
            assignmentWarning = `No eligible ${userType} round-robin member is available; assignment is pending.`;
          } else {
            throw error;
          }
        }
        if (!assignment && !noEligibleRoundRobinMember && getReopenedRoundRobinUserType(input.profileName) === 'Sales' && existing.ownerId !== input.userId) {
          // Salesforce: when round robin finds nobody the Main Lead keeps the duplicate lead's owner
          // (RelatedSourceHandler.cls:369 ld.OwnerId = nld.OwnerId); a Sales user's own lead is not round-robined,
          // so that owner is the Sales user (SLeadTrigger.trigger:116-121).
          const reopened = await tx.lead.update({
            where: { id: existing.id },
            data: { ownerId: input.userId },
            select: { status: true, customFields: true },
          });
          await moveScheduledChildrenToLeadOwner(tx, {
            tenantId: input.tenantId,
            leadId: existing.id,
            newOwnerId: input.userId,
            leadStatus: reopened.status,
            customFields: reopened.customFields,
          });
          assignmentWarning = assignmentWarning ? `${assignmentWarning} The lead stays with the Sales user who created the enquiry.` : undefined;
        }
        const assignedLead = await tx.lead.findUnique({
          where: { id: existing.id },
          select: { ownerId: true, customFields: true },
        });
        if (assignment && assignedLead) {
          await tx.lead.update({
            where: { id: existing.id },
            data: {
              customFields: updateSalesforceCustomFields(assignedLead.customFields, {
                Lead_Assigned__c: true,
              }),
            },
          });
        }
        if (assignedLead?.ownerId !== existing.ownerId && !assignment) {
          const newOwner = assignedLead?.ownerId
            ? await tx.user.findUnique({ where: { id: assignedLead.ownerId }, select: { profile: { select: { name: true } } } })
            : null;
          await createOwnerHistory({
            tenantId: input.tenantId,
            leadId: existing.id,
            previousOwnerId: existing.ownerId,
            newOwnerId: assignedLead?.ownerId || null,
            previousProfile: null,
            newProfile: newOwner?.profile?.name || null,
            previousStatus: existing.status,
            newStatus: 'NEW',
            handoffReason: 'Lead re-engaged and assigned',
            changedById: input.userId,
          }, tx);
        }
      }

      if (enquiryCreated) {
        await tx.auditLog.create({
          data: {
            tenantId: input.tenantId,
            userId: input.userId,
            leadId: existing.id,
            action: processReOpened ? 'LEAD_REOPENED' : processReEngaged ? 'RE_ENGAGED' : 'ENQUIRY_RECEIVED',
            objectType: 'Lead',
            objectId: existing.id,
            oldValues: { status: existing.status, source: existing.source, ownerId: existing.ownerId },
            newValues: {
              status: processReOpened || action === 'RE_ENGAGED' ? 'NEW' : existing.status,
              leadAction: action,
              source: metadata.source,
              subSource: metadata.subSource || null,
              campaign: metadata.campaign || null,
              validationDays,
              daysDifference,
            },
          },
        });
      }
      const siteVisit = enquiryCreated ? await createSiteVisit(existing.id) : null;
      const lead = await tx.lead.findUnique({
        where: { id: existing.id },
        include: {
          owner: { select: { id: true, firstName: true, lastName: true } },
          project: { select: { id: true, name: true } },
        },
      });
      return {
        action,
        lead,
        leadId: existing.id,
        enquiry,
        validationDays,
        daysDifference,
        assignment,
        assignmentWarning,
        siteVisit,
      };
    }

    const leadNumber = options.reservedLeadNumber ?? await getNextLeadNumber(tx, input.tenantId);
    const newLead = await tx.lead.create({
      data: {
        tenantId: input.tenantId,
        creatorId: input.userId,
        leadNumber,
        firstName: input.lead.firstName || undefined,
        lastName: input.lead.lastName,
        salutation: input.lead.salutation || undefined,
        title: input.lead.title || undefined,
        email: normalizeLeadEmail(input.lead.email) || undefined,
        phone: normalizedPhone,
        countryCode: metadata.countryCode,
        mobile: input.lead.mobile
          ? normalizeLeadPhone(input.lead.mobile, metadata.countryCode)?.e164
          : metadata.secondaryPhone,
        secondaryPhone: metadata.secondaryPhone,
        secondaryCountryCode: metadata.secondaryCountryCode,
        tertiaryPhone: metadata.tertiaryPhone,
        tertiaryCountryCode: metadata.tertiaryCountryCode,
        secondaryEmail: metadata.secondaryEmail,
        tertiaryEmail: metadata.tertiaryEmail,
        website: input.lead.website || undefined,
        company: input.lead.company,
        industry: input.lead.industry || undefined,
        annualRevenue: input.lead.annualRevenue || undefined,
        numberOfEmployees: input.lead.numberOfEmployees || undefined,
        source,
        lastSource: metadata.source,
        firstCampaign: input.lead.firstCampaign || metadata.campaign,
        lastEnquiryAt: now,
        enquiryCount: 1,
        leadType: 'ORIGINAL',
        firstSubSource: metadata.subSource,
        lastSubSource: metadata.subSource,
        lastCampaign: input.lead.lastCampaign || metadata.subCampaign || metadata.campaign,
        status: (input.importAssignment?.status || 'NEW') as Prisma.LeadCreateInput['status'],
        rating: input.lead.rating || undefined,
        leadInterest: input.lead.leadInterest || undefined,
        description: input.lead.description || undefined,
        street: input.lead.street || undefined,
        city: input.lead.city || undefined,
        stateProvince: input.lead.stateProvince || undefined,
        country: input.lead.country || undefined,
        postalCode: input.lead.postalCode || undefined,
        score: input.lead.score || 0,
        budget: input.lead.budget || undefined,
        ownerId,
        projectId: input.lead.projectId || undefined,
        importJobId: input.importAssignment?.importJobId,
        customFields: mergeOperationalLeadCustomFields(input.lead.customFields, {
          source,
          status: input.importAssignment?.status || 'NEW',
          rating: input.lead.rating || null,
          description: input.lead.description || null,
          score: input.lead.score ?? 0,
        }),
      },
      include: {
        owner: { select: { id: true, firstName: true, lastName: true } },
        project: { select: { id: true, name: true } },
      },
    });
    await tagLeadEnquiryAttribution(tx, {
      tenantId: input.tenantId,
      leadId: newLead.id,
      source: metadata.source,
      subSource: metadata.subSource,
      campaign: metadata.campaign,
      campaignId: metadata.campaignId,
      subCampaignId: metadata.subCampaignId,
      projectId: input.lead.projectId || undefined,
      countryCode: metadata.countryCode,
      country: input.lead.country,
      secondaryPhone: metadata.secondaryPhone,
      secondaryCountryCode: metadata.secondaryCountryCode,
      tertiaryPhone: metadata.tertiaryPhone,
      secondaryEmail: metadata.secondaryEmail,
      channelPartner: metadata.channelPartner,
      occurredAt: now,
      lifecycleType: 'Fresh',
      isLeadCreation: true,
      ...(options.preloadedProjects ? {
        preloaded: {
          leadCustomFields: newLead.customFields,
          projectName: input.lead.projectId
            ? options.preloadedProjects.get(input.lead.projectId)?.name ?? null
            : null,
        },
      } : {}),
    });
    await createOwnerHistory({
      tenantId: input.tenantId,
      leadId: newLead.id,
      previousOwnerId: null,
      newOwnerId: ownerId,
      previousProfile: null,
      newProfile: ownerProfileName,
      previousStatus: null,
      newStatus: input.importAssignment?.status || 'NEW',
      handoffReason: input.importAssignment
        ? `Imported with status ${input.importAssignment.status}`
        : 'Lead Created',
      changedById: input.userId,
    }, tx, { skipCurrentLookup: true });
    let assignment: unknown = null;
    let assignmentWarning: string | undefined;
    const isBookedStatus = newLead.status === 'BOOKED';
    const isBookedImport = input.importAssignment?.status.toUpperCase() === 'BOOKED'
      || (input.bookedBucketSource === 'import' && isBookedStatus);
    if (input.importAssignment) {
      if (!isBookedStatus && !input.importAssignment.ownerId && input.importAssignment.userType && newLead.projectId) {
        try {
          assignment = await assignLeadToProjectRoundRobinInTransaction(tx, {
            tenantId: input.tenantId,
            leadId: newLead.id,
            projectId: newLead.projectId,
            userType: input.importAssignment.userType,
            actorId: input.userId,
            reason: `Imported lead assigned by ${input.importAssignment.userType} round robin`,
            profileNames: input.importAssignment.profileNames,
            roundRobinBatchContext: options.roundRobinBatchContext,
          });
        } catch (error) {
          if (
            error instanceof Error &&
            (error.message.startsWith('RR_QUEUE_NOT_CONFIGURED:')
              || error.message.startsWith('NO_ELIGIBLE_RR_MEMBER:')
              || error.message === 'RR_PROJECT_REQUIRED')
          ) {
            assignmentWarning = 'No eligible project round-robin member was available; assignment is pending and the lead remains assigned to the tenant administrator fallback.';
          } else {
            throw error;
          }
        }
      }
    } else if (roundRobinRequired && !isBookedStatus) {
      try {
        assignment = await assignLeadToProjectRoundRobinInTransaction(tx, {
          tenantId: input.tenantId,
          leadId: newLead.id,
          projectId: newLead.projectId,
          userType: 'Pre Sales',
          actorId: input.userId,
          reason: 'New lead assigned to Pre Sales round robin',
          roundRobinBatchContext: options.roundRobinBatchContext,
        });
      } catch (error) {
        if (
          !(error instanceof Error) ||
          !(
            error.message === 'NO_ELIGIBLE_USER' ||
            error.message === 'RR_PROJECT_REQUIRED' ||
            error.message === 'RR_QUEUE_NOT_ACTIVE' ||
            error.message === 'RR_QUEUE_NOT_CONFIGURED:Pre Sales' ||
            error.message === 'NO_ELIGIBLE_RR_MEMBER:Pre Sales'
          )
        ) {
          throw error;
        }
        assignmentWarning = 'There is no eligible Sales user (Pre Sales) available; assignment is pending and the lead remains assigned to its current owner.';
      }
    }
    if (isBookedStatus) {
      await moveLeadToBookedBucket(
        newLead.id,
        isBookedImport ? 'import' : input.bookedBucketSource || 'api',
        tx,
        input.userId,
      );
    }
    // Salesforce SLeadTrigger before insert + Dubai_Lead_Update flow (see salesforceLeadRules.ts).
    // SLeadTrigger:51-58 rewrites 'fb'/'ig' before First/Last source are copied (lines 78-81). The CRM stores
    // sources in canonical form (canonicalizeLeadSource), so the alias is applied to the raw value and canonicalised.
    const aliasedSource = canonicalizeLeadSource(
      salesforceSourceAlias(input.enquiry.source, creatorTakesAdminBranch(input.profileName, input.origin)),
    );
    const sourceAliasWrites = aliasedSource && aliasedSource !== metadata.source
      ? ['Lead_source__c', 'First_Source_Of_Enquiry__c', 'Last_Source_Of_Enquiry__c'].map((field) => ({
          ruleId: SALESFORCE_LEAD_RULES.sourceAlias.id,
          field,
          value: aliasedSource,
        }))
      : [];
    await applySalesforceRuleWrites(tx, {
      tenantId: input.tenantId,
      leadId: newLead.id,
      event: 'lead created',
      writes: [...sourceAliasWrites, ...leadCreateRuleWrites({
        customFields: input.lead.customFields as Prisma.JsonValue | undefined,
        creatorId: input.userId,
        creatorProfileName: input.profileName,
        origin: input.origin,
        secondaryPhone: metadata.secondaryPhone,
        secondaryCountryCode: metadata.secondaryCountryCode,
        tertiaryPhone: metadata.tertiaryPhone,
        tertiaryCountryCode: metadata.tertiaryCountryCode,
        now,
      })],
    });
    const assignedLead = await tx.lead.findUniqueOrThrow({
      where: { id: newLead.id },
      include: {
        owner: { select: { id: true, firstName: true, lastName: true } },
        project: { select: { id: true, name: true } },
      },
    });
    const enquiry = await createEnquiryInTransaction(tx, {
      tenantId: input.tenantId,
      leadId: newLead.id,
      leadType: 'ORIGINAL',
      enquiryType: 'ORIGINAL',
      source: metadata.source,
      subSource: metadata.subSource,
      campaignId: metadata.campaignId,
      campaign: metadata.campaign,
      subCampaignId: metadata.subCampaignId,
      subCampaign: metadata.subCampaign,
      projectId: input.lead.projectId,
      phone: input.lead.phone,
      secondaryPhone: metadata.secondaryPhone,
      tertiaryPhone: metadata.tertiaryPhone,
      countryCode: metadata.countryCode,
      secondaryCountryCode: metadata.secondaryCountryCode,
      tertiaryCountryCode: metadata.tertiaryCountryCode,
      email: input.lead.email,
      secondaryEmail: input.enquiry.secondaryEmail,
      tertiaryEmail: input.enquiry.tertiaryEmail,
      originalSubmissionId: metadata.originalSubmissionId,
      submissionIdAlreadyChecked,
      reservedEnquiryNumber: options.reservedEnquiryNumber,
      medium: metadata.medium,
      description: metadata.description,
      channelPartner: metadata.channelPartner,
      ownerId: assignedLead.ownerId,
      attributes: extractEnquiryAttributes(input.lead.customFields),
      details: serializeDetails(metadata.details),
      enquiryDate: metadata.enquiryDate,
      userId: input.userId,
    });
    await tx.auditLog.create({
      data: {
        tenantId: input.tenantId,
        userId: input.userId,
        leadId: newLead.id,
        action: 'CREATE',
        objectType: 'Lead',
        objectId: newLead.id,
        newValues: {
          ...input.lead,
          source: metadata.source,
          enquiryType: 'ORIGINAL',
          assignedTo: assignedLead.owner ? `${assignedLead.owner.firstName} ${assignedLead.owner.lastName}` : null,
        },
      },
    });
    const siteVisit = await createSiteVisit(newLead.id);
    return {
      action: 'NEW_LEAD' as const,
      lead: assignedLead,
      leadId: newLead.id,
      assignment,
      assignmentWarning,
      siteVisit,
      enquiry,
    };
  };
  return options.transaction
    ? processInTransaction(options.transaction)
    : prisma.$transaction(processInTransaction);
}

export async function processLeadEnquiryBatch(
  inputs: LeadEnquiryInput[],
  options: { rejectDuplicates?: boolean } = {},
) {
  if (!inputs.length) return [];
  const tenantIds = new Set(inputs.map((input) => input.tenantId));
  if (tenantIds.size !== 1) throw new Error('LEAD_IMPORT_TENANT_MISMATCH');

  const getRoundRobinUserTypes = () => {
    const userTypes = new Set<RRMemberUserType>();
    for (const input of inputs) {
      const assignment = input.importAssignment;
      if (assignment) {
        if (!assignment.ownerId && assignment.status.toUpperCase() !== 'BOOKED' && assignment.userType) {
          userTypes.add(assignment.userType);
        }
      } else if (
        leadRequiresRoundRobin(input)
        && input.lead.projectId
        && String(input.lead.status || '').toUpperCase() !== 'BOOKED'
      ) {
        userTypes.add('Pre Sales');
      }
    }
    return [...userTypes];
  };
  const isExpiredTransaction = (error: unknown) =>
    error instanceof Prisma.PrismaClientKnownRequestError
    && error.code === 'P2028'
    && /transaction already closed|expired transaction|timeout/i.test(error.message);
  const isPrismaImportFailure = (error: unknown) =>
    error instanceof Error
    && (error.name.startsWith('PrismaClient')
      || ('code' in error && typeof error.code === 'string' && /^P\d{4}$/.test(error.code)));
  const errorMessage = (error: unknown) => {
    if (
      typeof error === 'object'
      && error !== null
      && 'validationErrors' in error
      && Array.isArray(error.validationErrors)
      && typeof error.validationErrors[0]?.message === 'string'
    ) {
      return error.validationErrors[0].message;
    }
    return error instanceof Error ? error.message : 'Invalid row';
  };

  const processBatch = async (
    batchInputs: LeadEnquiryInput[],
  ): Promise<Array<Awaited<ReturnType<typeof processLeadEnquiry>> | { action: 'FAILED'; error: string }>> => {
    // Reserve outside the transaction to keep sequence-row contention short.
    const reservedLeadNumbers = await reserveLeadNumbers(batchInputs[0].tenantId, batchInputs.length);
    const reservedEnquiryNumbers = await reserveEnquiryNumbers(batchInputs[0].tenantId, batchInputs.length);
    const duplicateInputs = batchInputs.map(leadDuplicateInputForEnquiry);
    const allContacts = {
      phones: duplicateInputs.flatMap((input) => input.phones),
      emails: duplicateInputs.flatMap((input) => input.emails),
    };
    const ownerIds = [...new Set(batchInputs.flatMap((input) => {
      const ownerId = input.importAssignment?.ownerId
        || input.importAssignment?.fallbackOwnerId
        || input.salesUserId;
      return ownerId ? [ownerId] : [];
    }))];
    const projectIds = [...new Set(batchInputs.flatMap((input) =>
      [input.lead.projectId, input.siteVisit?.projectId].filter((id): id is string => Boolean(id)),
    ))];
    const submissionIdCounts = new Map<string, number>();
    for (const input of batchInputs) {
      const submissionId = originalSubmissionIdForInput(input);
      if (submissionId) submissionIdCounts.set(submissionId, (submissionIdCounts.get(submissionId) || 0) + 1);
    }
    const uniqueSubmissionIds = [...submissionIdCounts]
      .filter(([, count]) => count === 1)
      .map(([submissionId]) => submissionId);

    try {
      return await prisma.$transaction(async (tx) => {
        await acquireLeadDuplicateLocks(tx, batchInputs[0].tenantId, allContacts);
        const batchMatches = await findLeadDuplicatesBatch(tx, batchInputs[0].tenantId, duplicateInputs);
        const [owners, projects] = await Promise.all([
          ownerIds.length
            ? tx.user.findMany({
              where: { id: { in: ownerIds }, tenantId: batchInputs[0].tenantId, isActive: true },
              select: { id: true, profile: { select: { name: true } } },
            })
            : Promise.resolve([]),
          projectIds.length
            ? tx.project.findMany({
              where: { id: { in: projectIds }, tenantId: batchInputs[0].tenantId, isActive: true },
              select: { id: true, name: true },
            })
            : Promise.resolve([]),
        ]);
        const preloadedOwners = new Map<string, PreloadedLeadOwner | null>(ownerIds.map((id) => [id, null]));
        for (const owner of owners) preloadedOwners.set(owner.id, owner);
        const preloadedProjects = new Map(projects.map((project) => [project.id, { name: project.name }]));
        const preloadedProjectIds = new Set(preloadedProjects.keys());
        const preloadedSubmissionIds = new Set(uniqueSubmissionIds);
        const priorEnquiriesBySubmissionId = new Map<string, IdempotentEnquiry | null>(
          uniqueSubmissionIds.map((submissionId) => [submissionId, null]),
        );
        if (uniqueSubmissionIds.length) {
          const submissionLocks = [...uniqueSubmissionIds]
            .sort()
            .map((submissionId) => Prisma.sql`(${`LEAD_SUBMISSION:${batchInputs[0].tenantId}:${submissionId}`})`);
          await tx.$executeRaw(Prisma.sql`
            SELECT pg_advisory_xact_lock(hashtextextended(submission_lock.lock_key, 0))
            FROM (VALUES ${Prisma.join(submissionLocks)}) AS submission_lock(lock_key)
            ORDER BY submission_lock.lock_key
          `);
          const priorEnquiries = await tx.enquiry.findMany({
            where: {
              tenantId: batchInputs[0].tenantId,
              originalSubmissionId: { in: uniqueSubmissionIds },
            },
            include: idempotentEnquiryInclude,
          });
          for (const enquiry of priorEnquiries) {
            if (enquiry.originalSubmissionId) {
              priorEnquiriesBySubmissionId.set(enquiry.originalSubmissionId, enquiry);
            }
          }
        }
        const rrBatchContext = await createSalesforceLeadRRBatchContext(
          tx,
          batchInputs[0].tenantId,
          getRoundRobinUserTypes(),
        );
        const seenContactKeys = new Set<string>();
        const results: Array<Awaited<ReturnType<typeof processLeadEnquiry>> | { action: 'FAILED'; error: string }> = [];
        for (let index = 0; index < batchInputs.length; index += 1) {
          const input = batchInputs[index];
          const inputKeys = new Set(duplicateInputs[index].phones.flatMap((phone) => {
            const normalized = normalizeLeadPhone(phone.value, phone.countryCode);
            return normalized ? [`PHONE:${normalized.e164}`] : [];
          }).concat(duplicateInputs[index].emails.flatMap((email) => {
            const normalized = normalizeLeadEmail(email.value);
            return normalized ? [`EMAIL:${normalized}`] : [];
          })));
          const rrEventCount = rrBatchContext?.assignmentEvents.length ?? 0;
          await tx.$executeRaw`SAVEPOINT lead_import_row`;
          try {
            const overlapsPriorInput = [...inputKeys].some((key) => seenContactKeys.has(key));
            const duplicateMatches = overlapsPriorInput
              ? await findLeadDuplicates(tx, input.tenantId, duplicateInputs[index])
              : batchMatches[index];
            const result = await processLeadEnquiry(input, {
              transaction: tx,
              duplicateMatches,
              duplicateLocksAcquired: true,
              rejectDuplicates: options.rejectDuplicates,
              reservedLeadNumber: reservedLeadNumbers[index],
              reservedEnquiryNumber: reservedEnquiryNumbers[index],
              roundRobinBatchContext: rrBatchContext,
              preloadedOwners,
              preloadedProjectIds,
              preloadedProjects,
              preloadedSubmissionIds,
              priorEnquiriesBySubmissionId,
            });
            await tx.$executeRaw`RELEASE SAVEPOINT lead_import_row`;
            results.push(result);
            for (const key of inputKeys) seenContactKeys.add(key);
          } catch (error) {
            const duplicateFields = error instanceof Error
              && 'code' in error
              && error.code === 'DUPLICATE_LEAD'
              && 'duplicateFields' in error
              && Array.isArray(error.duplicateFields)
              ? error.duplicateFields.filter((field): field is 'phone' | 'email' =>
                field === 'phone' || field === 'email',
              )
              : null;
            await tx.$executeRaw`ROLLBACK TO SAVEPOINT lead_import_row`;
            await tx.$executeRaw`RELEASE SAVEPOINT lead_import_row`;
            rollbackSalesforceLeadRRBatchAssignments(rrBatchContext, rrEventCount);
            if (isPrismaImportFailure(error)) throw error;
            if (duplicateFields) {
              results.push({
                action: 'DUPLICATE_CONFLICT',
                leadIds: [],
                duplicateFields,
              });
              for (const key of inputKeys) seenContactKeys.add(key);
            } else {
              results.push({ action: 'FAILED', error: errorMessage(error) });
            }
          }
        }
        await persistSalesforceLeadRRBatchContext(tx, rrBatchContext);
        return results;
      }, { maxWait: 10000, timeout: 180000 });
    } catch (error) {
      if (!isExpiredTransaction(error)) throw error;
      if (batchInputs.length > 1) {
        const midpoint = Math.ceil(batchInputs.length / 2);
        const firstHalf = await processBatch(batchInputs.slice(0, midpoint));
        const secondHalf = await processBatch(batchInputs.slice(midpoint));
        return [...firstHalf, ...secondHalf];
      }
      throw error;
    }
  };

  return processBatch(inputs);
}