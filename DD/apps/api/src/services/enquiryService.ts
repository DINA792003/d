import type { Prisma } from '@prisma/client';
import { prisma } from '@dct-crm/db';
import { DEFAULT_CRM_TIMEZONE, formatCRMDateTime } from '@dct-crm/shared';
import { getTenantTimezone } from './tenantTimezone';
import { normalizeLeadEmail, normalizeLeadPhone } from './leadDuplicateDetection';

type Db = Prisma.TransactionClient | typeof prisma;

export interface CreateEnquiryInput {
  tenantId: string;
  leadId: string;
  leadType: string;
  enquiryType: string;
  source: string;
  subSource?: string | null;
  campaignId?: string | null;
  campaign?: string | null;
  subCampaignId?: string | null;
  subCampaign?: string | null;
  projectId?: string | null;
  phone?: string | null;
  secondaryPhone?: string | null;
  tertiaryPhone?: string | null;
  countryCode?: string | null;
  secondaryCountryCode?: string | null;
  tertiaryCountryCode?: string | null;
  email?: string | null;
  secondaryEmail?: string | null;
  tertiaryEmail?: string | null;
  originalSubmissionId?: string | null;
  submissionIdAlreadyChecked?: boolean;
  reservedEnquiryNumber?: string;
  medium?: string | null;
  description?: string | null;
  channelPartner?: string | null;
  details?: Prisma.InputJsonValue;
  attributes?: Record<string, string | boolean>;
  ownerId?: string | null;
  enquiryDate?: Date;
  userId: string;
  skipSourceDeduplication?: boolean;
}

function inferCountryCode(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return '91';
  return digits.length > 10 ? digits.slice(0, digits.length - 10) : null;
}

async function nextEnquiryNumber(db: Db, tenantId: string): Promise<string> {
  const latest = await db.enquiry.findFirst({
    where: { tenantId },
    orderBy: { enquiryNumber: 'desc' },
    select: { enquiryNumber: true },
  });
  const latestNumber = Number(latest?.enquiryNumber.match(/^ENQ-(\d+)$/)?.[1] || 100000);
  const sequence = await db.sequence.upsert({
    where: { tenantId_type: { tenantId, type: 'ENQUIRY' } },
    update: { nextValue: { increment: 1 } },
    create: { tenantId, type: 'ENQUIRY', nextValue: Math.max(100000, latestNumber) + 1 },
  });
  return `ENQ-${String(sequence.nextValue).padStart(6, '0')}`;
}

export async function reserveEnquiryNumbers(tenantId: string, count: number): Promise<string[]> {
  if (count < 1) return [];
  const latest = await prisma.enquiry.findFirst({
    where: { tenantId },
    orderBy: { enquiryNumber: 'desc' },
    select: { enquiryNumber: true },
  });
  const latestNumber = Number(latest?.enquiryNumber.match(/^ENQ-(\d+)$/)?.[1] || 100000);
  const sequence = await prisma.sequence.upsert({
    where: { tenantId_type: { tenantId, type: 'ENQUIRY' } },
    update: { nextValue: { increment: count } },
    create: { tenantId, type: 'ENQUIRY', nextValue: Math.max(100000, latestNumber) + count },
  });
  const firstValue = sequence.nextValue - count + 1;
  return Array.from({ length: count }, (_, index) =>
    `ENQ-${String(firstValue + index).padStart(6, '0')}`,
  );
}

