import { Router, Response } from 'express';
import { parse } from 'csv-parse/sync';
import { z } from 'zod';
import { prisma } from '@dct-crm/db';
import { activitySchema, followUpSchema, leadCreateSchema, leadUpdateSchema, taskSchema } from '@dct-crm/shared';
import { Prisma } from '@prisma/client';
import { authenticate, AuthRequest } from '../middleware/auth';
import { requirePermission } from '../middleware/permissions';
import { authorize } from '../middleware/authorization';
import { bulkImportRecords, getRecord, listRecords, updateRecord } from '../services/dynamicCrud';
import { getAllFieldDefinitions, getFieldDefinitions, getObjectDefinition, getUserFieldPermissions, getUserObjectPermissions, validateFieldValue } from '../services/metadata';
import { EffectivePermissionService } from '../services/effectivePermissions';
import {
  applyScope,
  getLeadRecordScope,
  getRecordScope,
  getReportRecordAccessClause,
  getScopeClause,
  leadScopeClause,
} from '../services/recordAccess';
import {
  leadDuplicateInputForEnquiry,
  processLeadEnquiryBatch,
  sourceEnumValue,
  type LeadEnquiryInput,
} from '../services/enquiryProcessing';
import {
  duplicateLeadFields,
  duplicateLeadMessage,
  findLeadDuplicatesBatch,
  leadDuplicateContactKeys,
} from '../services/leadDuplicateDetection';
import { getLeadPicklistOptions, validateLeadPicklists } from '../services/leadPicklists';
import { createProjectRecord, projectSchema, projectUpdateFields, updateProjectRecord } from './projects';
import { createUnitRecord, unitSchema, updateUnitRecord } from './units';
import { createUserRecord, inviteUserSchema, updateUserRecord, updateUserSchema } from './users';
import { createFollowUpRecord, updateFollowUpRecord } from './followUps';
import { DuplicateScheduledFollowUpError } from '../services/followUpService';
import { createSiteVisitRecord, siteVisitCreationError, siteVisitSchema, updateSiteVisitRecord, updateSiteVisitSchema } from './siteVisits';
import { isSiteVisitImportField, siteVisitImportFieldNames, withSiteVisitImportFields } from '../services/siteVisitImportFields';
import { activityTaskLinkTableAvailable, activityUpdateFields, createActivityRecord, updateActivityRecord } from './activities';
import { callDetailSchema, callDetailUpdateSchema, createCallDetailRecord, updateCallDetailRecord } from './callDetails';
import { callDetailImportFieldNames, withCallDetailImportFields } from '../services/callDetailImportFields';
import { enquiryUpdateSchema, updateEnquiryRecord } from './enquiries';
import { LEAD_DIFFABLE_FIELDS, updateLeadRecord } from './leads';

const router = Router();
router.use(authenticate);
const MAX_IMPORT_RECORDS = 100_000;
const MAX_IMPORT_BYTES = 25 * 1024 * 1024;
const LEAD_IMPORT_BATCH_SIZE = 100;

type LeadImportRowResult = {
  index: number;
  row: number;
  status: 'success' | 'skipped' | 'failed';
  error?: string;
  warning?: string;
  safeToRetry?: boolean;
  id?: string;
  action?: string;
  duplicateFields?: string[];
  leadNumber?: string;
  projectName?: string;
  leadStatus?: string;
  assignedOwner?: string;
  assignmentGroup?: string;
};

function importBadRequest(res: Response, error: string, details: Record<string, unknown>) {
  return res.status(400).json({ success: false, error, details, notProcessed: true });
}

function asJsonInput(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

function buildLeadImportSummary(total: number, imported: number, rowResults: unknown) {
  const rows = Array.isArray(rowResults)
    ? rowResults.filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null)
    : [];
  return {
    total,
    imported,
    skipped: rows.filter((row) => row.status === 'skipped').length,
    failed: rows
      .filter((row) => row.status === 'failed')
      .map((row) => ({
        row: typeof row.row === 'number' ? row.row : typeof row.index === 'number' ? row.index + 2 : 0,
        error: typeof row.error === 'string' ? row.error : 'The row could not be imported.',
      })),
  };
}

const STANDARD_EXPORT_MODELS: Record<string, string> = {
  lead: 'lead',
  sitevisit: 'siteVisit',
  project: 'project',
  unit: 'unit',
  task: 'task',
  followup: 'followUp',
  activity: 'activity',
};

const STANDARD_IMPORT_CONFIG: Record<string, { model: string; hasCreator: boolean }> = Object.fromEntries(
  Object.entries(STANDARD_EXPORT_MODELS).map(([name, model]) => [name, { model, hasCreator: ['lead', 'project', 'unit', 'task', 'followUp', 'activity'].includes(model) }])
);
STANDARD_IMPORT_CONFIG.calldetail = { model: 'callDetail', hasCreator: true };

const LEAD_STATUSES = new Set([
  'NEW',
  'INCOMING',
  'PROSPECT',
  'SITE_VISIT_SCHEDULED',
  'SITE_VISIT_HAPPENED',
  'BOOKED',
  'LOST',
]);

function normalizeLeadStatus(value: string): string {
  const normalized = value.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const aliases: Record<string, string> = {
    VISIT_SCHEDULED: 'SITE_VISIT_SCHEDULED',
    SITE_VISIT_BOOKED: 'SITE_VISIT_SCHEDULED',
    VISIT_HAPPENED: 'SITE_VISIT_HAPPENED',
    SITE_VISIT_COMPLETED: 'SITE_VISIT_HAPPENED',
  };
  return aliases[normalized] || normalized;
}

const LEAD_IMPORT_ASSIGNMENT_DEFAULTS: Record<string, { userType?: 'Pre Sales' | 'SVC' | 'Sales'; profileNames: string[] }> = {
  NEW: { userType: 'Pre Sales', profileNames: ['Pre Sales', 'Presales'] },
  INCOMING: { userType: 'Pre Sales', profileNames: ['Pre Sales', 'Presales'] },
  PROSPECT: { userType: 'SVC', profileNames: ['SVC'] },
  SITE_VISIT_SCHEDULED: { userType: 'SVC', profileNames: ['SVC'] },
  SITE_VISIT_HAPPENED: { userType: 'Sales', profileNames: ['Sales', 'Sales Executive'] },
  BOOKED: { profileNames: [] },
  LOST: { profileNames: [] },
};

function isImportAdministrator(req: AuthRequest): boolean {
  return Boolean(req.user?.isAdmin || req.user?.isSuperAdmin);
}

function getLeadImportAssignment(status: string, profileOverrides: Map<string, string[]>) {
  const defaults = LEAD_IMPORT_ASSIGNMENT_DEFAULTS[status] || LEAD_IMPORT_ASSIGNMENT_DEFAULTS.NEW;
  return {
    userType: defaults.userType,
    profileNames: profileOverrides.get(status) ?? defaults.profileNames,
  };
}

router.get('/import/lead-status-profiles', async (req: AuthRequest, res: Response) => {
  if (!isImportAdministrator(req)) {
    return res.status(403).json({ success: false, error: 'Administrator access is required.' });
  }
  try {
    const [savedProfiles, bookedBucketSetting] = await Promise.all([
      prisma.leadImportStatusProfile.findMany({
        where: { tenantId: req.tenantId! },
      }),
      prisma.bookedBucketSetting.findUnique({
        where: { tenantId: req.tenantId! },
        select: {
          isActive: true,
          members: {
            where: { isActive: true, user: { isActive: true, tenantId: req.tenantId! } },
            select: { id: true },
          },
        },
      }),
    ]);
    const savedByStatus = new Map(savedProfiles.map((item) => [item.status, item.profileNames]));
    const profiles = Object.entries(LEAD_IMPORT_ASSIGNMENT_DEFAULTS).map(([status, defaults]) => ({
      status,
      userType: status === 'BOOKED' ? 'BOOKED_BUCKET' : defaults.userType || 'ADMIN_FALLBACK',
      profileNames: Array.isArray(savedByStatus.get(status))
        ? (savedByStatus.get(status) as unknown[]).filter((value): value is string => typeof value === 'string')
        : defaults.profileNames,
    }));
    return res.json({
      success: true,
      data: {
        profiles,
        bookedBucket: {
          isActive: bookedBucketSetting?.isActive ?? false,
          ownerCount: bookedBucketSetting?.members.length || 0,
        },
      },
    });
  } catch (error) {
    console.error('Lead import status profile load failed:', error);
    return res.status(500).json({ success: false, error: 'Unable to load Lead import assignment profiles.' });
  }
});

router.put('/import/lead-status-profiles', async (req: AuthRequest, res: Response) => {
  if (!isImportAdministrator(req)) {
    return res.status(403).json({ success: false, error: 'Administrator access is required.' });
  }
  const bodySchema = z.object({
    profiles: z.array(z.object({
      status: z.string().refine((status) => Object.prototype.hasOwnProperty.call(LEAD_IMPORT_ASSIGNMENT_DEFAULTS, status)),
      profileNames: z.array(z.string().trim().min(1).max(80)).max(10),
    }).strict()).min(1),
  }).strict();
  const parsed = bodySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, error: 'Provide valid Lead statuses and up to 10 profile names per status.' });
  }
  if (new Set(parsed.data.profiles.map((profile) => profile.status)).size !== parsed.data.profiles.length) {
    return res.status(400).json({ success: false, error: 'Each Lead status can be configured only once.' });
  }
  try {
    await prisma.$transaction(parsed.data.profiles.map((profile) =>
      prisma.leadImportStatusProfile.upsert({
        where: { tenantId_status: { tenantId: req.tenantId!, status: profile.status } },
        create: {
          tenantId: req.tenantId!,
          status: profile.status,
          profileNames: profile.profileNames,
          updatedById: req.user!.id,
        },
        update: { profileNames: profile.profileNames, updatedById: req.user!.id },
      }),
    ));
    return res.json({ success: true, data: { profiles: parsed.data.profiles } });
  } catch (error) {
    console.error('Lead import status profile save failed:', error);
    return res.status(500).json({ success: false, error: 'Unable to save Lead import assignment profiles.' });
  }
});

function convertImportValue(value: string, fieldType: string) {
  if (value === '') return undefined;
  if (['number', 'integer', 'decimal', 'currency', 'percentage'].includes(fieldType)) return Number(value);
  if (fieldType === 'boolean') return ['true', '1', 'yes'].includes(value.trim().toLowerCase());
  if (fieldType === 'date' || fieldType === 'dateTime') return new Date(value);
  return value;
}

function importValueError(value: unknown, fieldType: string, rawValue?: string): string | null {
  if (['number', 'integer', 'decimal', 'currency', 'percentage'].includes(fieldType)) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return 'Enter a valid number.';
    if (fieldType === 'integer' && !Number.isInteger(value)) return 'Enter a whole number.';
  }
  if ((fieldType === 'date' || fieldType === 'dateTime') && (!(value instanceof Date) || Number.isNaN(value.getTime()))) {
    return 'Enter a valid date.';
  }
  if (fieldType === 'boolean' && !['true', 'false', '1', '0', 'yes', 'no'].includes((rawValue || '').trim().toLowerCase())) {
    return 'Enter a valid true/false value.';
  }
  return null;
}

type CustomImportField = {
  name: string;
  label?: string;
  fieldType?: string;
  required: boolean;
  editable?: boolean;
  defaultValue?: string | null;
  picklistValues?: Array<{ value: string; isActive?: boolean }>;
  lookupObject?: string | null;
  isCustomField?: boolean;
  isStandardField?: boolean;
};

function prepareCustomImportRow(
  row: Record<string, string>,
  fields: CustomImportField[],
  update: boolean,
): { data: Record<string, unknown>; error?: string } {
  const data: Record<string, unknown> = {};
  for (const field of fields) {
    const raw = row[field.name].trim();
    if (!raw) {
      if (field.required) return { data, error: `${field.label || field.name} is required` };
      if (update) data[field.name] = null;
      else data[field.name] = '';
      continue;
    }
    const type = field.fieldType || 'text';
    if (!['text', 'longText', 'richText', 'number', 'integer', 'decimal', 'currency', 'percentage', 'date', 'dateTime', 'time', 'boolean', 'email', 'phone', 'url', 'picklist', 'multiPicklist', 'lookup', 'relationship'].includes(type)) {
      return { data, error: `${field.label || field.name}: unsupported field type ${type}.` };
    }
    let value: unknown;
    if (type === 'multiPicklist' && raw.startsWith('[')) {
      try {
        value = JSON.parse(raw);
      } catch {
        return { data, error: `${field.label || field.name}: Enter a valid JSON array of picklist values.` };
      }
      if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
        return { data, error: `${field.label || field.name}: Enter a valid JSON array of picklist values.` };
      }
    } else {
      value = type === 'multiPicklist'
        ? raw.split(';').map((item) => item.trim()).filter(Boolean)
        : convertImportValue(raw, type);
    }
    if (type === 'multiPicklist' && Array.isArray(value) && value.length === 0) {
      return { data, error: `${field.label || field.name}: Select a configured picklist value.` };
    }
    const conversionError = type === 'multiPicklist' ? null : importValueError(value, type, raw);
    if (conversionError) return { data, error: `${field.label || field.name}: ${conversionError}` };
    const storedValue = type === 'date' || type === 'dateTime' ? raw : value;
    const validation = validateFieldValue(field, storedValue);
    if (!validation.valid) return { data, error: validation.error || `Invalid value for ${field.label || field.name}.` };
    if (type === 'picklist' || type === 'multiPicklist') {
      const options = new Set((field.picklistValues || []).filter((option) => option.isActive !== false).map((option) => option.value));
      const values = Array.isArray(storedValue) ? storedValue : [storedValue];
      if (values.some((option) => typeof option !== 'string' || !options.has(option))) {
        return { data, error: `${field.label || field.name}: Select a configured picklist value.` };
      }
    }
    data[field.name] = storedValue;
  }
  return { data };
}

const STANDARD_REFERENCE_LOOKUPS = {
  lead: (where: Record<string, unknown>) => prisma.lead.findFirst({ where, select: { id: true } }),
  project: (where: Record<string, unknown>) => prisma.project.findFirst({ where, select: { id: true } }),
  unit: (where: Record<string, unknown>) => prisma.unit.findFirst({ where, select: { id: true } }),
  user: (where: Record<string, unknown>) => prisma.user.findFirst({ where, select: { id: true } }),
  sitevisit: (where: Record<string, unknown>) => prisma.siteVisit.findFirst({ where, select: { id: true } }),
  activity: (where: Record<string, unknown>) => prisma.activity.findFirst({ where, select: { id: true } }),
  followup: (where: Record<string, unknown>) => prisma.followUp.findFirst({ where, select: { id: true } }),
  calldetail: (where: Record<string, unknown>) => prisma.callDetail.findFirst({ where, select: { id: true } }),
  booking: (where: Record<string, unknown>) => prisma.booking.findFirst({ where, select: { id: true } }),
  receipt: (where: Record<string, unknown>) => prisma.receipt.findFirst({ where, select: { id: true } }),
  quotation: (where: Record<string, unknown>) => prisma.quotation.findFirst({ where, select: { id: true } }),
} as const;