export async function createEnquiryInTransactionWithStatus(
  db: Prisma.TransactionClient,
  input: CreateEnquiryInput,
) {
  const countryCode = input.countryCode || inferCountryCode(input.phone);
  const secondaryCountryCode = input.secondaryCountryCode || inferCountryCode(input.secondaryPhone) || countryCode;
  const tertiaryCountryCode = input.tertiaryCountryCode || secondaryCountryCode || countryCode;
  const normalizedPhones = [
    normalizeLeadPhone(input.phone, countryCode),
    normalizeLeadPhone(input.secondaryPhone, secondaryCountryCode),
    normalizeLeadPhone(input.tertiaryPhone, tertiaryCountryCode),
  ];
  const normalizedEmails = [input.email, input.secondaryEmail, input.tertiaryEmail]
    .map((email) => normalizeLeadEmail(email))
    .filter((email): email is string => Boolean(email));
  const existingSubmission = input.originalSubmissionId && !input.submissionIdAlreadyChecked
    ? await db.enquiry.findFirst({
        where: {
          tenantId: input.tenantId,
          originalSubmissionId: input.originalSubmissionId,
        },
        include: { project: { select: { id: true, name: true } } },
      })
    : null;
  if (existingSubmission) return { enquiry: existingSubmission, created: false };

  const existingSources = input.originalSubmissionId || input.skipSourceDeduplication
    ? []
    : await db.enquiry.findMany({
        where: {
          tenantId: input.tenantId,
          leadId: input.leadId,
          source: input.source,
          subSource: input.subSource || null,
          campaignId: input.campaignId || null,
          campaign: input.campaign || null,
          projectId: input.projectId || null,
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: {
          id: true,
          phone: true,
          secondaryPhone: true,
          tertiaryPhone: true,
          countryCode: true,
          secondaryCountryCode: true,
          tertiaryCountryCode: true,
          email: true,
          secondaryEmail: true,
          tertiaryEmail: true,
        },
      });
  const existingSource = existingSources.find((source) => {
    const sourcePhones = [
      normalizeLeadPhone(source.phone, source.countryCode),
      normalizeLeadPhone(source.secondaryPhone, source.secondaryCountryCode || source.countryCode),
      normalizeLeadPhone(source.tertiaryPhone, source.tertiaryCountryCode || source.secondaryCountryCode || source.countryCode),
    ];
    const hasPhoneMatch = normalizedPhones.some((candidate) =>
      candidate && sourcePhones.some((sourcePhone) => sourcePhone?.e164 === candidate.e164),
    );
    const sourceEmails = [source.email, source.secondaryEmail, source.tertiaryEmail]
      .map((email) => normalizeLeadEmail(email));
    const hasEmailMatch = normalizedEmails.some((email) => sourceEmails.includes(email));
    return hasPhoneMatch || hasEmailMatch;
  });
  if (existingSource) {
    const enquiry = await db.enquiry.findUniqueOrThrow({
      where: { id: existingSource.id },
      include: { project: { select: { id: true, name: true } } },
    });
    return { enquiry, created: false };
  }
  const enquiryNumber = input.reservedEnquiryNumber ?? await nextEnquiryNumber(db, input.tenantId);
  const enquiry = await db.enquiry.create({
    data: {
      enquiryNumber,
      tenantId: input.tenantId,
      leadId: input.leadId,
      leadType: input.leadType,
      enquiryType: input.enquiryType,
      source: input.source,
      subSource: input.subSource || null,
      campaignId: input.campaignId || null,
      campaign: input.campaign || null,
      subCampaignId: input.subCampaignId || null,
      subCampaign: input.subCampaign || null,
      projectId: input.projectId || null,
      phone: input.phone || null,
      secondaryPhone: input.secondaryPhone || null,
      tertiaryPhone: input.tertiaryPhone || null,
      countryCode,
      secondaryCountryCode,
      tertiaryCountryCode,
      email: input.email || null,
      secondaryEmail: input.secondaryEmail || null,
      tertiaryEmail: input.tertiaryEmail || null,
      originalSubmissionId: input.originalSubmissionId || null,
      medium: input.medium || null,
      description: input.description || null,
      channelPartner: input.channelPartner || null,
      ownerId: input.ownerId || null,
      details: input.details,
      attributes: input.attributes || {},
      enquiryDate: input.enquiryDate,
      createdById: input.userId,
      updatedById: input.userId,
    },
    include: { project: { select: { id: true, name: true } } },
  });
  return { enquiry, created: true };
}

export async function createEnquiryInTransaction(
  db: Prisma.TransactionClient,
  input: CreateEnquiryInput,
) {
  const result = await createEnquiryInTransactionWithStatus(db, input);
  return result.enquiry;
}

const enquiryLeadSelect = {
  leadNumber: true,
  customFields: true,
  campaign: true,
  firstCampaign: true,
  lastCampaign: true,
  firstName: true,
  lastName: true,
  owner: { select: { firstName: true, lastName: true } },
} as const;

// sf_* fields shown in the Enquiry page section "Imported Salesforce Enquiry Fields".
// Values are derived when the enquiry is read; nothing extra is stored.
type LooseRecord = Record<string, unknown>;

function sfPresent(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.trim() !== '';
  return true;
}

function sfIso(value: unknown): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function sfFirst(...values: unknown[]): unknown {
  return values.find((value) => sfPresent(value)) ?? null;
}

const SF_LEAD_TYPE_LABELS: Record<string, string> = {
  ORIGINAL: 'Fresh',
  RE_OPENED: 'Re-Opened',
  RE_ENGAGED: 'Re-Engaged',
  ADDITIONAL: 'Additional',
  OUTSIDE_REENGAGEMENT_WINDOW: 'Outside Re-Engagement Window',
};

function sfLeadTypeLabel(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  return SF_LEAD_TYPE_LABELS[value.trim().toUpperCase()] ?? value;
}

function sfPersonName(person: unknown): string | null {
  if (!person || typeof person !== 'object') return null;
  const p = person as LooseRecord;
  const name = [p.firstName, p.lastName].filter((part) => sfPresent(part)).join(' ').trim();
  return name || null;
}

function withSalesforceEnquiryFields<T extends object>(presented: T): T & LooseRecord {
  const e = presented as unknown as LooseRecord;
  const lead = (e.lead && typeof e.lead === 'object' ? e.lead : {}) as LooseRecord;
  const leadCustom = (lead.customFields && typeof lead.customFields === 'object' && !Array.isArray(lead.customFields)
    ? lead.customFields
    : {}) as LooseRecord;
  const attributes = (e.attributes && typeof e.attributes === 'object' && !Array.isArray(e.attributes)
    ? e.attributes
    : {}) as LooseRecord;
  const project = (e.project && typeof e.project === 'object' ? e.project : {}) as LooseRecord;
  const projectName = sfPresent(project.name) ? project.name : null;
  const ownerName = sfPersonName(e.owner);
  const leadCampaign = sfFirst(
    lead.lastCampaign, lead.campaign, lead.firstCampaign,
    leadCustom.sf_Last_Campaign__c, leadCustom.sf_Campaign__c, leadCustom.sf_First_Campaign__c,
  );

  // Values the CRM keeps in its own columns (Salesforce API name -> value).
  const fromEnquiry: LooseRecord = {
    Name: e.enquiryNumber,
    Lead__c: e.leadName || e.leadNumber,
    Lead_ID__c: e.leadNumber,
    Lead_Name__c: e.leadName,
    Lead_Owner__c: e.leadOwnerName,
    Lead_Type__c: sfLeadTypeLabel(e.leadType),
    OwnerId: ownerName,
    Source__c: e.source,
    ES_Main_Source__c: e.source,
    Sub_Source__c: e.subSource,
    ES_Lead_Sub_Source__c: e.subSource,
    Medium__c: e.medium,
    ES_Medium__c: e.medium,
    Campaign_std__c: sfFirst(e.campaignId, e.campaign, leadCampaign),
    Campaign__c: sfFirst(e.campaign, leadCampaign),
    First_Campaign__c: sfFirst(lead.firstCampaign, leadCustom.sf_First_Campaign__c),
    Last_Campaign__c: sfFirst(lead.lastCampaign, leadCustom.sf_Last_Campaign__c),
    Sub_Campaign__c: sfFirst(e.subCampaignId, e.subCampaign),
    Sub_Campaign_Name__c: e.subCampaign,
    Channel_Partner__c: e.channelPartner,
    Channel_Partner1__c: e.channelPartner,
    Channel_Partner_Name__c: e.channelPartner,
    Description__c: e.description,
    Phone__c: e.phone,
    Primary_Phone__c: e.phone,
    Phone_with_Country_Code__c: e.phoneWithCountryCode,
    Country_Code__c: e.countryCode,
    Secondary_Phone__c: e.secondaryPhone,
    Secondary_Contry_Code__c: e.secondaryCountryCode,
    Secondary_Country_Code__c: e.secondaryCountryCode,
    Secondary_Phone_with_Country_Code__c: [e.secondaryCountryCode, e.secondaryPhone].filter(sfPresent).join(' ') || null,
    Tertiary_Phone__c: e.tertiaryPhone,
    Tertiary_Country_Code__c: e.tertiaryCountryCode,
    Tertiary_Phone_with_Country_Code__c: [e.tertiaryCountryCode, e.tertiaryPhone].filter(sfPresent).join(' ') || null,
    Email__c: e.email,
    Secondary_Email__c: e.secondaryEmail,
    Tertiary_Email__c: e.tertiaryEmail,
    Interested_Project__c: projectName,
    Created_Date__c: e.createdDateDisplay,
    Submission_Date__c: sfIso(e.enquiryDate),
    Back_Date_Created_Date__c: sfIso(e.enquiryDate) || sfIso(e.createdAt),
  };

  const names = new Set<string>(Object.keys(fromEnquiry));
  for (const key of Object.keys(attributes)) names.add(key.replace(/^sf_/, ''));
  for (const key of Object.keys(leadCustom)) {
    if (key.startsWith('sf_')) names.add(key.slice(3));
  }
  names.add('Allocated_Project__c');

  const values: LooseRecord = {};
  for (const apiName of names) {
    const candidates = [
      fromEnquiry[apiName],
      attributes[apiName],
      attributes[`sf_${apiName}`],
      leadCustom[`sf_${apiName}`],
      leadCustom[apiName],
      apiName === 'Allocated_Project__c' ? projectName : undefined,
    ];
    const value = candidates.find(sfPresent);
    if (value !== undefined) values[`sf_${apiName}`] = value instanceof Date ? value.toISOString() : value;
  }

  const existingCustom = (e.customFields && typeof e.customFields === 'object' && !Array.isArray(e.customFields)
    ? e.customFields
    : {}) as LooseRecord;
  return {
    ...values,
    ...presented,
    leadTypeLabel: sfLeadTypeLabel(e.leadType),
    customFields: { ...values, ...existingCustom },
  } as T & LooseRecord;
}

export function presentEnquiry<T extends {
  countryCode?: string | null;
  phone?: string | null;
  createdAt?: Date | string | null;
  lead?: { leadNumber?: string | null; firstName?: string | null; lastName?: string | null; owner?: { firstName?: string | null; lastName?: string | null } | null } | null;
}>(enquiry: T, timeZone = DEFAULT_CRM_TIMEZONE) {
  const lead = enquiry.lead;
  const leadName = [lead?.firstName, lead?.lastName].filter(Boolean).join(' ').trim();
  const leadOwnerName = [lead?.owner?.firstName, lead?.owner?.lastName].filter(Boolean).join(' ').trim();
  const created = enquiry.createdAt ? new Date(enquiry.createdAt) : null;
  const presented = {
    ...enquiry,
    leadNumber: lead?.leadNumber || null,
    leadName: leadName || null,
    leadOwnerName: leadOwnerName || null,
    phoneWithCountryCode: [enquiry.countryCode, enquiry.phone].filter(Boolean).join(' ') || null,
    createdDateDisplay: created && !Number.isNaN(created.getTime())
      ? formatCRMDateTime(created, timeZone)
      : null,
  };
  return withSalesforceEnquiryFields(presented);
}

export async function getLeadEnquiries(
  tenantId: string,
  leadId: string,
  page: number,
  limit: number,
) {
  const where = { tenantId, leadId };
  const [data, total] = await Promise.all([
    prisma.enquiry.findMany({
      where,
      include: {
        project: { select: { id: true, name: true } },
        lead: { select: enquiryLeadSelect },
      },
      orderBy: [{ createdAt: 'desc' }, { enquiryNumber: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.enquiry.count({ where }),
  ]);
    const timeZone = await getTenantTimezone(tenantId);
    return {
    data: data.map((item) => presentEnquiry(item, timeZone)),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}

export async function getEnquiryById(tenantId: string | undefined, enquiryId: string) {
  const enquiry = await prisma.enquiry.findFirst({
    where: { id: enquiryId, ...(tenantId ? { tenantId } : {}) },
    include: {
      project: { select: { id: true, name: true } },
      owner: { select: { id: true, firstName: true, lastName: true } },
      lead: {
        select: {
          id: true,
          tenantId: true,
          leadNumber: true,
          firstName: true,
          lastName: true,
          company: true,
          ownerId: true,
          creatorId: true,
          customFields: true,
          campaign: true,
          firstCampaign: true,
          lastCampaign: true,
          owner: { select: { firstName: true, lastName: true } },
        },
      },
    },
  });
  return enquiry ? presentEnquiry(enquiry, await getTenantTimezone(tenantId || enquiry.tenantId)) : null;
}