function isStandardReferenceKey(value: string): value is keyof typeof STANDARD_REFERENCE_LOOKUPS {
  return Object.prototype.hasOwnProperty.call(STANDARD_REFERENCE_LOOKUPS, value);
}

type ReferenceTarget =
  | { kind: 'custom'; name: string; allRecords: boolean }
  | { kind: 'standard'; name: string; key: keyof typeof STANDARD_REFERENCE_LOOKUPS; scope: Record<string, unknown> | null };

function customImportReferenceValidator(req: AuthRequest) {
  const targets = new Map<string, Promise<ReferenceTarget | null>>();
  const references = new Map<string, Promise<boolean>>();
  return async (fields: CustomImportField[], data: Record<string, unknown>): Promise<string | null> => {
    for (const field of fields) {
      if (!['lookup', 'relationship'].includes(field.fieldType || '') || data[field.name] == null || data[field.name] === '') continue;
      const targetName = field.lookupObject?.trim();
      if (!targetName) return `${field.label || field.name}: related object is not configured.`;
      if (!targets.has(targetName)) {
        targets.set(targetName, (async () => {
          const target = await getObjectDefinition(req.tenantId!, targetName);
          if (!target || target.isActive === false) return null;
          if (target.objectType === 'standard') {
            const key = target.name.toLowerCase();
            if (!isStandardReferenceKey(key)) return null;
            const module = key === 'calldetail' ? 'ACTIVITY' : target.name.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase();
            if (!req.user!.isSuperAdmin && !req.apiKey) {
              const permissions = await EffectivePermissionService.getEffectivePermissionsCached(req.user!, req.user!.id);
              if (!EffectivePermissionService.hasPermissionIn(permissions, `${module}_READ`)) return null;
            }
            const scope = await getReportRecordAccessClause(req.user!, target.name);
            return { kind: 'standard' as const, name: target.name, key, scope };
          }
          if (target.objectType !== 'custom') return null;
          const permissions = await getUserObjectPermissions(req.tenantId!, req.user!.id, target.name, req.user);
          const fullAccess = req.user!.isSuperAdmin || (!permissions && (await EffectivePermissionService.getEffectivePermissionsCached(req.user!, req.user!.id))
            .some((permission) => permission.name === 'FULL_SYSTEM_ACCESS'));
          if (!fullAccess && !permissions?.canRead && !permissions?.viewAll && !permissions?.modifyAll) return null;
          return { kind: 'custom' as const, name: target.name, allRecords: Boolean(fullAccess || permissions?.viewAll || permissions?.modifyAll) };
        })());
      }
      const target = await targets.get(targetName)!;
      if (!target) return `${field.label || field.name}: related object is unavailable or not supported.`;
      const id = String(data[field.name]);
      const key = JSON.stringify([target.name, id]);
      if (!references.has(key)) {
        references.set(key, (async () => {
          if (target.kind === 'standard') {
            const where = applyScope({ id, tenantId: req.tenantId! }, target.scope);
            return Boolean(await STANDARD_REFERENCE_LOOKUPS[target.key](where));
          }
          const record = await getRecord(req.tenantId!, target.name, id);
          return Boolean(record?.isActive && (target.allRecords || record.ownerId === req.user!.id));
        })());
      }
      if (!(await references.get(key)!)) return `${field.label || field.name}: related record was not found or is inaccessible.`;
    }
    return null;
  };
}

async function resolveTaskRelatedTo(validateReferences: ReturnType<typeof customImportReferenceValidator>, relatedId: string) {
  const matches: Array<'siteVisitId' | 'projectId' | 'unitId'> = [];
  for (const [name, field] of [['SiteVisit', 'siteVisitId'], ['Project', 'projectId'], ['Unit', 'unitId']] as const) {
    const reference = { name: 'relatedTo', label: 'Related To', required: true, fieldType: 'lookup', lookupObject: name };
    if (!await validateReferences([reference], { relatedTo: relatedId })) matches.push(field);
  }
  return matches.length === 1 ? matches[0] : null;
}

const UNIT_IMPORT_COLUMNS: Record<string, string> = {
  Unit_Number__c: 'number',
  number: 'number',
  Unit_Type__c: 'type',
  type: 'type',
  Block__c: 'block',
  block: 'block',
  Floor__c: 'floor',
  floor: 'floor',
  Saleable_Area__c: 'area',
  area: 'area',
  Base_Price__c: 'price',
  Unit_Price__c: 'price',
  price: 'price',
  Status__c: 'status',
  status: 'status',
  Buildup_Area__c: 'buildupArea',
  buildupArea: 'buildupArea',
  Allowed_Discountt__c: 'allowedDiscount',
  allowedDiscount: 'allowedDiscount',
  Minimum_Booking_Amount__c: 'minimumBookingAmount',
  minimumBookingAmount: 'minimumBookingAmount',
  MSP__c: 'msp',
  msp: 'msp',
  PLC__c: 'plc',
  plc: 'plc',
  Non_PLC__c: 'nonPlc',
  nonPlc: 'nonPlc',
  GST__c: 'gst',
  gst: 'gst',
  GST: 'gst',
  Registration_Date__c: 'registrationDate',
  registrationDate: 'registrationDate',
  OwnerId: 'ownerId',
  ownerId: 'ownerId',
  Customer__c: 'customerLeadId',
  customerLeadId: 'customerLeadId',
  Bookingdate__c: 'bookingLeadId',
  bookingLeadId: 'bookingLeadId',
  Opportunity__c: 'opportunityLeadId',
  opportunityLeadId: 'opportunityLeadId',
  Name: 'unitCode',
  unitCode: 'unitCode',
  Project__c: 'project',
  Project_Name__c: 'project',
  projectId: 'project',
  Area__c: 'areaField',
};
const UNIT_UPDATE_COLUMNS = Object.fromEntries(
  Object.entries(UNIT_IMPORT_COLUMNS)
    .filter(([, column]) => column !== 'unitCode')
    .map(([field, column]) => [field, column === 'project' ? 'projectId' : column]),
);
const TASK_UPDATE_COLUMNS: Record<string, string> = {
  sf_Subject: 'subject',
  sf_Description: 'description',
  sf_ActivityDate: 'dueDate',
  sf_Status: 'status',
  sf_Priority: 'priority',
  sf_OwnerId: 'assignedToId',
  sf_WhoId: 'leadId',
  sf_WhatId: 'relatedTo',
};
const TASK_IMPORT_FIELDS = Object.keys(TASK_UPDATE_COLUMNS);
const TASK_IMPORT_REQUIRED = ['sf_Subject', 'sf_ActivityDate', 'sf_Status', 'sf_OwnerId', 'sf_WhoId', 'sf_WhatId'];
const TASK_STATUS_VALUES: Record<string, string> = {
  'not started': 'PLANNED', planned: 'PLANNED', 'in progress': 'IN_PROGRESS', completed: 'COMPLETED', canceled: 'CANCELLED', cancelled: 'CANCELLED',
};
const TASK_PRIORITY_VALUES: Record<string, string> = { low: 'LOW', normal: 'MEDIUM', medium: 'MEDIUM', high: 'HIGH' };

function isAllocatedProjectField(field: { name: string; label?: string }): boolean {
  const normalizedName = field.name.toLowerCase().replace(/[^a-z0-9]/g, '');
  const normalizedLabel = field.label?.toLowerCase().replace(/[^a-z0-9]/g, '') || '';
  return [
    'project',
    'projectid',
    'projectname',
    'allocatedproject',
    'allocatedprojectid',
    'sfallocatedproject',
    'sfallocatedprojectc',
    'projectassigned',
  ].includes(normalizedName) || normalizedLabel === 'allocatedproject';
}

router.post('/import/lead-jobs/:id/cancel', requirePermission('DATA_IMPORT'), async (req: AuthRequest, res: Response, next) => {
  try {
    if (!isImportAdministrator(req)) {
      return res.status(403).json({ success: false, error: 'Administrator access is required to cancel Lead import jobs.' });
    }
    const result = await prisma.$transaction(async (tx) => {
      const jobs = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT "id", "status" FROM "LeadImportJob"
        WHERE "id" = ${req.params.id} AND "tenantId" = ${req.tenantId!}
        FOR NO KEY UPDATE
      `;
      const job = jobs[0];
      if (!job) return null;
      if (!['QUEUED', 'RUNNING', 'CANCELLING'].includes(job.status)) {
        return { status: job.status, cancelled: 0 };
      }

      // Previously attempted batches may have committed before a worker lost its acknowledgement.
      // Let those finish their idempotent retry rather than falsely reporting their rows as cancelled.
      const cancelled = await tx.$queryRaw<Array<{ count: number }>>`
        UPDATE "LeadImportBatch" AS batch
        SET "status" = 'CANCELLED', "updatedAt" = NOW(),
            "result" = (
              SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'index', entry.value->'index',
                'row', (entry.value->>'index')::integer + 2,
                'status', 'cancelled',
                'error', 'Cancelled before processing.'
              ) ORDER BY entry.ordinality), '[]'::jsonb)
              FROM jsonb_array_elements(batch."payload") WITH ORDINALITY AS entry(value, ordinality)
            )
        WHERE batch."jobId" = ${job.id} AND batch."status" = 'QUEUED' AND batch."attempts" = 0
        RETURNING jsonb_array_length(batch."payload") AS "count"
      `;
      const remaining = await tx.leadImportBatch.count({
        where: { jobId: job.id, status: { in: ['QUEUED', 'PROCESSING'] } },
      });
      const status = remaining ? 'CANCELLING' : 'CANCELLED';
      await tx.leadImportJob.update({
        where: { id: job.id },
        data: { status, ...(remaining ? {} : { completedAt: new Date() }) },
      });
      return { status, cancelled: cancelled.reduce((total, batch) => total + batch.count, 0) };
    });
    if (!result) return res.status(404).json({ success: false, error: 'Lead import job not found.' });
    return res.json({ success: true, data: result });
  } catch (error) {
    return next(error);
  }
});

router.get('/import/lead-jobs/:id', requirePermission('DATA_IMPORT'), async (req: AuthRequest, res: Response, next) => {
  try {
    if (!isImportAdministrator(req)) {
      return res.status(403).json({ success: false, error: 'Administrator access is required to view Lead import jobs.' });
    }
    const sinceText = typeof req.query.since === 'string' ? req.query.since : undefined;
    const since = sinceText ? new Date(sinceText) : undefined;
    if (sinceText && (!since || Number.isNaN(since.getTime()))) {
      return importBadRequest(res, 'The progress cursor must be a valid timestamp.', { field: 'since' });
    }
    const job = await prisma.leadImportJob.findFirst({
      where: { id: req.params.id, tenantId: req.tenantId! },
      select: {
        id: true,
        status: true,
        totalRows: true,
        batchSize: true,
        threads: true,
        createdCount: true,
        linkedCount: true,
        processedCount: true,
        failedCount: true,
        skippedCount: true,
        rowResults: true,
        startedAt: true,
        completedAt: true,
      },
    });
    if (!job) return res.status(404).json({ success: false, error: 'Lead import job not found.' });
    const isComplete = ['COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED'].includes(job.status);
    let rowResults: unknown[] = [];
    let processingRows: number[] = [];
    let hasActiveWorkerBatch = false;
    let cursor = sinceText;
    if (isComplete) {
      const batches = await prisma.leadImportBatch.findMany({
        where: { jobId: job.id, status: { in: job.status === 'CANCELLED' ? ['COMPLETED', 'FAILED', 'CANCELLED'] : ['COMPLETED', 'FAILED'] } },
        select: { result: true, updatedAt: true },
      });
      rowResults = (Array.isArray(job.rowResults) ? [...job.rowResults] : []).concat(batches.flatMap((batch) =>
        Array.isArray(batch.result) ? batch.result : [],
      ));
      cursor = batches.reduce((latest, batch) =>
        batch.updatedAt instanceof Date && (!latest || batch.updatedAt > new Date(latest))
          ? batch.updatedAt.toISOString()
          : latest, cursor);
      rowResults.sort((left, right) => {
        const leftIndex = typeof left === 'object' && left !== null && 'index' in left && typeof left.index === 'number'
          ? left.index
          : Number.MAX_SAFE_INTEGER;
        const rightIndex = typeof right === 'object' && right !== null && 'index' in right && typeof right.index === 'number'
          ? right.index
          : Number.MAX_SAFE_INTEGER;
        return leftIndex - rightIndex;
      });
    } else {
      const [completedBatches, processingBatches, activeBatchCount] = await Promise.all([
        prisma.leadImportBatch.findMany({
          where: {
            jobId: job.id,
            status: { in: job.status === 'CANCELLING' ? ['COMPLETED', 'FAILED', 'CANCELLED'] : ['COMPLETED', 'FAILED'] },
            ...(since ? { updatedAt: { gte: since } } : {}),
          },
          select: { result: true, updatedAt: true },
          orderBy: { updatedAt: 'asc' },
        }),
        prisma.leadImportBatch.findMany({
          where: { jobId: job.id, status: 'PROCESSING' },
          select: { payload: true },
        }),
        prisma.leadImportBatch.count({
          where: {
            status: 'PROCESSING',
            lockedAt: { gte: new Date(Date.now() - 5 * 60_000) },
            job: { is: { tenantId: req.tenantId! } },
          },
        }),
      ]);
      hasActiveWorkerBatch = activeBatchCount > 0;
      rowResults = completedBatches.flatMap((batch) =>
        Array.isArray(batch.result) ? batch.result : [],
      );
      cursor = completedBatches.reduce((latest, batch) =>
        batch.updatedAt instanceof Date && (!latest || batch.updatedAt > new Date(latest))
          ? batch.updatedAt.toISOString()
          : latest, cursor);
      processingRows = processingBatches.flatMap((batch) =>
        Array.isArray(batch.payload)
          ? batch.payload.flatMap((entry) =>
              typeof entry === 'object' && entry !== null && 'index' in entry
                && typeof entry.index === 'number' ? [entry.index] : [],
            )
          : [],
      );
    }
    let cancelled = rowResults.filter((row) =>
      typeof row === 'object' && row !== null && 'status' in row && row.status === 'cancelled',
    ).length;
    if (job.status === 'CANCELLING') {
      const counts = await prisma.$queryRaw<Array<{ count: bigint }>>`
        SELECT COALESCE(SUM(jsonb_array_length("result")), 0)::bigint AS "count"
        FROM "LeadImportBatch" WHERE "jobId" = ${job.id} AND "status" = 'CANCELLED'
      `;
      cancelled = Number(counts[0]?.count ?? 0);
    }
    const summary = isComplete
      ? {
          ...buildLeadImportSummary(job.totalRows, job.createdCount + job.linkedCount, rowResults),
          ...(job.status === 'CANCELLED' ? { cancelled } : {}),
        }
      : null;
    const progress = {
      total: job.totalRows,
      processed: job.processedCount,
      succeeded: job.createdCount + job.linkedCount,
      failed: job.failedCount,
      skipped: job.skippedCount,
      cancelled,
      processing: processingRows.length,
      queued: Math.max(0, job.totalRows - job.processedCount - processingRows.length - cancelled),
    };
    return res.json({
      success: true,
      data: { job, rowResults, processingRows, progress, hasActiveWorkerBatch, cursor, summary },
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/import', requirePermission('DATA_IMPORT'), (req: AuthRequest, res: Response, next) => {
  const objectName = typeof req.body?.objectName === 'string' ? req.body.objectName.trim().toLowerCase() : '';
  return objectName === 'project' ? authorize('Project', 'create')(req, res, next)
    : objectName === 'unit' ? authorize('Unit', 'create')(req, res, next)
    : objectName === 'user' ? authorize('User', 'create')(req, res, next)
    : objectName === 'activity' ? authorize('Activity', 'create')(req, res, next)
    : objectName === 'task' ? authorize('Task', 'create')(req, res, () => authorize('Activity', 'create')(req, res, next))
    : objectName === 'calldetail' ? authorize('CallDetail', 'create')(req, res, () => authorize('Activity', 'create')(req, res, next))
    : objectName === 'followup' ? authorize('FollowUp', 'create')(req, res, next)
    : objectName === 'sitevisit' ? authorize('SiteVisit', 'create')(req, res, next) : next();
}, async (req: AuthRequest, res: Response) => {
  let leadImportJobId: string | undefined;
  let leadImportCounts: { totalRows: number; createdCount: number; linkedCount: number } | undefined;
  let leadImportRowResults: LeadImportRowResult[] | undefined;
  try {
    const { objectName, fields, csv } = req.body ?? {};
    const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : '';
    const asyncLeadImport = typeof objectName === 'string'
      && objectName.trim().toLowerCase() === 'lead'
      && req.body?.async === true;
    const requestedBatchSize = req.body?.batchSize ?? LEAD_IMPORT_BATCH_SIZE;
    const requestedThreads = req.body?.threads ?? 1;
    if (asyncLeadImport && (!Number.isSafeInteger(requestedBatchSize) || requestedBatchSize < 1 || requestedBatchSize > 1000)) {
      return importBadRequest(res, 'Batch size must be a whole number from 1 to 1000.', { field: 'batchSize' });
    }
    if (asyncLeadImport && (!Number.isSafeInteger(requestedThreads) || requestedThreads < 1 || requestedThreads > 4)) {
      return importBadRequest(res, 'Threads must be a whole number from 1 to 4.', { field: 'threads' });
    }
    if (typeof objectName !== 'string' || !objectName.trim()) {
      return importBadRequest(res, 'Choose an object to import.', { field: 'objectName' });
    }
    if (!Array.isArray(fields) || fields.length === 0 || fields.some((field) => typeof field !== 'string')) {
      return importBadRequest(res, 'Map at least one CSV column to a CRM field.', { field: 'fields' });
    }
    if (new Set(fields).size !== fields.length) {
      return importBadRequest(res, 'Map each CRM field only once.', { field: 'fields', duplicateMappings: true });
    }
    if (typeof csv !== 'string' || !csv.trim()) {
      return importBadRequest(res, 'Select a CSV or TSV file, or paste CSV data.', { field: 'csv' });
    }
    if (fileName && !/\.(csv|tsv)$/i.test(fileName)) {
      return importBadRequest(res, 'Unsupported file type. Choose a .csv or .tsv file.', {
        field: 'fileName',
        acceptedTypes: ['.csv', '.tsv'],
      });
    }
    if (Buffer.byteLength(csv, 'utf8') > MAX_IMPORT_BYTES) {
      return res.status(413).json({
        success: false,
        error: 'CSV imports are limited to 25 MB.',
        details: { field: 'csv', maxBytes: MAX_IMPORT_BYTES },
        notProcessed: true,
      });
    }

    const object = await getObjectDefinition(req.tenantId!, objectName.trim());
    if (!object) return res.status(404).json({ success: false, error: 'Object not found' });
    const normalizedObjectName = String(object?.name || objectName.trim()).trim().toLowerCase();
    if (object.objectType !== 'custom' && normalizedObjectName !== 'user' && !STANDARD_IMPORT_CONFIG[normalizedObjectName]) {
      return res.status(501).json({
        success: false,
        error: 'Bulk import is not supported for this standard object.',
        notProcessed: true,
      });
    }
    if (object.objectType !== 'custom' && !['lead', 'project', 'unit', 'user', 'activity', 'followup', 'sitevisit', 'task', 'calldetail'].includes(normalizedObjectName)) {
      return res.status(501).json({
        success: false,
        error: 'Bulk import is not supported for this standard object until its normal creation workflow is supported.',
        notProcessed: true,
      });
    }
    const allStandardFields = ['followup', 'sitevisit', 'task', 'calldetail'].includes(normalizedObjectName) && object.objectType !== 'custom'
      ? await getAllFieldDefinitions(req.tenantId!, object.id, object.name) : null;
    const fieldDefinitions = (allStandardFields
      ? (normalizedObjectName === 'sitevisit' ? withSiteVisitImportFields(allStandardFields, object.id)
        : normalizedObjectName === 'calldetail' ? withCallDetailImportFields(allStandardFields, object.id) : allStandardFields)
        .filter((field) => field.visible !== false)
      : await getFieldDefinitions(req.tenantId!, object.id)) as Array<CustomImportField & { isActive: boolean; isSystemField: boolean }>;
    const userInsert = normalizedObjectName === 'user' && object.objectType !== 'custom';
    const callDetailInsert = normalizedObjectName === 'calldetail' && object.objectType !== 'custom';
    const availableFields = fieldDefinitions.filter((field) => field.isActive &&
      (!field.isSystemField || (userInsert && ['email', 'profileId'].includes(field.name)) || (callDetailInsert && field.name === 'leadId')));
    if (normalizedObjectName === 'activity' && object.objectType !== 'custom' &&
        fieldDefinitions.length === 0 && (await getAllFieldDefinitions(req.tenantId!, object.id, object.name)).length === 0) {
      for (const name of activityUpdateFields) {
        availableFields.push({ name, label: name, required: name === 'type' || name === 'subject', isActive: true, isSystemField: false, fieldType: 'text' });
      }
    }
    if (normalizedObjectName === 'lead' && !availableFields.some((field) => field.name === 'originalSubmissionId')) {
      availableFields.push({
        name: 'originalSubmissionId',
        label: 'Original Submission ID (Enquiry source-system key)',
        required: false,
        isActive: true,
        isSystemField: false,
        fieldType: 'text',
      });
    }
    if (normalizedObjectName === 'lead') {
      if (!availableFields.some((field) => field.name === 'status')) {
        availableFields.push({ name: 'status', label: 'Lead Status', required: false, isActive: true, isSystemField: false, fieldType: 'text' });
      }
      if (!availableFields.some((field) => field.name === 'ownerId')) {
        availableFields.push({ name: 'ownerId', label: 'Owner (user ID or email)', required: false, isActive: true, isSystemField: false, fieldType: 'text' });
      }
    }
    const availableNames = new Set(availableFields.map((field) => field.name));
    const invalidFields = fields.filter((field) => !availableNames.has(field));
    if (invalidFields.length > 0) {
      return importBadRequest(res, `Invalid CRM field mapping: ${invalidFields.join(', ')}.`, { fields: invalidFields });
    }
    if (['project', 'unit', 'activity', 'followup', 'sitevisit', 'task', 'calldetail'].includes(normalizedObjectName) && object.objectType !== 'custom') {
      const isUnit = normalizedObjectName === 'unit';
      const isActivity = normalizedObjectName === 'activity';
      const isFollowUp = normalizedObjectName === 'followup';
      const isSiteVisit = normalizedObjectName === 'sitevisit';
      const isTask = normalizedObjectName === 'task';
      const isCallDetail = normalizedObjectName === 'calldetail';
      const unsupported = fields.filter((name: string) => isUnit
        ? !Object.prototype.hasOwnProperty.call(UNIT_UPDATE_COLUMNS, name)
        : isActivity ? !activityUpdateFields.includes(name)
        : isFollowUp ? !Object.prototype.hasOwnProperty.call(followUpSchema.shape, name)
        : isSiteVisit ? !availableFields.some((field) => field.name === name && isSiteVisitImportField(field))
        : isTask ? !TASK_IMPORT_FIELDS.includes(name)
        : isCallDetail ? !callDetailImportFieldNames.includes(name)
        : !projectUpdateFields.includes(name));
      if (unsupported.length) {
        return importBadRequest(res, `Fields not supported for ${isUnit ? 'Unit' : isActivity ? 'Activity' : isFollowUp ? 'FollowUp' : isSiteVisit ? 'SiteVisit' : isTask ? 'Task' : isCallDetail ? 'CallDetail' : 'Project'} imports: ${unsupported.join(', ')}`, { fields: unsupported });
      }
      if (isUnit) {
        const destinations = fields.map((name: string) => UNIT_UPDATE_COLUMNS[name]);
        if (new Set(destinations).size !== destinations.length) {
          return importBadRequest(res, 'Map each CRM field only once.', { field: 'fields', duplicateMappings: true });
        }
      }
      const fieldPermissions = await getUserFieldPermissions(req.tenantId!, req.user!.id, object.id);
      const deniedFields = fields.filter((name: string) =>
        (!(isCallDetail && name === 'leadId') && availableFields.some((field) => field.name === name && field.editable === false))
        || fieldPermissions.some((permission) => permission.fieldName === name && (!permission.canEdit || ((isSiteVisit || isTask || isCallDetail) && !permission.canRead))));
      if (deniedFields.length) {
        return res.status(403).json({ success: false, error: `You cannot edit fields: ${deniedFields.join(', ')}`, notProcessed: true });
      }
    }
    if (userInsert) {
      const supported = new Set(['email', 'firstName', 'lastName', 'phone', 'profileId', 'roleId']);
      const unsupported = fields.filter((name: string) => !supported.has(name));
      if (unsupported.length) {
        return importBadRequest(res, `Fields not supported for User imports: ${unsupported.join(', ')}`, { fields: unsupported });
      }
      const fieldPermissions = await getUserFieldPermissions(req.tenantId!, req.user!.id, object.id);
      const denied = fields.filter((name: string) =>
        (!['email', 'profileId'].includes(name) && availableFields.some((field) => field.name === name && field.editable === false))
        || fieldPermissions.some((permission) => permission.fieldName === name && !permission.canEdit));
      if (denied.length) {
        return res.status(403).json({ success: false, error: `You cannot edit fields: ${denied.join(', ')}`, notProcessed: true });
      }
    }
    if (object.objectType === 'custom') {
      if (object.approvalDataSource) {
        return res.status(405).json({ success: false, error: 'Linked approval records are read-only', notProcessed: true });
      }
      if (fields.includes('ownerId') || fieldDefinitions.some((field) => field.name === 'ownerId' && field.defaultValue != null)) {
        return importBadRequest(res, 'Assign record owners through the normal owner action.', { field: 'ownerId' });
      }
      const permissions = await getUserObjectPermissions(req.tenantId!, req.user!.id, object.name || objectName.trim(), req.user);
      const fullAccess = req.user!.isSuperAdmin || (!permissions && (await EffectivePermissionService.getEffectivePermissionsCached(req.user!, req.user!.id))
        .some((permission) => permission.name === 'FULL_SYSTEM_ACCESS'));
      if (!fullAccess && !permissions?.canCreate && !permissions?.modifyAll) {
        return res.status(403).json({ success: false, error: 'Insufficient permissions to create records for this object.', notProcessed: true });
      }
      const fieldPermissions = await getUserFieldPermissions(req.tenantId!, req.user!.id, object.id);
      const deniedFields = fields.filter((name: string) =>
        availableFields.some((field) => field.name === name && field.editable === false)
        || fieldPermissions.some((permission) => permission.fieldName === name && !permission.canEdit));
      if (deniedFields.length) {
        return res.status(403).json({ success: false, error: `You cannot edit fields: ${deniedFields.join(', ')}`, notProcessed: true });
      }
    }
    const requiredFields = [...new Set([
      ...availableFields.filter((field) => field.required).map((field) => field.name),
      ...(normalizedObjectName === 'task' && object.objectType !== 'custom' ? TASK_IMPORT_REQUIRED : []),
      ...(callDetailInsert ? ['leadId', 'callType', 'startAt', 'endAt'] : []),
    ])];
    const missingRequired = requiredFields.filter((field) => !fields.includes(field));
    if (missingRequired.length > 0) {
      return importBadRequest(res, `Map all required fields: ${missingRequired.join(', ')}.`, { missingFields: missingRequired });
    }

    let rows: Record<string, string>[];
    try {
      rows = parse(csv, { columns: true, skip_empty_lines: true, bom: true, trim: true }) as Record<string, string>[];
    } catch (error) {
      const details = error instanceof Error ? error.message : 'CSV could not be parsed.';
      return importBadRequest(res, 'The CSV file could not be parsed. Check its headers and row formatting.', { reason: details });
    }
    if (rows.length === 0) {
      return importBadRequest(res, 'CSV must contain at least one data row.', { field: 'csv' });
    }
    if (rows.length > MAX_IMPORT_RECORDS) {
      return importBadRequest(res, `Import is limited to ${MAX_IMPORT_RECORDS.toLocaleString()} records per request.`, { maxRows: MAX_IMPORT_RECORDS });
    }
    const csvFields = Object.keys(rows[0]);
    const missingCsvFields = fields.filter((field) => !csvFields.includes(field));
    if (missingCsvFields.length > 0) {
      return importBadRequest(res, `CSV is missing mapped columns: ${missingCsvFields.join(', ')}.`, { missingColumns: missingCsvFields });
    }
    const rowKeys = req.body?.rowKeys;
    if (normalizedObjectName === 'lead' && rowKeys !== undefined && (
      !Array.isArray(rowKeys)
      || rowKeys.length !== rows.length
      || rowKeys.some((key) => typeof key !== 'string' || !key.trim() || key.length > 255)
    )) {
      return importBadRequest(res, 'Lead import row keys must contain one non-empty key per CSV row.', {
        field: 'rowKeys',
        expectedRows: rows.length,
      });
    }
    if (userInsert) {
      const rowResults: Array<{ index: number; status: 'success' | 'failed'; error?: string; id?: string; action?: string; safeToRetry?: boolean }> = [];
      for (const [index, row] of rows.entries()) {
        const data = Object.fromEntries((fields as string[])
          .filter((field) => String(row[field] ?? '').trim() !== '')
          .map((field) => [field, row[field].trim()]));
        const parsed = inviteUserSchema.safeParse(data);
        if (!parsed.success) {
          const issue = parsed.error.issues[0];
          rowResults.push({ index, status: 'failed', error: issue ? `${issue.path.length ? `${issue.path.join('.')}: ` : ''}${issue.message}` : 'Invalid User values.', safeToRetry: true });
          continue;
        }
        const result = await createUserRecord(req.tenantId!, req.user!.id, parsed.data);
        if (result.status >= 500) throw new Error(result.error || 'User creation failed on the server.');
        if (result.status !== 201) rowResults.push({ index, status: 'failed', error: result.error, safeToRetry: true });
        else rowResults.push({ index, status: 'success', id: result.data.id, action: 'CREATE' });
      }
      const count = rowResults.filter((row) => row.status === 'success').length;
      const errors = rowResults.filter((row) => row.status === 'failed').map(({ index, error }) => ({ index, error }));
      return res.status(201).json({
        success: true,
        data: { count, errors, rowResults },
      });
    }

    const records = rows.map((row) => Object.fromEntries(fields.map((field) => [field, row[field] ?? ''])));
    const standardConfig = object.objectType === 'custom' ? undefined : STANDARD_IMPORT_CONFIG[normalizedObjectName];
    if (standardConfig) {
      const fieldTypes = new Map(availableFields.map((field: any) => [field.name, field.fieldType]));

      if (standardConfig.model === 'lead') {
        if (!isImportAdministrator(req)) {
          return res.status(403).json({ success: false, error: 'Administrator access is required to import Leads.' });
        }
        const leadPicklistOptions = await getLeadPicklistOptions(req.tenantId!);
        const leadFields = new Set(Object.keys(leadCreateSchema.shape));
        const enquiryFields = new Set([
          'secondaryPhone', 'tertiaryPhone', 'secondaryEmail', 'tertiaryEmail',
          'originalSubmissionId', 'countryCode',
          'secondaryCountryCode', 'tertiaryCountryCode', 'subSource', 'campaignId',
          'campaign', 'subCampaignId', 'subCampaign', 'medium', 'enquiryDescription',
          'channelPartner', 'enquiryDate',
        ]);
        const allocatedProjectFields = fields.filter((field) => {
          const definition = availableFields.find((candidate) => candidate.name === field);
          return definition && isAllocatedProjectField(definition);
        });
        const resolvedProjects = new Map<string, string>();
        const ownerCache = new Map<string, string | null>();
        const fallbackAdmin = await prisma.user.findFirst({
          where: { tenantId: req.tenantId!, isActive: true, isSuperAdmin: false, profile: { isAdmin: true } },
          orderBy: { createdAt: 'asc' },
          select: { id: true },
        });
        if (!fallbackAdmin) {
          throw new Error('No active System Administrator is available for Lead import assignment.');
        }
        const bookedBucketSetting = await prisma.bookedBucketSetting.findUnique({
          where: { tenantId: req.tenantId! },
          select: {
            isActive: true,
            members: {
              where: { isActive: true, user: { isActive: true, tenantId: req.tenantId! } },
              select: { userId: true },
            },
          },
        });
        const bookedBucketOwnerCount = bookedBucketSetting?.members.length || 0;
        const savedProfiles = await prisma.leadImportStatusProfile.findMany({
          where: { tenantId: req.tenantId! },
        });
        const profileOverrides = new Map<string, string[]>(
          savedProfiles.map((item) => [
            item.status,
            Array.isArray(item.profileNames)
              ? item.profileNames.filter((value: unknown): value is string => typeof value === 'string')
              : [],
          ]),
        );
        const importJob = await prisma.leadImportJob.create({
          data: {
            tenantId: req.tenantId!,
            createdById: req.user!.id,
            totalRows: records.length,
            ...(asyncLeadImport ? {
              status: 'QUEUED',
              batchSize: requestedBatchSize,
              threads: requestedThreads,
            } : {}),
          },
          select: { id: true },
        });
        leadImportJobId = importJob.id;
        leadImportCounts = { totalRows: records.length, createdCount: 0, linkedCount: 0 };
        const resolveImportOwner = async (value: string) => {
          const normalized = value.trim().toLocaleLowerCase();
          if (!normalized) return undefined;
          if (!ownerCache.has(normalized)) {
            const user = await prisma.user.findFirst({
              where: {
                tenantId: req.tenantId!,
                isActive: true,
                OR: [{ id: value.trim() }, { email: { equals: value.trim(), mode: 'insensitive' } }],
              },
              select: { id: true },
            });
            ownerCache.set(normalized, user?.id || null);
          }
          return ownerCache.get(normalized) || null;
        };
        const inputs: Array<{ index: number; input: LeadEnquiryInput }> = [];
        const stagedBatches: Prisma.LeadImportBatchCreateManyInput[] = [];
        let queuedBookedBucketCount = 0;
        const errors: { index: number; row: number; error: string; duplicateFields?: string[] }[] = [];
        const rowResults: LeadImportRowResult[] = [];
        leadImportRowResults = rowResults;
        for (let index = 0; index < records.length; index += 1) {
          const row = records[index];
          const missingRequired = requiredFields.filter((field) => !String(row[field] ?? '').trim());
          if (missingRequired.length > 0) {
            const detail = `Empty required fields: ${missingRequired.join(', ')}`;
            const error = `Import failed on row ${index + 2}: ${detail}`;
            errors.push({ index, row: index + 2, error });
            rowResults.push({ index, row: index + 2, status: 'failed', error, safeToRetry: true });
            continue;
          }
          const values: Record<string, unknown> = {};
          const customFields: Record<string, unknown> = {};
          let invalidValue: string | null = null;
          for (const field of fields) {
            if (field === 'ownerId') continue;
            const value = convertImportValue(String(row[field] ?? ''), fieldTypes.get(field) || 'text');
            if (value === undefined) continue;
            invalidValue = importValueError(value, fieldTypes.get(field) || 'text', String(row[field] ?? ''));
            if (invalidValue) break;
            if (field === 'status' && typeof value === 'string') {
              const status = normalizeLeadStatus(value);
              if (!LEAD_STATUSES.has(status)) {
                invalidValue = `Invalid Lead status "${String(row[field]).trim()}". Allowed values: ${[...LEAD_STATUSES].join(', ')}.`;
                break;
              }
              values[field] = status;
            }
            else if (leadFields.has(field)) values[field] = value;
            else if (!enquiryFields.has(field)) customFields[field] = value;
          }
          if (invalidValue) {
            const error = `Import failed on row ${index + 2}: ${invalidValue}`;
            errors.push({ index, row: index + 2, error });
            rowResults.push({ index, row: index + 2, status: 'failed', error, safeToRetry: true });
            continue;
          }
          const projectValue = allocatedProjectFields
            .map((field) => String(row[field] ?? '').trim())
            .find(Boolean);
          if (projectValue) {
            let projectId = resolvedProjects.get(projectValue.toLowerCase());
            if (!projectId) {
              const project = await prisma.project.findFirst({
                where: {
                  tenantId: req.tenantId!,
                  isActive: true,
                  OR: [{ id: projectValue }, { name: { equals: projectValue, mode: 'insensitive' } }],
                },
                select: { id: true },
              });
              if (!project) {
                const error = `Import failed on row ${index + 2}: Project "${projectValue}" was not found for this company.`;
                errors.push({ index, row: index + 2, error });
                rowResults.push({ index, row: index + 2, status: 'failed', error, safeToRetry: true });
                continue;
              }
              projectId = project.id;
              resolvedProjects.set(projectValue.toLowerCase(), project.id);
            }
            values.projectId = projectId;
          }
          const source = typeof values.source === 'string' ? values.source : 'OTHER';
          const phone = typeof values.phone === 'string' ? values.phone : '';
          const countryCode = String(row.countryCode || row.phoneCountryCode || '91');
          const leadResult = leadCreateSchema.safeParse({
            ...values,
            source: sourceEnumValue(source),
            phone,
            company: values.company || [values.firstName, values.lastName].filter(Boolean).join(' '),
            customFields: { ...(values.customFields as Record<string, unknown> || {}), ...customFields },
          });
          if (!leadResult.success) {
            const error = `Import failed on row ${index + 2}: ${leadResult.error.issues[0]?.message || 'Invalid Lead data'}`;
            errors.push({ index, row: index + 2, error });
            rowResults.push({ index, row: index + 2, status: 'failed', error, safeToRetry: true });
            continue;
          }
          const picklistError = validateLeadPicklists(leadResult.data, leadPicklistOptions, { validateRequired: true });
          if (picklistError) {
            const error = `Import failed on row ${index + 2}: ${picklistError.message}`;
            errors.push({ index, row: index + 2, error });
            rowResults.push({ index, row: index + 2, status: 'failed', error, safeToRetry: true });
            continue;
          }
          const requestedOwner = String(row.ownerId || '').trim();
          const mappedOwnerId = requestedOwner ? await resolveImportOwner(requestedOwner) : undefined;
          if (requestedOwner && !mappedOwnerId) {
            const error = `Import failed on row ${index + 2}: Mapped owner was not found or is inactive in this tenant.`;
            errors.push({ index, row: index + 2, error });
            rowResults.push({ index, row: index + 2, status: 'failed', error, safeToRetry: true });
            continue;
          }
          const importedStatus = String(leadResult.data.status || 'NEW');
          const assignment = getLeadImportAssignment(importedStatus, profileOverrides);
          inputs.push({ index, input: {
            tenantId: req.tenantId!,
            userId: req.user!.id,
            profileName: req.user!.profileName,
            importAssignment: {
              status: importedStatus,
              fallbackOwnerId: fallbackAdmin.id,
              importJobId: importJob.id,
              ownerId: mappedOwnerId || undefined,
              userType: assignment.userType,
              profileNames: assignment.profileNames,
            },
            lead: leadResult.data,
            enquiry: {
              source,
              subSource: String(row.subSource || row.leadSubSource || '') || undefined,
              campaignId: String(row.campaignId || '') || undefined,
              campaign: String(row.campaign || '') || undefined,
              subCampaignId: String(row.subCampaignId || '') || undefined,
              subCampaign: String(row.subCampaign || '') || undefined,
              secondaryPhone: String(row.secondaryPhone || '') || undefined,
              tertiaryPhone: String(row.tertiaryPhone || '') || undefined,
              secondaryEmail: String(row.secondaryEmail || '') || undefined,
              tertiaryEmail: String(row.tertiaryEmail || '') || undefined,
              originalSubmissionId: String(
                row.originalSubmissionId
                || row.sourceSubmissionId
                || (Array.isArray(rowKeys) ? rowKeys[index] : undefined)
                || (req.get('Idempotency-Key') ? `${req.get('Idempotency-Key')}:${index + 1}` : ''),
              ) || undefined,
              countryCode,
              secondaryCountryCode: String(row.secondaryCountryCode || countryCode),
              tertiaryCountryCode: String(row.tertiaryCountryCode || row.secondaryCountryCode || countryCode),
              medium: String(row.medium || '') || undefined,
              description: String(row.enquiryDescription || row.description || '') || undefined,
              channelPartner: String(row.channelPartner || '') || undefined,
              enquiryDate: row.enquiryDate ? new Date(String(row.enquiryDate)) : undefined,
            },
          } });
        }
        let created = 0;
        let linkedEnquiries = 0;
        const seenUploadContacts = new Set<string>();
        const importBatchSize = asyncLeadImport ? requestedBatchSize : LEAD_IMPORT_BATCH_SIZE;
        for (let start = 0; start < inputs.length; start += importBatchSize) {
          const batchInputs = inputs.slice(start, start + importBatchSize);
          let validRows: Array<{ index: number; input: LeadEnquiryInput }>;
          if (asyncLeadImport) {
            validRows = batchInputs;
          } else {
            const duplicateMatches = await findLeadDuplicatesBatch(
              prisma,
              req.tenantId!,
              batchInputs.map(({ input }) => leadDuplicateInputForEnquiry(input)),
            );
            validRows = [];
            for (let offset = 0; offset < batchInputs.length; offset += 1) {
              const { index, input } = batchInputs[offset];
              const keys = leadDuplicateContactKeys(leadDuplicateInputForEnquiry(input));
              const duplicateFields = new Set(duplicateLeadFields(duplicateMatches[offset]));
              let uploadedDuplicate = false;
              for (const key of keys) {
                const field: 'phone' | 'email' = key.startsWith('PHONE:') ? 'phone' : 'email';
                if (seenUploadContacts.has(key)) {
                  duplicateFields.add(field);
                  uploadedDuplicate = true;
                }
                seenUploadContacts.add(key);
              }
              if (duplicateFields.size) {
                const orderedFields: Array<'phone' | 'email'> = ['phone', 'email'];
                const fields = orderedFields.filter((field) => duplicateFields.has(field));
                const reason = `${duplicateLeadMessage(fields)}${uploadedDuplicate ? ' Duplicate also appears in this upload.' : ''}`;
                rowResults.push({ index, row: index + 2, status: 'skipped', error: reason, duplicateFields: fields });
              } else {
                validRows.push({ index, input });
              }
            }
          }
          if (!validRows.length) continue;
          if (asyncLeadImport) {
            const batchNumber = stagedBatches.length;
            const payload = validRows.map(({ index, input }) => ({
              index,
              input: {
                ...input,
                importAssignment: input.importAssignment
                  ? { ...input.importAssignment, importJobId: importJob.id }
                  : undefined,
                enquiry: {
                  ...input.enquiry,
                  originalSubmissionId: input.enquiry.originalSubmissionId || `IMPORT:${importJob.id}:${index}`,
                },
              },
            }));
            stagedBatches.push({
              jobId: importJob.id,
              batchNumber,
              payload: asJsonInput(payload),
            });
            queuedBookedBucketCount += validRows.filter(({ input }) =>
              input.importAssignment?.status.toUpperCase() === 'BOOKED',
            ).length;
            continue;
          }
          const results = await processLeadEnquiryBatch(
            validRows.map(({ input }) => input),
            { rejectDuplicates: true },
          );
          created += results.filter((result) => result.action === 'NEW_LEAD').length;
          linkedEnquiries += results.filter((result) =>
            result.action !== 'NEW_LEAD'
            && result.action !== 'DUPLICATE_CONFLICT'
            && result.action !== 'LEAD_MISMATCH'
            && result.action !== 'FAILED',
          ).length;
          leadImportCounts.createdCount = created;
          leadImportCounts.linkedCount = linkedEnquiries;
          results.forEach((result, offset) => {
            const index = validRows[offset].index;
            if (result.action === 'DUPLICATE_CONFLICT') {
              const duplicateFields = result.duplicateFields || [];
              const error = duplicateLeadMessage(duplicateFields);
              rowResults.push({ index, row: index + 2, status: 'skipped', error, duplicateFields });
              return;
            }
            if (result.action === 'LEAD_MISMATCH' || result.action === 'FAILED') {
              const duplicateFields = result.action === 'LEAD_MISMATCH' ? result.duplicateFields || [] : [];
              const error = result.action === 'LEAD_MISMATCH'
                ? 'Multiple or changed duplicate matches require review.'
                : result.error;
              errors.push({ index, row: index + 2, error, ...(duplicateFields.length ? { duplicateFields } : {}) });
              rowResults.push({
                index,
                row: index + 2,
                status: 'failed',
                error,
                ...(duplicateFields.length ? { duplicateFields } : {}),
              });
              return;
            }
            const lead = result.lead as {
              leadNumber?: string | null;
              status?: string;
              owner?: { firstName?: string | null; lastName?: string | null } | null;
              project?: { name?: string | null } | null;
            } | null;
            const assignment = validRows[offset].input.importAssignment;
            rowResults.push({
              index,
              row: index + 2,
              status: 'success',
              id: result.leadId,
              action: result.action,
              ...('assignmentWarning' in result && result.assignmentWarning ? { warning: result.assignmentWarning } : {}),
              leadNumber: lead?.leadNumber || undefined,
              projectName: lead?.project?.name || undefined,
              leadStatus: lead?.status || assignment?.status,
              assignedOwner: [lead?.owner?.firstName, lead?.owner?.lastName].filter(Boolean).join(' ') || undefined,
              assignmentGroup: assignment?.status.toUpperCase() === 'BOOKED'
                ? 'Booked Bucket'
                : assignment?.ownerId
                ? 'Mapped owner'
                : assignment?.userType || 'System Administrator fallback',
            });
          });
        }
        rowResults.sort((left, right) => left.index - right.index);
        errors.sort((left, right) => left.index - right.index);
        if (asyncLeadImport) {
          const failedCount = rowResults.filter((item) => item.status === 'failed').length;
          const status = stagedBatches.length ? 'QUEUED' : failedCount ? 'FAILED' : 'COMPLETED';
          const summary = buildLeadImportSummary(records.length, 0, rowResults);
          const updateJob = prisma.leadImportJob.update({
            where: { id: importJob.id, tenantId: req.tenantId! },
            data: {
              status,
              processedCount: rowResults.length,
              failedCount,
              skippedCount: rowResults.filter((item) => item.status === 'skipped').length,
              rowResults: asJsonInput(rowResults),
              ...(stagedBatches.length ? {} : { completedAt: new Date() }),
            },
          });
          if (stagedBatches.length) {
            await prisma.$transaction([
              ...Array.from({ length: Math.ceil(stagedBatches.length / 50) }, (_, chunk) =>
                prisma.leadImportBatch.createMany({ data: stagedBatches.slice(chunk * 50, (chunk + 1) * 50) })),
              updateJob,
            ]);
          } else {
            await updateJob;
          }
          const bookedBucketSummary = {
            leadCount: queuedBookedBucketCount,
            ownerCount: bookedBucketOwnerCount,
            isActive: bookedBucketSetting?.isActive ?? false,
            warning: queuedBookedBucketCount > 0 && (!(bookedBucketSetting?.isActive) || bookedBucketOwnerCount === 0),
            warningMessage: !(bookedBucketSetting?.isActive)
              ? 'Booked Bucket is inactive; imported Booked leads were not moved.'
              : bookedBucketOwnerCount === 0
                ? 'No active Booked Bucket owners are configured; the Admin fallback was used.'
                : null,
          };
          if (!stagedBatches.length) {
            return res.status(201).json({
              success: true,
              data: {
                count: 0,
                linkedEnquiries: 0,
                errors,
                rowResults,
                summary,
                job: {
                  id: importJob.id, status, totalRows: records.length, batchSize: requestedBatchSize,
                  threads: requestedThreads, createdCount: 0, linkedCount: 0,
                  processedCount: rowResults.length, failedCount,
                  skippedCount: rowResults.filter((item) => item.status === 'skipped').length,
                },
                assignmentSummary: { bookedBucket: bookedBucketSummary },
              },
            });
          }
          return res.status(202).json({
            success: true,
            data: {
              count: 0,
              linkedEnquiries: 0,
              errors,
              rowResults,
              summary: null,
              job: {
                id: importJob.id, status, totalRows: records.length, batchSize: requestedBatchSize,
                threads: requestedThreads, createdCount: 0, linkedCount: 0,
                processedCount: rowResults.length, failedCount,
                skippedCount: rowResults.filter((item) => item.status === 'skipped').length,
              },
              assignmentSummary: { bookedBucket: bookedBucketSummary },
            },
          });
        }

        const bookedBucketRows = rowResults.filter((item) => item.status === 'success' && item.leadStatus?.toUpperCase() === 'BOOKED');
        const bookedBucketSummary = {
          leadCount: bookedBucketRows.length,
          ownerCount: bookedBucketOwnerCount,
          isActive: bookedBucketSetting?.isActive ?? false,
          warning: bookedBucketRows.length > 0 && (!(bookedBucketSetting?.isActive) || bookedBucketOwnerCount === 0),
          warningMessage: !(bookedBucketSetting?.isActive)
            ? 'Booked Bucket is inactive; imported Booked leads were not moved.'
            : bookedBucketOwnerCount === 0
              ? 'No active Booked Bucket owners are configured; the Admin fallback was used.'
              : null,
        };
        const failedCount = rowResults.filter((item) => item.status === 'failed').length;
        const importStatus = failedCount === 0
          ? 'COMPLETED'
          : created + linkedEnquiries > 0
            ? 'PARTIAL'
            : 'FAILED';
        const summary = buildLeadImportSummary(records.length, created + linkedEnquiries, rowResults);
        await prisma.leadImportJob.update({
          where: { id: importJob.id, tenantId: req.tenantId! },
          data: {
            status: importStatus,
            createdCount: created,
            linkedCount: linkedEnquiries,
            failedCount,
            rowResults: asJsonInput(rowResults),
            completedAt: new Date(),
          },
        });
        await prisma.auditLog.create({
          data: {
            tenantId: req.tenantId!,
            userId: req.user!.id,
            action: 'LEAD_IMPORT_COMPLETED',
            objectType: 'LeadImportJob',
            objectId: importJob.id,
            newValues: {
              totalRows: records.length,
              createdCount: created,
              linkedCount: linkedEnquiries,
              failedCount,
              skippedCount: summary.skipped,
              status: importStatus,
              bookedBucket: bookedBucketSummary,
            },
          },
        });
        if (created + linkedEnquiries === 0 && errors.length) {
          return res.status(201).json({
            success: true,
            data: {
              count: 0,
              linkedEnquiries: 0,
              errors,
              rowResults,
              summary,
              job: { id: importJob.id, status: importStatus, totalRows: records.length, createdCount: created, linkedCount: linkedEnquiries, failedCount },
              assignmentSummary: { bookedBucket: bookedBucketSummary },
            },
          });
        }
        return res.status(201).json({
          success: true,
          data: {
            count: created,
            linkedEnquiries,
            errors,
            rowResults,
            summary,
            job: { id: importJob.id, status: importStatus, totalRows: records.length, createdCount: created, linkedCount: linkedEnquiries, failedCount },
            assignmentSummary: { bookedBucket: bookedBucketSummary },
          },
        });
      }

      if (standardConfig.model === 'unit') {
        const rowResults: Array<{ index: number; status: 'success' | 'failed'; error?: string; id?: string; action?: string; safeToRetry?: boolean }> = [];
        const numericFields = new Set(['floor', 'area', 'price', 'buildupArea', 'minimumBookingAmount', 'areaField', 'gst']);
        for (const [index, row] of records.entries()) {
          const data: Record<string, unknown> = {};
          let invalidValue = '';
          for (const field of fields as string[]) {
            const raw = String(row[field] ?? '').trim();
            if (!raw) continue;
            const destination = UNIT_UPDATE_COLUMNS[field];
            if (numericFields.has(destination)) {
              const value = Number(raw);
              if (!Number.isFinite(value)) { invalidValue = `${field}: Enter a valid number.`; break; }
              data[destination] = value;
            } else {
              data[destination] = destination === 'status' ? raw.toUpperCase() : raw;
            }
          }
          if (invalidValue) {
            rowResults.push({ index, status: 'failed', error: invalidValue, safeToRetry: true });
            continue;
          }
          const validation = unitSchema.safeParse(data);
          if (!validation.success) {
            const issue = validation.error.issues[0];
            rowResults.push({ index, status: 'failed', error: issue ? `${issue.path.length ? `${issue.path.join('.')}: ` : ''}${issue.message}` : 'Invalid Unit values.', safeToRetry: true });
            continue;
          }
          const result = await createUnitRecord(req.tenantId!, req.user!.id, validation.data);
          if (result.status >= 500) throw new Error(result.error || 'Unit creation failed on the server.');
          if (result.status !== 201) {
            rowResults.push({ index, status: 'failed', error: result.error, safeToRetry: true });
          } else {
            rowResults.push({ index, status: 'success', id: result.data.id, action: 'CREATE' });
          }
        }
        const count = rowResults.filter((row) => row.status === 'success').length;
        const errors = rowResults.filter((row) => row.status === 'failed').map(({ index, error }) => ({ index, error }));
        return res.status(201).json({
          success: true,
          data: { count, errors, rowResults },
        });
      }

      if (standardConfig.model === 'activity') {
        const rowResults: Array<{ index: number; status: 'success' | 'failed'; error?: string; id?: string; action?: string; safeToRetry?: boolean }> = [];
        for (const [index, row] of records.entries()) {
          const data: Record<string, string> = {};
          for (const field of fields as string[]) {
            const value = String(row[field] ?? '').trim();
            if (value) data[field] = ['type', 'status', 'priority'].includes(field) ? value.toUpperCase() : value;
          }
          if (data.dueDate && Number.isNaN(new Date(data.dueDate).getTime())) {
            rowResults.push({ index, status: 'failed', error: 'dueDate: Enter a valid date.', safeToRetry: true });
            continue;
          }
          const parsed = activitySchema.safeParse(data);
          if (!parsed.success) {
            const issue = parsed.error.issues[0];
            rowResults.push({ index, status: 'failed', error: issue ? `${issue.path.length ? `${issue.path.join('.')}: ` : ''}${issue.message}` : 'Invalid Activity values.', safeToRetry: true });
            continue;
          }
          const leadIds = new Set([parsed.data.leadId, parsed.data.customerId].filter((id): id is string => Boolean(id)));
          let missingLead = false;
          for (const id of leadIds) {
            if (!await prisma.lead.findFirst({ where: { id, tenantId: req.tenantId! }, select: { id: true } })) {
              missingLead = true;
              break;
            }
          }
          if (missingLead) {
            rowResults.push({ index, status: 'failed', error: 'Linked lead was not found in this company.', safeToRetry: true });
            continue;
          }
          const result = await createActivityRecord(req, parsed.data);
          if (result.status >= 500) throw new Error(result.error || 'Activity creation failed on the server.');
          if (result.status !== 201) rowResults.push({ index, status: 'failed', error: result.error, safeToRetry: true });
          else rowResults.push({ index, status: 'success', id: result.data.id, action: 'CREATE' });
        }
        const count = rowResults.filter((row) => row.status === 'success').length;
        const errors = rowResults.filter((row) => row.status === 'failed').map(({ index, error }) => ({ index, error }));
        return res.status(201).json({
          success: true,
          data: { count, errors, rowResults },
        });
      }

      if (standardConfig.model === 'callDetail') {
        const rowResults: Array<{ index: number; status: 'success' | 'failed'; error?: string; id?: string; action?: string; safeToRetry?: boolean }> = [];
        for (const [index, row] of records.entries()) {
          const data: Record<string, string> = {};
          for (const field of fields as string[]) {
            const value = String(row[field] ?? '').trim();
            if (value) data[field] = ['callType', 'status'].includes(field) ? value.toUpperCase() : value;
          }
          const parsed = callDetailSchema.safeParse(data);
          if (!parsed.success) {
            const issue = parsed.error.issues[0];
            rowResults.push({ index, status: 'failed', error: issue ? `${issue.path.join('.')}: ${issue.message}` : 'Invalid Call Detail values.', safeToRetry: true });
            continue;
          }
          const result = await createCallDetailRecord(req, parsed.data);
          if (result.status >= 500) throw new Error(result.error || 'Call Detail creation failed on the server.');
          if (result.status !== 201) rowResults.push({ index, status: 'failed', error: result.error, safeToRetry: true });
          else rowResults.push({ index, status: 'success', id: result.data.id, action: 'CREATE' });
        }
        const count = rowResults.filter((row) => row.status === 'success').length;
        const errors = rowResults.filter((row) => row.status === 'failed').map(({ index, error }) => ({ index, error }));
        return res.status(201).json({
          success: true,
          data: { count, errors, rowResults },
        });
      }

      if (standardConfig.model === 'task') {
        const rowResults: Array<{ index: number; status: 'success' | 'failed'; error?: string; id?: string; action?: string; safeToRetry?: boolean }> = [];
        const validateReferences = customImportReferenceValidator(req);
        for (const [index, row] of records.entries()) {
          const status = TASK_STATUS_VALUES[String(row.sf_Status || '').trim().toLowerCase()];
          const rawPriority = String(row.sf_Priority || '').trim().toLowerCase();
          const priority = rawPriority ? TASK_PRIORITY_VALUES[rawPriority] : undefined;
          if (!status || (rawPriority && !priority)) {
            rowResults.push({ index, status: 'failed', error: 'Unsupported Task status or priority.', safeToRetry: true });
            continue;
          }
          const date = taskSchema.shape.dueDate.safeParse(row.sf_ActivityDate);
          if (!date.success) {
            rowResults.push({ index, status: 'failed', error: `sf_ActivityDate: ${date.error.issues[0]?.message || 'Invalid date.'}`, safeToRetry: true });
            continue;
          }
          const data = {
            type: 'TASK',
            subject: String(row.sf_Subject || '').trim(),
            description: String(row.sf_Description || '').trim() || undefined,
            dueDate: date.data,
            status,
            priority,
            assignedToId: String(row.sf_OwnerId || '').trim(),
            leadId: String(row.sf_WhoId || '').trim(),
          };
          const parsed = activitySchema.safeParse(data);
          if (!parsed.success) {
            const issue = parsed.error.issues[0];
            rowResults.push({ index, status: 'failed', error: issue ? `${issue.path.join('.')}: ${issue.message}` : 'Invalid Task values.', safeToRetry: true });
            continue;
          }
          const lead = await prisma.lead.findFirst({ where: { id: parsed.data.leadId!, tenantId: req.tenantId! }, select: { id: true } });
          if (!lead) {
            rowResults.push({ index, status: 'failed', error: 'Linked Lead was not found in this company.', safeToRetry: true });
            continue;
          }
          const relatedId = String(row.sf_WhatId || '').trim();
          const relatedField = await resolveTaskRelatedTo(validateReferences, relatedId);
          if (!relatedField) {
            rowResults.push({ index, status: 'failed', error: 'Related To must identify one accessible Site Visit, Project or Unit.', safeToRetry: true });
            continue;
          }
          const result = await createActivityRecord(req, { ...parsed.data, [relatedField]: relatedId }, true);
          if (result.status >= 500) throw new Error(result.error || 'Task creation failed on the server.');
          if (result.status !== 201) rowResults.push({ index, status: 'failed', error: result.error, safeToRetry: true });
          else rowResults.push({ index, status: 'success', id: result.data.id, action: 'CREATE' });
        }
        const count = rowResults.filter((row) => row.status === 'success').length;
        const errors = rowResults.filter((row) => row.status === 'failed').map(({ index, error }) => ({ index, error }));
        return res.status(201).json({
          success: true,
          data: { count, errors, rowResults },
        });
      }

      if (standardConfig.model === 'siteVisit') {
        const rowResults: Array<{ index: number; status: 'success' | 'failed'; error?: string; id?: string; action?: string; safeToRetry?: boolean }> = [];
        const customFields = availableFields.filter((field) => fields.includes(field.name) && !siteVisitImportFieldNames.includes(field.name));
        const validateReferences = customImportReferenceValidator(req);
        for (const [index, row] of records.entries()) {
          const data: Record<string, unknown> = {};
          let invalidValue = '';
          for (const field of fields as string[]) {
            if (!siteVisitImportFieldNames.includes(field)) continue;
            const value = String(row[field] ?? '').trim();
            if (!value) continue;
            if (field === 'transportRequired') {
              const normalized = value.toLowerCase();
              if (!['true', 'false', '1', '0', 'yes', 'no'].includes(normalized)) {
                invalidValue = `${field}: Enter a valid true/false value.`;
                break;
              }
              data[field] = ['true', '1', 'yes'].includes(normalized);
            } else if (field === 'rating') {
              const number = Number(value);
              if (!Number.isFinite(number)) { invalidValue = `${field}: Enter a valid number.`; break; }
              data[field] = number;
            } else {
              data[field] = field === 'status' ? value.toUpperCase() : value;
            }
          }
          const parsed = siteVisitSchema.safeParse(data);
          if (invalidValue || !parsed.success) {
            const issue = parsed.success ? undefined : parsed.error.issues[0];
            rowResults.push({ index, status: 'failed', error: invalidValue || (issue ? `${issue.path.length ? `${issue.path.join('.')}: ` : ''}${issue.message}` : 'Invalid SiteVisit values.'), safeToRetry: true });
            continue;
          }
          if (parsed.data.status === 'CANCELLED' && parsed.data.assigneeId) {
            rowResults.push({ index, status: 'failed', error: 'An assignee cannot be set when creating a cancelled site visit.', safeToRetry: true });
            continue;
          }
          try {
            const custom = prepareCustomImportRow(row, customFields, false);
            const customError = custom.error || await validateReferences(customFields, custom.data);
            if (customError) {
              rowResults.push({ index, status: 'failed', error: customError, safeToRetry: true });
              continue;
            }
            const result = await createSiteVisitRecord(req, { ...parsed.data, ...(customFields.length ? { customFields: custom.data } : {}) });
            if (result.status >= 500) throw new Error(result.error || 'Site visit creation failed on the server.');
            if (result.status !== 201) rowResults.push({ index, status: 'failed', error: result.error, safeToRetry: true });
            else rowResults.push({ index, status: 'success', id: result.data.id, action: 'CREATE' });
          } catch (error) {
            const knownError = siteVisitCreationError(error);
            if (knownError) rowResults.push({ index, status: 'failed', error: knownError.error, safeToRetry: true });
            else throw error;
          }
        }
        const count = rowResults.filter((row) => row.status === 'success').length;
        const errors = rowResults.filter((row) => row.status === 'failed').map(({ index, error }) => ({ index, error }));
        return res.status(201).json({
          success: true,
          data: { count, errors, rowResults },
        });
      }

      if (standardConfig.model === 'followUp') {
        const rowResults: Array<{ index: number; status: 'success' | 'failed'; error?: string; id?: string; action?: string; safeToRetry?: boolean }> = [];
        for (const [index, row] of records.entries()) {
          const data: Record<string, unknown> = {};
          let invalidValue = '';
          for (const field of fields as string[]) {
            const value = String(row[field] ?? '').trim();
            if (!value) continue;
            if (['awaitedFollowUp', 'isSystemCancelled', 'testCheckbox'].includes(field)) {
              const normalized = value.toLowerCase();
              if (!['true', 'false', '1', '0', 'yes', 'no'].includes(normalized)) {
                invalidValue = `${field}: Enter a valid true/false value.`;
                break;
              }
              data[field] = ['true', '1', 'yes'].includes(normalized);
            } else {
              data[field] = field === 'status' ? value.toUpperCase() : value;
            }
          }
          if (invalidValue) {
            rowResults.push({ index, status: 'failed', error: invalidValue, safeToRetry: true });
            continue;
          }
          const parsed = followUpSchema.safeParse(data);
          if (!parsed.success) {
            const issue = parsed.error.issues[0];
            rowResults.push({ index, status: 'failed', error: issue ? `${issue.path.length ? `${issue.path.join('.')}: ` : ''}${issue.message}` : 'Invalid FollowUp values.', safeToRetry: true });
            continue;
          }
          if (Number.isNaN(new Date(parsed.data.dueDate).getTime())) {
            rowResults.push({ index, status: 'failed', error: 'dueDate: Enter a valid date.', safeToRetry: true });
            continue;
          }
          try {
            const result = await createFollowUpRecord(req, parsed.data);
            if (result.status >= 500) throw new Error(result.error || 'Follow-up creation failed on the server.');
            if (result.status !== 201) rowResults.push({ index, status: 'failed', error: result.error, safeToRetry: true });
            else rowResults.push({ index, status: 'success', id: result.data.id, action: 'CREATE' });
          } catch (error) {
            if (error instanceof DuplicateScheduledFollowUpError) {
              rowResults.push({ index, status: 'failed', error: error.message, safeToRetry: true });
            } else throw error;
          }
        }
        const count = rowResults.filter((row) => row.status === 'success').length;
        const errors = rowResults.filter((row) => row.status === 'failed').map(({ index, error }) => ({ index, error }));
        return res.status(201).json({
          success: true,
          data: { count, errors, rowResults },
        });
      }

      if (standardConfig.model === 'project') {
        const rowResults: Array<{ index: number; status: 'success' | 'failed'; error?: string; id?: string; action?: string; safeToRetry?: boolean }> = [];
        const numericFields = new Set(['latitude', 'longitude', 'allowedRadiusMeters', 'totalUnits']);
        for (const [index, row] of records.entries()) {
          const data: Record<string, unknown> = {};
          let invalidValue = '';
          for (const field of fields as string[]) {
            const raw = String(row[field] ?? '').trim();
            if (!raw) continue;
            if (numericFields.has(field)) {
              const value = Number(raw);
              if (!Number.isFinite(value)) { invalidValue = `${field}: Enter a valid number.`; break; }
              data[field] = value;
            } else {
              data[field] = raw;
            }
          }
          if (invalidValue) {
            rowResults.push({ index, status: 'failed', error: invalidValue, safeToRetry: true });
            continue;
          }
          const validation = projectSchema.safeParse(data);
          if (!validation.success) {
            const issue = validation.error.issues[0];
            rowResults.push({ index, status: 'failed', error: issue ? `${issue.path.length ? `${issue.path.join('.')}: ` : ''}${issue.message}` : 'Invalid Project values.', safeToRetry: true });
            continue;
          }
          const result = await createProjectRecord(req.tenantId!, req.user!.id, validation.data);
          rowResults.push({ index, status: 'success', id: result.project.id, action: 'CREATE', ...(result.warning ? { warning: result.warning } : {}) });
        }
        const count = rowResults.filter((row) => row.status === 'success').length;
        const errors = rowResults.filter((row) => row.status === 'failed').map(({ index, error }) => ({ index, error }));
        return res.status(201).json({
          success: true,
          data: { count, errors, rowResults },
        });
      }

      return res.status(501).json({ success: false, error: 'Bulk import is not supported for this standard object.', notProcessed: true });
    }

    const selectedFields = availableFields.filter((field) => fields.includes(field.name));
    const validateReferences = customImportReferenceValidator(req);
    const prepared: Array<{ index: number; data: Record<string, unknown>; error?: string }> = [];
    for (const [index, row] of records.entries()) {
      const preparedRow = prepareCustomImportRow(row, selectedFields, false);
      const error = preparedRow.error || await validateReferences(selectedFields, preparedRow.data) || undefined;
      prepared.push({ index, data: preparedRow.data, error });
    }
    const validRows = prepared.filter((row) => !row.error);
    const result = validRows.length
      ? await bulkImportRecords(req.tenantId!, objectName.trim(), validRows.map((row) => row.data), req.user!.id)
      : { created: 0, errors: [], rowResults: [] };
    const rowResults = [
      ...prepared.filter((row) => row.error).map((row) => ({
        index: row.index, status: 'failed' as const, error: row.error, safeToRetry: true,
      })),
      ...result.rowResults.map((row) => ({ ...row, index: validRows[row.index].index })),
    ].sort((a, b) => a.index - b.index);
    const errors = rowResults.filter((row) => row.status === 'failed').map(({ index, error }) => ({ index, error: error || 'Invalid row' }));
    const finalResult = { ...result, errors, rowResults };
    if (result.created === 0 && errors.length > 0) {
      return res.status(201).json({
        success: true,
        data: finalResult,
      });
    }
    res.status(201).json({ success: true, data: finalResult });
  } catch (error: any) {
    if (leadImportJobId) {
      try {
        const rowResults = leadImportRowResults ?? [];
        const existingIndexes = new Set(rowResults.map((row) => row.index));
        if (leadImportCounts) {
          for (let index = 0; index < leadImportCounts.totalRows; index += 1) {
            if (!existingIndexes.has(index)) {
              rowResults.push({
                index,
                row: index + 2,
                status: 'failed',
                error: 'The row was not processed because the import stopped after a server error.',
              });
            }
          }
        }
        rowResults.sort((left, right) => left.index - right.index);
        const failedCount = rowResults.filter((row) => row.status === 'failed').length;
        const importedCount = leadImportCounts?.createdCount ?? 0;
        await prisma.leadImportJob.update({
          where: { id: leadImportJobId, tenantId: req.tenantId! },
          data: {
            status: importedCount + (leadImportCounts?.linkedCount ?? 0) > 0 ? 'PARTIAL' : 'FAILED',
            ...(leadImportCounts ? {
              createdCount: leadImportCounts.createdCount,
              linkedCount: leadImportCounts.linkedCount,
              failedCount,
              rowResults: asJsonInput(rowResults),
            } : {}),
            completedAt: new Date(),
          },
        });
      } catch (jobError) {
        console.error(`Unable to update failed Lead import job ${leadImportJobId}:`, jobError);
      }
    }
    console.error(`Data import failed for job ${leadImportJobId || 'not-created'}:`, error);
    const errorMessage = error instanceof Error && error.message.trim()
      ? error.message
      : 'Unknown server error.';
    const errorCode = error instanceof Prisma.PrismaClientKnownRequestError
      ? error.code
      : undefined;
    return res.status(500).json({
      success: false,
      error: 'The import failed because of a server error.',
      details: {
        jobId: leadImportJobId || null,
        message: errorMessage,
        ...(errorCode ? { code: errorCode } : {}),
      },
    });
  }
});

async function updateLeadImportRows(req: AuthRequest, res: Response, objectName: string, fields: string[], csv: string) {
  if (!fields.includes('id')) {
    return res.status(400).json({ success: false, error: 'Map the Lead record ID to update Leads.', notProcessed: true });
  }
  if (new Set(fields).size !== fields.length) {
    return res.status(400).json({ success: false, error: 'Map each CRM field only once.', notProcessed: true });
  }
  const object = await getObjectDefinition(req.tenantId!, objectName);
  if (!object) return res.status(404).json({ success: false, error: 'Object not found', notProcessed: true });
  const definitions = (await getFieldDefinitions(req.tenantId!, object.id) as Array<CustomImportField & {
    isActive: boolean;
    isSystemField: boolean;
    isCustomField?: boolean;
    isStandardField?: boolean;
  }>).filter((field) => field.isActive && !field.isSystemField);
  const available = new Map(definitions.map((field) => [field.name, field]));
  const nativeFields = new Set(Object.keys(leadUpdateSchema.shape));
  const persistedFields = new Set<string>(LEAD_DIFFABLE_FIELDS);
  const protectedFields = new Set(['ownerId', 'projectId', 'score', 'statusId', 'customFields']);
  const invalidFields = fields.filter((name) => {
    if (name === 'id') return false;
    const field = available.get(name);
    return !field || protectedFields.has(name) || (nativeFields.has(name) && !persistedFields.has(name))
      || (!nativeFields.has(name) && !(field.isCustomField && !field.isStandardField));
  });
  if (invalidFields.length) {
    return res.status(400).json({ success: false, error: `Fields not supported for Lead updates: ${invalidFields.join(', ')}`, notProcessed: true });
  }
  const permissions = await getUserFieldPermissions(req.tenantId!, req.user!.id, object.id);
  const deniedFields = fields.filter((name) => name !== 'id' && (
    available.get(name)?.editable === false || permissions.some((permission) => permission.fieldName === name && !permission.canEdit)
  ));
  if (deniedFields.length) {
    return res.status(403).json({ success: false, error: `You cannot edit fields: ${deniedFields.join(', ')}`, notProcessed: true });
  }
  if (Buffer.byteLength(csv, 'utf8') > MAX_IMPORT_BYTES) {
    return res.status(413).json({ success: false, error: 'CSV updates are limited to 25 MB.', notProcessed: true });
  }
  let rows: Record<string, string>[];
  try {
    rows = parse(csv, {
      columns: (headers: string[]) => {
        if (new Set(headers).size !== headers.length) throw new Error('CSV column names must be unique.');
        return headers;
      },
      skip_empty_lines: true, bom: true, trim: true,
    }) as Record<string, string>[];
  } catch (error) {
    return res.status(400).json({ success: false, error: error instanceof Error ? error.message : 'Invalid CSV.', notProcessed: true });
  }
  if (!rows.length || rows.length > MAX_IMPORT_RECORDS) {
    return res.status(400).json({ success: false, error: `Provide between 1 and ${MAX_IMPORT_RECORDS.toLocaleString()} rows.`, notProcessed: true });
  }
  const missing = fields.filter((field) => !Object.prototype.hasOwnProperty.call(rows[0], field));
  if (missing.length) {
    return res.status(400).json({ success: false, error: `CSV is missing selected fields: ${missing.join(', ')}`, notProcessed: true });
  }
  const customFields = definitions.filter((field) => fields.includes(field.name) && !nativeFields.has(field.name));
  const validateReferences = customImportReferenceValidator(req);
  const rowResults: Array<{ index: number; status: 'success' | 'failed'; error?: string; warning?: string; id?: string; action?: string; safeToRetry?: boolean }> = [];
  const seenIds = new Set<string>();
  for (const [index, row] of rows.entries()) {
    const fail = (error: string, safeToRetry = true) => rowResults.push({ index, status: 'failed', error, safeToRetry });
    const id = row.id.trim();
    if (!id) { fail('Lead record ID is required.'); continue; }
    if (seenIds.has(id)) { fail('The Lead record ID appears more than once in this upload.'); continue; }
    seenIds.add(id);
    const custom = prepareCustomImportRow(row, customFields, true);
    if (custom.error) { fail(custom.error); continue; }
    const referenceError = await validateReferences(customFields, custom.data);
    if (referenceError) { fail(referenceError); continue; }
    const data: Record<string, unknown> = {};
    if (customFields.length) data.customFields = custom.data;
    let invalidValue = '';
    for (const name of fields) {
      if (name === 'id' || !nativeFields.has(name)) continue;
      const field = available.get(name)!;
      const raw = row[name].trim();
      if (!raw) {
        const acceptsNull = leadUpdateSchema.safeParse({ [name]: null }).success;
        const acceptsBlank = leadUpdateSchema.safeParse({ [name]: '' }).success;
        if (field.required || (!acceptsNull && !acceptsBlank)) {
          invalidValue = `${field.label || name} cannot be cleared through the Lead workflow.`;
          break;
        }
        data[name] = acceptsNull ? null : '';
        continue;
      }
      const value = convertImportValue(raw, field.fieldType || 'text');
      const error = importValueError(value, field.fieldType || 'text', raw);
      if (error) { invalidValue = `${field.label || name}: ${error}`; break; }
      data[name] = name === 'status' && typeof value === 'string' ? normalizeLeadStatus(value) : value;
    }
    if (invalidValue) { fail(invalidValue); continue; }
    if (!Object.keys(data).length) { fail('Map at least one field to update.'); continue; }
    const result = await updateLeadRecord(req, id, data, req.tenantId!);
    if (!result.body.success) {
      fail(result.body.error || 'Lead update failed.', result.status < 500);
      continue;
    }
    rowResults.push({ index, status: 'success', id, action: 'UPDATE' });
  }
  const updated = rowResults.filter((row) => row.status === 'success').length;
  const errors = rowResults.filter((row) => row.status === 'failed').map(({ index, error }) => ({ index, error }));
  return res.status(updated ? 200 : 400).json({
    success: updated > 0,
    ...(updated ? {} : { error: errors[0]?.error || 'No Leads were updated.' }),
    data: { count: updated, updated, created: 0, errors, rowResults },
  });
}

router.post('/update', requirePermission('DATA_UPDATE'), (req: AuthRequest, res: Response, next) => {
  const objectName = typeof req.body?.objectName === 'string' ? req.body.objectName.trim().toLowerCase() : '';
  if (['lead', 'project', 'unit', 'user', 'followup', 'sitevisit', 'activity', 'task', 'calldetail', 'enquiry'].includes(objectName)) {
    const name = objectName === 'lead' ? 'Lead' : objectName === 'project' ? 'Project' : objectName === 'unit' ? 'Unit' : objectName === 'user' ? 'User' : objectName === 'followup' ? 'FollowUp' : objectName === 'sitevisit' ? 'SiteVisit' : objectName === 'task' ? 'Task' : objectName === 'calldetail' ? 'CallDetail' : objectName === 'enquiry' ? 'Enquiry' : 'Activity';
    return authorize(name, 'edit')(req, res, () =>
      objectName === 'task' ? authorize('Activity', 'edit')(req, res, next) : next());
  }
  return next();
}, async (req: AuthRequest, res: Response) => {
  try {
    const { objectName, fields, csv } = req.body ?? {};
    if (typeof objectName !== 'string' || !objectName.trim()) {
      return res.status(400).json({ success: false, error: 'objectName is required' });
    }
    if (!Array.isArray(fields) || fields.length === 0 || fields.some((field) => typeof field !== 'string')) {
      return res.status(400).json({ success: false, error: 'At least one field is required to update records' });
    }
    if (typeof csv !== 'string' || !csv.trim()) {
      return res.status(400).json({ success: false, error: 'CSV content is required' });
    }
    if (['project', 'unit', 'user', 'followup', 'sitevisit', 'activity', 'task', 'calldetail', 'enquiry'].includes(objectName.trim().toLowerCase())) {
      const objectKey = objectName.trim().toLowerCase();
      const isUnit = objectKey === 'unit';
      const isUser = objectKey === 'user';
      const isFollowUp = objectKey === 'followup';
      const isSiteVisit = objectKey === 'sitevisit';
      const isActivity = objectKey === 'activity';
      const isTask = objectKey === 'task';
      const isCallDetail = objectKey === 'calldetail';
      const isEnquiry = objectKey === 'enquiry';
      const label = isUnit ? 'Unit' : isUser ? 'User' : isFollowUp ? 'FollowUp' : isSiteVisit ? 'SiteVisit' : isActivity ? 'Activity' : isTask ? 'Task' : isCallDetail ? 'CallDetail' : isEnquiry ? 'Enquiry' : 'Project';
      const object = await getObjectDefinition(req.tenantId!, objectName.trim());
      if (!object) return res.status(404).json({ success: false, error: 'Object not found' });
      if (!fields.includes('id')) {
        return res.status(400).json({ success: false, error: `Map the ${label} record ID to update records.`, notProcessed: true });
      }
      const definitions = (isTask
        ? await getAllFieldDefinitions(req.tenantId!, object.id, object.name)
        : await getFieldDefinitions(req.tenantId!, object.id))
        .filter((field: { isActive: boolean; isSystemField: boolean; visible?: boolean; editable?: boolean }) =>
          field.isActive && !field.isSystemField && (!isTask || (field.visible !== false && field.editable !== false)));
      const available = new Set(definitions.map((field: { name: string }) => field.name));
      const invalidFields = fields.filter((field: string) => field !== 'id' && ((isActivity
        ? !activityUpdateFields.includes(field)
        : isTask ? !available.has(field) || !Object.prototype.hasOwnProperty.call(TASK_UPDATE_COLUMNS, field)
        : !available.has(field)) || (isUnit
        ? !Object.prototype.hasOwnProperty.call(UNIT_UPDATE_COLUMNS, field)
        : isUser ? !Object.prototype.hasOwnProperty.call(updateUserSchema.shape, field)
        : isFollowUp ? !Object.prototype.hasOwnProperty.call(followUpSchema.shape, field)
        : isSiteVisit ? field === 'customFields' || !Object.prototype.hasOwnProperty.call(updateSiteVisitSchema.shape, field)
        : isCallDetail ? !Object.prototype.hasOwnProperty.call(callDetailUpdateSchema.shape, field)
        : isEnquiry ? field === 'attributes' || !Object.prototype.hasOwnProperty.call(enquiryUpdateSchema.shape, field)
        : isActivity || isTask ? false
        : !projectUpdateFields.includes(field))));
      if (invalidFields.length) {
        return res.status(400).json({ success: false, error: `Fields not supported for ${label} updates: ${invalidFields.join(', ')}`, notProcessed: true });
      }
      const destinations = fields.filter((field: string) => field !== 'id').map((field: string) => isUnit ? UNIT_UPDATE_COLUMNS[field] : isTask ? TASK_UPDATE_COLUMNS[field] : field);
      if (new Set(destinations).size !== destinations.length) {
        return res.status(400).json({ success: false, error: 'Map each CRM field only once.', notProcessed: true });
      }
      const fieldPermissions = await getUserFieldPermissions(req.tenantId!, req.user!.id, object.id);
      const deniedFields = fields.filter((field: string) => field !== 'id' && fieldPermissions.some((permission) => permission.fieldName === field && (!permission.canEdit || (isTask && !permission.canRead))));
      if (deniedFields.length) {
        return res.status(403).json({ success: false, error: `You cannot edit fields: ${deniedFields.join(', ')}`, notProcessed: true });
      }
      if (Buffer.byteLength(csv, 'utf8') > MAX_IMPORT_BYTES) {
        return res.status(413).json({ success: false, error: 'CSV updates are limited to 25 MB.', notProcessed: true });
      }
      const rows = parse(csv, { columns: true, skip_empty_lines: true, bom: true, trim: true }) as Record<string, string>[];
      if (!rows.length || rows.length > MAX_IMPORT_RECORDS) {
        return res.status(400).json({ success: false, error: `Provide between 1 and ${MAX_IMPORT_RECORDS.toLocaleString()} rows.`, notProcessed: true });
      }
      const missing = fields.filter((field: string) => !Object.prototype.hasOwnProperty.call(rows[0], field));
      if (missing.length) {
        return res.status(400).json({ success: false, error: `CSV is missing selected fields: ${missing.join(', ')}`, notProcessed: true });
      }
      const rowResults: Array<{ index: number; status: 'success' | 'failed'; error?: string; warning?: string; id?: string; action?: string; safeToRetry?: boolean }> = [];
      const userScope = isUser ? await getRecordScope(req.user!, 'User', 'USER') : null;
      const validateTaskReferences = isTask ? customImportReferenceValidator(req) : null;
      const numericFields = new Set(isUnit
        ? ['floor', 'area', 'price', 'buildupArea', 'minimumBookingAmount', 'areaField', 'gst']
        : isSiteVisit ? ['rating'] : isUser || isFollowUp || isActivity || isTask || isCallDetail || isEnquiry ? [] : ['latitude', 'longitude', 'allowedRadiusMeters', 'totalUnits']);
      for (const [index, row] of rows.entries()) {
        const fail = (message: string, safeToRetry = true) => rowResults.push({ index, status: 'failed', error: message, safeToRetry });
        const id = String(row.id || '').trim();
        if (!id) { fail(`${label} record ID is required.`); continue; }
        if (userScope && userScope.type !== 'ALL' && !(userScope.type === 'OWNER' ? userScope.userId === id : userScope.userIds.includes(id))) {
          fail('User not found.');
          continue;
        }
        const data: Record<string, unknown> = {};
        let invalidValue = '';
        for (const field of fields as string[]) {
          if (field === 'id' || !String(row[field] ?? '').trim()) continue;
          const destination = isUnit ? UNIT_UPDATE_COLUMNS[field] : isTask ? TASK_UPDATE_COLUMNS[field] : field;
          if (numericFields.has(destination)) {
            const value = Number(row[field]);
            if (!Number.isFinite(value)) { invalidValue = `${field}: Enter a valid number.`; break; }
            data[destination] = value;
          } else if (isTask && ['status', 'priority'].includes(destination)) {
            const value = row[field].trim().toLowerCase();
            const options: Record<string, Record<string, string>> = { status: TASK_STATUS_VALUES, priority: TASK_PRIORITY_VALUES };
            const normalized = options[destination][value];
            if (!normalized) { invalidValue = `${field}: Unsupported task ${destination}.`; break; }
            data[destination] = normalized;
          } else if ((isFollowUp && ['awaitedFollowUp', 'isSystemCancelled', 'testCheckbox'].includes(destination))
            || (isSiteVisit && destination === 'transportRequired')) {
            const value = row[field].trim().toLowerCase();
            if (!['true', 'false', '1', '0', 'yes', 'no'].includes(value)) {
              invalidValue = `${field}: Enter a valid true/false value.`;
              break;
            }
            data[destination] = ['true', '1', 'yes'].includes(value);
          } else if ((isTask && destination === 'dueDate' && !taskSchema.shape.dueDate.safeParse(row[field]).success)
            || ((isFollowUp || isActivity) && destination === 'dueDate' && Number.isNaN(new Date(row[field]).getTime()))) {
            invalidValue = `${field}: Enter a valid date.`;
            break;
          } else {
            data[destination] = destination === 'status' || (isActivity && ['type', 'priority'].includes(destination))
              ? row[field].trim().toUpperCase() : row[field];
          }
        }
        if (invalidValue) { fail(invalidValue); continue; }
        if (!Object.keys(data).length) { fail('Provide at least one non-empty field to update.'); continue; }
        try {
          if (isUnit) {
            if (typeof data.projectId === 'string') {
              const projectValue = data.projectId.trim();
              const project = await prisma.project.findFirst({
                where: { tenantId: req.tenantId!, OR: [{ id: projectValue }, { name: { equals: projectValue, mode: 'insensitive' } }] },
                select: { id: true },
              });
              if (!project) { fail(`Project "${projectValue}" was not found.`); continue; }
              data.projectId = project.id;
            }
            if (typeof data.ownerId === 'string') {
              const ownerValue = data.ownerId.trim();
              const owner = await prisma.user.findFirst({
                where: { tenantId: req.tenantId!, OR: [{ id: ownerValue }, { email: { equals: ownerValue, mode: 'insensitive' } }] },
                select: { id: true },
              });
              if (!owner) { fail(`Owner "${ownerValue}" was not found.`); continue; }
              data.ownerId = owner.id;
            }
            let missingLead = '';
            for (const field of ['customerLeadId', 'bookingLeadId', 'opportunityLeadId']) {
              if (typeof data[field] !== 'string') continue;
              const leadValue = data[field].trim();
              const lead = await prisma.lead.findFirst({
                where: { tenantId: req.tenantId!, OR: [{ id: leadValue }, { leadNumber: { equals: leadValue, mode: 'insensitive' } }] },
                select: { id: true },
              });
              if (!lead) { missingLead = `${field}: Lead "${leadValue}" was not found.`; break; }
              data[field] = lead.id;
            }
            if (missingLead) { fail(missingLead); continue; }
            const result = await updateUnitRecord(req.tenantId!, req.user!.id, id, data);
            if (result.status !== 200) { fail(result.error); continue; }
            rowResults.push({ index, status: 'success', id: result.data.id, action: 'UPDATE' });
          } else if (isUser) {
            const result = await updateUserRecord(req.tenantId!, req.user!.id, id, data);
            if (result.status !== 200) { fail(result.error); continue; }
            rowResults.push({ index, status: 'success', id: result.data.id, action: 'UPDATE' });
          } else if (isFollowUp) {
            const result = await updateFollowUpRecord(req, id, data);
            if (result.status !== 200) { fail(result.error); continue; }
            rowResults.push({ index, status: 'success', id: result.data.id, action: 'UPDATE' });
          } else if (isSiteVisit) {
            const result = await updateSiteVisitRecord(req, id, data);
            if (result.status !== 200) { fail(result.error); continue; }
            rowResults.push({ index, status: 'success', id: result.data.id, action: 'UPDATE' });
          } else if (isActivity) {
            const result = await updateActivityRecord(req, id, data);
            if (result.status !== 200) { fail(result.error); continue; }
            rowResults.push({ index, status: 'success', id: result.data.id, action: 'UPDATE' });
          } else if (isTask) {
            if (typeof data.relatedTo === 'string') {
              const relatedId = data.relatedTo.trim();
              const relatedField = await resolveTaskRelatedTo(validateTaskReferences!, relatedId);
              if (!relatedField) { fail('Related To must identify one accessible Site Visit, Project or Unit.'); continue; }
              delete data.relatedTo;
              data[relatedField] = relatedId;
            }
            if (typeof data.leadId === 'string') {
              const leadValue = data.leadId.trim();
              const lead = await prisma.lead.findFirst({
                where: { tenantId: req.tenantId!, OR: [{ id: leadValue }, { leadNumber: { equals: leadValue, mode: 'insensitive' } }] },
                select: { id: true },
              });
              if (!lead) { fail(`Lead "${leadValue}" was not found.`); continue; }
              data.leadId = lead.id;
            }
            if (typeof data.assignedToId === 'string') {
              const ownerValue = data.assignedToId.trim();
              const owner = await prisma.user.findFirst({
                where: { tenantId: req.tenantId!, OR: [{ id: ownerValue }, { email: { equals: ownerValue, mode: 'insensitive' } }] },
                select: { id: true },
              });
              if (!owner) { fail(`Owner "${ownerValue}" was not found.`); continue; }
              data.assignedToId = owner.id;
            }
            const result = await updateActivityRecord(req, id, data, 'TASK');
            if (result.status !== 200) { fail(result.error); continue; }
            rowResults.push({ index, status: 'success', id: result.data.id, action: 'UPDATE' });
          } else if (isCallDetail) {
            const result = await updateCallDetailRecord(req, id, data);
            if (result.status !== 200) { fail(result.error); continue; }
            rowResults.push({ index, status: 'success', id: result.data.id, action: 'UPDATE' });
          } else if (isEnquiry) {
            const result = await updateEnquiryRecord(req, id, data);
            if (result.status !== 200) { fail(result.error); continue; }
            rowResults.push({ index, status: 'success', id: result.data.id, action: 'UPDATE' });
          } else {
            const result = await updateProjectRecord(req.tenantId!, req.user!.id, id, data);
            if (!result) { fail('Project not found.'); continue; }
            rowResults.push({ index, status: 'success', id: result.project.id, action: 'UPDATE', ...(result.warning ? { warning: result.warning } : {}) });
          }
        } catch (error) {
          if (error instanceof z.ZodError) {
            const issue = error.issues[0];
            fail(issue ? `${issue.path.length ? `${issue.path.join('.')}: ` : ''}${issue.message}` : `Invalid ${label} values.`);
          } else if (error instanceof Error && error.message === 'UNIT_HAS_ACTIVE_BOOKING') {
            fail('Unit status is controlled by its active booking');
          } else if (error instanceof DuplicateScheduledFollowUpError) {
            fail(error.message);
          } else if (isSiteVisit && error instanceof Error && error.message === 'PROJECT_NOT_AVAILABLE') {
            fail('Project not found');
          } else if (isSiteVisit && error instanceof Error && ['SVC_QUEUE_NOT_CONFIGURED', 'NO_ELIGIBLE_SVC_MEMBER', 'SVC_ASSIGNEE_NOT_ELIGIBLE'].includes(error.message)) {
            fail('No eligible SVC owner is configured for this project.');
          } else {
            console.error(`${label} import update failed:`, error);
            fail('This row could not be updated.', false);
          }
        }
      }
      const updated = rowResults.filter((row) => row.status === 'success').length;
      const errors = rowResults.filter((row) => row.status === 'failed').map(({ index, error }) => ({ index, error }));
      return res.status(updated ? 200 : 400).json({
        success: updated > 0,
        ...(updated ? {} : { error: errors[0]?.error || `No ${label} records were updated.` }),
        data: { count: updated, updated, errors, rowResults },
      });
    }
    if (objectName.trim().toLowerCase() !== 'lead') {
      const object = await getObjectDefinition(req.tenantId!, objectName.trim());
      if (!object) return res.status(404).json({ success: false, error: 'Object not found' });
      if (object.objectType === 'custom') {
        if (object.approvalDataSource) {
          return res.status(405).json({ success: false, error: 'Linked approval records are read-only', notProcessed: true });
        }
        if (new Set(fields).size !== fields.length) {
          return res.status(400).json({ success: false, error: 'Map each CRM field only once.', notProcessed: true });
        }
        if (fields.includes('ownerId')) {
          return res.status(400).json({ success: false, error: 'Assign record owners through the normal owner action.', notProcessed: true });
        }
        if (!fields.includes('id')) {
          return res.status(400).json({ success: false, error: 'Map the record ID to update custom records.', notProcessed: true });
        }
        const permissions = await getUserObjectPermissions(req.tenantId!, req.user!.id, object.name, req.user);
        const fullAccess = req.user!.isSuperAdmin || (!permissions && (await EffectivePermissionService.getEffectivePermissionsCached(req.user!, req.user!.id))
          .some((permission) => permission.name === 'FULL_SYSTEM_ACCESS'));
        if (!fullAccess && !permissions?.canUpdate && !permissions?.modifyAll) {
          return res.status(403).json({ success: false, error: 'Insufficient permissions to update this object.', notProcessed: true });
        }
        const definitions = (await getFieldDefinitions(req.tenantId!, object.id) as Array<CustomImportField & { isActive: boolean; isSystemField: boolean }>)
          .filter((field: { isActive: boolean; isSystemField: boolean }) => field.isActive && !field.isSystemField);
        const available = new Map(definitions.map((field) => [field.name, field]));
        const invalidFields = fields.filter((field: string) => field !== 'id' && !available.has(field));
        if (invalidFields.length) {
          return res.status(400).json({ success: false, error: `Invalid fields: ${invalidFields.join(', ')}`, notProcessed: true });
        }
        const fieldPermissions = await getUserFieldPermissions(req.tenantId!, req.user!.id, object.id);
        const deniedFields = fields.filter((field: string) => field !== 'id' && (
          available.get(field)?.editable === false
          || fieldPermissions.some((permission) => permission.fieldName === field && !permission.canEdit)));
        if (deniedFields.length) {
          return res.status(403).json({ success: false, error: `You cannot edit fields: ${deniedFields.join(', ')}`, notProcessed: true });
        }
        if (Buffer.byteLength(csv, 'utf8') > MAX_IMPORT_BYTES) {
          return res.status(413).json({ success: false, error: 'CSV updates are limited to 25 MB.', notProcessed: true });
        }
        let rows: Record<string, string>[];
        try {
          rows = parse(csv, {
            columns: (headers: string[]) => {
              if (new Set(headers).size !== headers.length) throw new Error('CSV column names must be unique.');
              return headers;
            },
            skip_empty_lines: true, bom: true, trim: true,
          }) as Record<string, string>[];
        } catch (error) {
          return res.status(400).json({ success: false, error: error instanceof Error ? error.message : 'Invalid CSV.', notProcessed: true });
        }
        if (!rows.length || rows.length > MAX_IMPORT_RECORDS) {
          return res.status(400).json({ success: false, error: `Provide between 1 and ${MAX_IMPORT_RECORDS.toLocaleString()} rows.`, notProcessed: true });
        }
        const missing = fields.filter((field: string) => !Object.prototype.hasOwnProperty.call(rows[0], field));
        if (missing.length) {
          return res.status(400).json({ success: false, error: `CSV is missing selected fields: ${missing.join(', ')}`, notProcessed: true });
        }
        const rowResults: Array<{ index: number; status: 'success' | 'failed'; error?: string; id?: string; action?: string; safeToRetry?: boolean }> = [];
        const selectedFields = definitions.filter((field) => fields.includes(field.name));
        const validateReferences = customImportReferenceValidator(req);
        for (const [index, row] of rows.entries()) {
          const fail = (message: string, safeToRetry = true) => rowResults.push({ index, status: 'failed', error: message, safeToRetry });
          const id = String(row.id || '').trim();
          if (!id) { fail('Record ID is required.'); continue; }
          const existing = await getRecord(req.tenantId!, object.name, id);
          if (!existing || !existing.isActive) { fail('Record not found.'); continue; }
          if (!fullAccess && !permissions?.modifyAll && existing.ownerId !== req.user!.id) {
            fail('You do not have access to update this record.');
            continue;
          }
          const { data, error: invalidValue } = prepareCustomImportRow(row, selectedFields, true);
          if (invalidValue) { fail(invalidValue); continue; }
          if (!Object.keys(data).length) { fail('Map at least one field to update.'); continue; }
          const referenceError = await validateReferences(selectedFields, data);
          if (referenceError) { fail(referenceError); continue; }
          try {
            const updated = await updateRecord(req.tenantId!, object.name, id, data, req.user!.id);
            if (!updated) { fail('Record not found.'); continue; }
            rowResults.push({ index, status: 'success', id: updated.id, action: 'UPDATE' });
          } catch (error) {
            console.error('Custom record import update failed:', error);
            fail(error instanceof Error ? error.message : 'This row could not be updated.', false);
          }
        }
        const updated = rowResults.filter((row) => row.status === 'success').length;
        const errors = rowResults.filter((row) => row.status === 'failed').map(({ index, error }) => ({ index, error }));
        return res.status(updated ? 200 : 400).json({
          success: updated > 0,
          ...(updated ? {} : { error: errors[0]?.error || 'No records were updated.' }),
          data: { count: updated, updated, errors, rowResults },
        });
      }
      return res.status(501).json({
        success: false,
        error: 'Bulk updates are not yet supported for this standard object.',
        data: { objectName, fieldCount: fields.length },
      });
    }
    return await updateLeadImportRows(req, res, objectName.trim(), fields, csv);
  } catch (error: any) {
    console.error('Lead data update error:', error);
    return res.status(400).json({ success: false, error: error.message || 'Update failed' });
  }
});

router.get('/export/:objectName', requirePermission('DATA_EXPORT'), (req: AuthRequest, res: Response, next) => {
  if (req.params.objectName.toLowerCase() === 'task') {
    return authorize('Task', 'read')(req, res, () => authorize('Activity', 'read')(req, res, next));
  }
  return next();
}, async (req: AuthRequest, res: Response) => {
  try {
    const { page = '1', limit = '1000', search, sortBy, sortOrder, fields: fieldsQuery, ...filters } = req.query;
    const fields = typeof fieldsQuery === 'string' ? fieldsQuery.split(',').map((field) => field.trim()).filter(Boolean) : [];
    const pageNumber = Math.max(Number(page) || 1, 1);
    const pageLimit = Math.min(Math.max(Number(limit) || 1000, 1), 10000);
    let exportRows: any[];

    const standardModel = STANDARD_EXPORT_MODELS[req.params.objectName.toLowerCase()];
    if (standardModel === 'task') {
      const object = await getObjectDefinition(req.tenantId!, req.params.objectName);
      if (!object) return res.status(404).json({ success: false, error: 'Object not found' });
      const definitions = await getAllFieldDefinitions(req.tenantId!, object.id, object.name);
      const fieldPermissions = await getUserFieldPermissions(req.tenantId!, req.user!.id, object.id);
      const allowed = new Set([
        'id',
        ...definitions.filter((field: { name: string; isActive?: boolean; visible?: boolean; isSystemField?: boolean }) =>
          TASK_IMPORT_FIELDS.includes(field.name) && field.isActive !== false && field.visible !== false && !field.isSystemField
          && !fieldPermissions.some((permission) => permission.fieldName === field.name && !permission.canRead),
        ).map((field: { name: string }) => field.name),
      ]);
      const requestedFields = fields.length ? fields : [...allowed];
      const denied = requestedFields.filter((field) => !allowed.has(field));
      if (denied.length) {
        return res.status(400).json({ success: false, error: `Fields unavailable for Task export: ${denied.join(', ')}` });
      }

      const taskScope = await getRecordScope(req.user!, 'Task', 'TASK');
      const ownerIds = taskScope.type === 'ALL' ? null : taskScope.type === 'OWNER' ? [taskScope.userId] : taskScope.userIds;
      const where = applyScope(
        { tenantId: req.tenantId!, type: 'TASK', ...(ownerIds ? { assignedToId: { in: ownerIds } } : {}) },
        await getScopeClause(req.user!, 'activity'),
      );
      const records = await prisma.activity.findMany({
        where,
        skip: (pageNumber - 1) * pageLimit,
        take: pageLimit,
        orderBy: { createdAt: 'desc' },
      });
      const links = new Map<string, { projectId: string | null; unitId: string | null }>();
      if (requestedFields.includes('sf_WhatId') && records.length) {
        if (await activityTaskLinkTableAvailable()) {
          const storedLinks = await prisma.activityTaskLink.findMany({
            where: { tenantId: req.tenantId!, activityId: { in: records.map((record) => record.id) } },
            select: { activityId: true, projectId: true, unitId: true },
          });
          for (const link of storedLinks) links.set(link.activityId, link);
        }
      }
      const validateReferences = customImportReferenceValidator(req);
      const statusLabels: Record<string, string> = { PLANNED: 'Not Started', IN_PROGRESS: 'In Progress', COMPLETED: 'Completed', CANCELLED: 'Cancelled' };
      const priorityLabels: Record<string, string> = { LOW: 'Low', MEDIUM: 'Normal', HIGH: 'High' };
      exportRows = [];
      for (const record of records) {
        const link = links.get(record.id);
        const related = [
          record.siteVisitId ? { name: 'SiteVisit', id: record.siteVisitId } : null,
          link?.projectId ? { name: 'Project', id: link.projectId } : null,
          link?.unitId ? { name: 'Unit', id: link.unitId } : null,
        ].filter((value): value is { name: string; id: string } => value !== null);
        if (requestedFields.includes('sf_WhatId') && related.length > 1) {
          return res.status(409).json({ success: false, error: 'A Task has multiple Related To records and cannot be exported safely.' });
        }
        if (requestedFields.includes('sf_WhatId') && related[0]) {
          const reference = { name: 'relatedTo', label: 'Related To', required: false, fieldType: 'lookup', lookupObject: related[0].name };
          if (await validateReferences([reference], { relatedTo: related[0].id })) {
            return res.status(403).json({ success: false, error: 'You do not have access to a Task Related To record.' });
          }
        }
        exportRows.push({
          id: record.id,
          sf_Subject: record.subject,
          sf_Description: record.description,
          sf_ActivityDate: record.dueDate?.toISOString(),
          sf_Status: statusLabels[record.status],
          sf_Priority: priorityLabels[record.priority],
          sf_OwnerId: record.assignedToId,
          sf_WhoId: record.leadId,
          sf_WhatId: related[0]?.id,
        });
      }
      if (!fields.length) fields.push(...requestedFields);
    } else if (standardModel) {
      const delegate = (prisma as any)[standardModel];
      let where: any = { tenantId: req.tenantId! };
      if (standardModel === 'lead') {
        where = applyScope(where, leadScopeClause(await getLeadRecordScope(req.user!)));
      } else if (standardModel === 'siteVisit') {
        where = applyScope(where, await getScopeClause(req.user!, 'siteVisit'));
      } else if (standardModel === 'followUp') {
        where = applyScope(where, await getScopeClause(req.user!, 'followUp'));
      } else if (standardModel === 'activity') {
        where = applyScope(where, await getScopeClause(req.user!, 'activity'));
      }
      const records = await delegate.findMany({
        where,
        skip: (pageNumber - 1) * pageLimit,
        take: pageLimit,
        orderBy: { createdAt: 'desc' },
      });
      exportRows = records.map((record: Record<string, unknown>) =>
        Object.fromEntries(Object.entries(record).map(([key, value]) => [
          key,
          value instanceof Date ? value.toISOString() : value,
        ]))
      );
    } else {
      const recordFilters = Object.fromEntries(
        Object.entries(filters).filter(([key]) => key !== 'tenantId'),
      );
      const result = await listRecords(req.tenantId!, req.params.objectName, {
        page: pageNumber,
        limit: pageLimit,
        search: search as string,
        filters: Object.keys(recordFilters).length > 0 ? recordFilters : undefined,
        sortBy: sortBy as string,
        sortOrder: (sortOrder as 'asc' | 'desc') || 'desc',
      });
      exportRows = result.data;
    }

    const selectedFields = fields.length > 0 ? fields : Object.keys(exportRows[0]?.data || exportRows[0] || {});
    const escapeCsv = (value: unknown) => {
      const text = value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
      return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const csv = [
      selectedFields.map(escapeCsv).join(','),
      ...exportRows.map((record: any) => {
        const source = record.data || record;
        return selectedFields.map((field) => escapeCsv(source[field])).join(',');
      }),
    ].join('\r\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${req.params.objectName}.csv"`);
    res.send(csv);
  } catch (error: any) {
    console.error('Data export error:', error);
    res.status(400).json({ success: false, error: error.message || 'Export failed' });
  }
});

export { router as dataAdministrationRoutes };