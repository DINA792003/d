import express from 'express';
import type { Server } from 'http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { bulkImportRecords, listRecords } from '../services/dynamicCrud';
import { EffectivePermissionService } from '../services/effectivePermissions';
import * as projectLocation from '../services/projectLocation';
import { dataAdministrationRoutes } from './dataAdministration';
import { activityRoutes } from './activities';
import { followUpRoutes } from './followUps';
import siteVisitRoutes from './siteVisits';
import callDetailRoutes from './callDetails';

const mocks = vi.hoisted(() => ({
  processLeadEnquiryBatch: vi.fn(),
  bulkImportRecords: vi.fn(),
  getRecord: vi.fn(),
  updateRecord: vi.fn(),
  updateLeadRecord: vi.fn(),
  getObjectDefinition: vi.fn(),
  getFieldDefinitions: vi.fn(),
  getAllFieldDefinitions: vi.fn(),
  getUserObjectPermissions: vi.fn(),
  getUserFieldPermissions: vi.fn(),
  findProject: vi.fn(),
  findObjectDefinition: vi.fn(),
  findPicklistField: vi.fn(),
  getPicklistFieldConfiguration: vi.fn(),
  updateProject: vi.fn(),
  createProject: vi.fn(),
  createProjects: vi.fn(),
  createUnit: vi.fn(),
  findUnit: vi.fn(),
  updateUnit: vi.fn(),
  findBooking: vi.fn(),
  findReceipt: vi.fn(),
  findQuotation: vi.fn(),
  findFollowUp: vi.fn(),
  createFollowUp: vi.fn(),
  nextFollowUpNumber: vi.fn(),
  lockFollowUp: vi.fn(),
  tagFollowUp: vi.fn(),
  updateFollowUp: vi.fn(),
  findSiteVisit: vi.fn(),
  createSiteVisit: vi.fn(),
  nextSiteVisitNumber: vi.fn(),
  assignSiteVisit: vi.fn(),
  tagSiteVisit: vi.fn(),
  validateSiteVisitCustomFields: vi.fn(),
  updateSiteVisit: vi.fn(),
  getSiteVisit: vi.fn(),
  canAccessSiteVisit: vi.fn(),
  findActivity: vi.fn(),
  findActivities: vi.fn(),
  findCallDetails: vi.fn(),
  findTaskLinks: vi.fn(),
  findTaskLink: vi.fn(),
  deleteTaskLinks: vi.fn(),
  createTaskLink: vi.fn(),
  createActivity: vi.fn(),
  txAudit: vi.fn(),
  promoteLead: vi.fn(),
  hierarchyScope: vi.fn(),
  updateActivity: vi.fn(),
  findCallDetail: vi.fn(),
  createCallDetail: vi.fn(),
  countCallDetails: vi.fn(),
  updateCallDetail: vi.fn(),
  canAccessActivity: vi.fn(),
  canAccessLeadId: vi.fn(),
  getReportRecordAccessClause: vi.fn(),
  appendLeadProcessNote: vi.fn(),
  queryRaw: vi.fn(),
  findUser: vi.fn(),
  createUser: vi.fn(),
  countUser: vi.fn(),
  findProfile: vi.fn(),
  findUniqueProfile: vi.fn(),
  countRole: vi.fn(),
  lockTenant: vi.fn(),
  updateUser: vi.fn(),
  findTenant: vi.fn(),
  getRecordScope: vi.fn(),
  findLead: vi.fn(),
  findLeadDuplicatesBatch: vi.fn(),
  findEnquiry: vi.fn(),
  updateLead: vi.fn(),
  updateEnquiry: vi.fn(),
  canAccessLead: vi.fn(),
  createLeadImportJob: vi.fn(),
  updateLeadImportJob: vi.fn(),
  findLeadImportJob: vi.fn(),
  createLeadImportBatches: vi.fn(),
  findLeadImportBatches: vi.fn(),
  countLeadImportBatches: vi.fn(),
  findLeadImportProfiles: vi.fn(),
  findBookedBucketSetting: vi.fn(),
  createAuditLog: vi.fn(),
  upsertLeadImportProfile: vi.fn(),
  isAdmin: true,
}));

vi.mock('@dct-crm/db', () => ({
  prisma: {
    objectDefinition: { findFirst: mocks.findObjectDefinition },
    fieldDefinition: { findFirst: mocks.findPicklistField },
    project: { findFirst: mocks.findProject, update: mocks.updateProject, create: mocks.createProject, createMany: mocks.createProjects },
    unit: { create: mocks.createUnit, findFirst: mocks.findUnit, update: mocks.updateUnit },
    booking: { findFirst: mocks.findBooking },
    receipt: { findFirst: mocks.findReceipt },
    quotation: { findFirst: mocks.findQuotation },
    followUp: { findFirst: mocks.findFollowUp },
    siteVisit: { findFirst: mocks.findSiteVisit },
    activity: { findFirst: mocks.findActivity, findMany: mocks.findActivities, update: mocks.updateActivity },
    activityTaskLink: { findMany: mocks.findTaskLinks, findFirst: mocks.findTaskLink },
    callDetail: { findFirst: mocks.findCallDetail, findMany: mocks.findCallDetails, count: mocks.countCallDetails },
    user: { findFirst: mocks.findUser, update: mocks.updateUser, create: mocks.createUser, count: mocks.countUser },
    profile: { findFirst: mocks.findProfile, findUnique: mocks.findUniqueProfile },
    role: { count: mocks.countRole },
    tenant: { findUnique: mocks.findTenant },
    lead: { findFirst: mocks.findLead, update: mocks.updateLead },
    enquiry: { findFirst: mocks.findEnquiry, update: mocks.updateEnquiry },
    leadImportJob: { create: mocks.createLeadImportJob, update: mocks.updateLeadImportJob, findFirst: mocks.findLeadImportJob },
    leadImportBatch: { createMany: mocks.createLeadImportBatches, findMany: mocks.findLeadImportBatches, count: mocks.countLeadImportBatches },
    leadImportStatusProfile: { findMany: mocks.findLeadImportProfiles, upsert: mocks.upsertLeadImportProfile },
    bookedBucketSetting: { findUnique: mocks.findBookedBucketSetting },
    auditLog: { create: mocks.createAuditLog },
    $queryRaw: mocks.queryRaw,
    $transaction: (operations: any) => typeof operations === 'function'
      ? operations({
          lead: { findFirst: mocks.findLead, update: mocks.updateLead },
          enquiry: { update: mocks.updateEnquiry },
          auditLog: { create: mocks.txAudit },
          activity: { update: mocks.updateActivity, create: mocks.createActivity },
          activityTaskLink: { findFirst: mocks.findTaskLink, deleteMany: mocks.deleteTaskLinks, create: mocks.createTaskLink },
          unit: { update: mocks.updateUnit },
          project: { update: mocks.updateProject, findFirst: mocks.findProject },
          $queryRaw: mocks.lockTenant,
          tenant: { findUnique: mocks.findTenant },
          user: { create: mocks.createUser, count: mocks.countUser, findFirst: mocks.findUser },
          profile: { findUnique: mocks.findUniqueProfile },
          booking: { findFirst: mocks.findBooking },
          followUp: { update: mocks.updateFollowUp, create: mocks.createFollowUp, findFirst: mocks.findFollowUp },
          sequence: { upsert: mocks.nextFollowUpNumber },
          $executeRaw: mocks.lockFollowUp,
          siteVisit: { update: mocks.updateSiteVisit, create: mocks.createSiteVisit, findUniqueOrThrow: mocks.getSiteVisit },
          callDetail: { create: mocks.createCallDetail, update: mocks.updateCallDetail, count: mocks.countCallDetails, findMany: mocks.findCallDetails },
          leadImportJob: { update: mocks.updateLeadImportJob },
          leadImportBatch: { count: mocks.countLeadImportBatches },
        })
      : Promise.all(operations),
  },
  unitFieldTags: (unit: Record<string, unknown>) => ({
    Unit_Number__c: unit.number ?? null,
    Area__c: unit.areaField ?? null,
    Project__c: unit.projectId ?? null,
  }),
  readTaggedArea: () => null,
}));
vi.mock('../middleware/auth', () => ({
  authenticate: (req: any, _res: any, next: any) => {
    req.user = { id: 'import-user', tenantId: 'tenant-a', profileName: 'Admin', isAdmin: mocks.isAdmin, isSuperAdmin: false };
    req.tenantId = 'tenant-a';
    next();
  },
}));
vi.mock('../middleware/permissions', () => ({
  requirePermission: () => (_req: any, _res: any, next: any) => next(),
}));
vi.mock('../services/dynamicCrud', () => ({
  bulkImportRecords: mocks.bulkImportRecords,
  getRecord: mocks.getRecord,
  updateRecord: mocks.updateRecord,
  listRecords: vi.fn(),
}));
vi.mock('./leads', () => ({
  updateLeadRecord: mocks.updateLeadRecord,
  LEAD_DIFFABLE_FIELDS: ['firstName', 'lastName', 'phone', 'source', 'totalLandAmount', 'ownerId', 'customFields'],
}));
vi.mock('../services/metadata', async (importOriginal) => ({
  validateFieldValue: (await importOriginal<typeof import('../services/metadata')>()).validateFieldValue,
  getPicklistFieldConfiguration: mocks.getPicklistFieldConfiguration,
  getObjectDefinition: mocks.getObjectDefinition,
  getFieldDefinitions: mocks.getFieldDefinitions,
  getAllFieldDefinitions: mocks.getAllFieldDefinitions,
  getUserObjectPermissions: mocks.getUserObjectPermissions,
  getUserFieldPermissions: mocks.getUserFieldPermissions,
}));
vi.mock('../services/recordAccess', () => ({
  applyScope: (where: any, scope: any) => scope ? { ...where, AND: [scope] } : where,
  canAccessLead: mocks.canAccessLead,
  canAccessSiteVisit: mocks.canAccessSiteVisit,
  canAccessActivity: mocks.canAccessActivity,
  canAccessLeadId: mocks.canAccessLeadId,
  getReportRecordAccessClause: mocks.getReportRecordAccessClause,
  getLeadRecordScope: vi.fn().mockResolvedValue(null),
  getRecordScope: mocks.getRecordScope,
  getHierarchyRecordScope: mocks.hierarchyScope,
  getScopeClause: vi.fn().mockResolvedValue(null),
  leadScopeClause: vi.fn().mockReturnValue(null),
}));
vi.mock('../services/leadNotes', () => ({ appendLeadProcessNote: mocks.appendLeadProcessNote }));
vi.mock('../services/leadWorkflowExtras', () => ({
  promoteNewLeadOnFirstActivity: mocks.promoteLead,
  getNextSiteVisitNumber: mocks.nextSiteVisitNumber,
}));
vi.mock('../services/leadEventTagging', async (importOriginal) => ({
  ...await importOriginal<typeof import('../services/leadEventTagging')>(),
  tagLeadFollowUpEvents: mocks.tagFollowUp,
  tagLeadSiteVisitEvents: mocks.tagSiteVisit,
}));
vi.mock('../services/rrQueue', async (importOriginal) => ({
  ...await importOriginal<typeof import('../services/rrQueue')>(),
  assignSiteVisitToSVCInTransaction: mocks.assignSiteVisit,
}));
vi.mock('../services/customFieldValidation', () => ({ validateObjectCustomFields: mocks.validateSiteVisitCustomFields }));
vi.mock('../services/tenantTimezone', async (importOriginal) => ({
  ...await importOriginal<typeof import('../services/tenantTimezone')>(),
  getTenantTimezone: vi.fn().mockResolvedValue('UTC'),
}));
vi.mock('../services/enquiryProcessing', () => ({
  processLeadEnquiry: vi.fn(),
  processLeadEnquiryBatch: mocks.processLeadEnquiryBatch,
  leadDuplicateInputForEnquiry: (input: any) => ({
    phones: [
      { field: 'phone', value: input.lead.phone, countryCode: input.enquiry.countryCode },
      { field: 'mobile', value: input.lead.mobile, countryCode: input.enquiry.countryCode },
      { field: 'secondaryPhone', value: input.enquiry.secondaryPhone, countryCode: input.enquiry.secondaryCountryCode },
      { field: 'tertiaryPhone', value: input.enquiry.tertiaryPhone, countryCode: input.enquiry.tertiaryCountryCode },
    ],
    emails: [
      { field: 'email', value: input.lead.email },
      { field: 'secondaryEmail', value: input.enquiry.secondaryEmail },
      { field: 'tertiaryEmail', value: input.enquiry.tertiaryEmail },
    ],
  }),
  sourceEnumValue: (source: string) => source,
}));
vi.mock('../services/leadDuplicateDetection', () => ({
  duplicateLeadFields: (matches: Array<{ evidence?: Array<{ contactKey: string }> }>) => {
    const fields = new Set(matches.flatMap((match) => (match.evidence || []).map(({ contactKey }) =>
      contactKey.startsWith('PHONE:') ? 'phone' : 'email',
    )));
    const orderedFields: Array<'phone' | 'email'> = ['phone', 'email'];
    return orderedFields.filter((field) => fields.has(field));
  },
  duplicateLeadMessage: (fields: string[]) => fields.includes('phone') && fields.includes('email')
    ? 'This phone number and email already exist in your tenant.'
    : fields.includes('phone')
      ? 'This phone number already exists in your tenant.'
      : 'This email already exists in your tenant.',
  findLeadDuplicatesBatch: mocks.findLeadDuplicatesBatch,
  leadDuplicateContactKeys: (input: any) => [
    ...input.phones.flatMap((phone: any) => {
      const digits = String(phone.value || '').replace(/\D/g, '');
      return digits ? [`PHONE:+${phone.countryCode || '91'}${digits.replace(/^0+/, '')}`] : [];
    }),
    ...input.emails.flatMap((email: any) => {
      const value = String(email.value || '').trim().toLowerCase();
      return value ? [`EMAIL:${value}`] : [];
    }),
  ],
}));
vi.mock('../services/leadPicklists', () => ({
  getLeadPicklistOptions: vi.fn().mockResolvedValue(new Map([
    ['source', new Set(['WEBSITE', 'REFERRAL'])],
    ['firstCampaign', new Set(['SUMMER'])],
    ['lastCampaign', new Set(['FOLLOW_UP'])],
    ['leadInterest', new Set(['HOT', 'WARM', 'COLD'])],
  ])),
  validateLeadPicklists: (values: Record<string, unknown>, options: Map<string, Set<string>>) => {
    for (const field of ['source', 'firstCampaign', 'lastCampaign', 'leadInterest']) {
      const value = values[field];
      if (value && !options.get(field)?.has(String(value))) return { field, message: 'Invalid configured picklist value' };
    }
    return null;
  },
}));


const servers: Server[] = [];
const persistedCustomRecord = {
  id: 'custom-record',
  recordNumber: 'CU-00001',
  ownerId: 'import-user',
  data: { name: 'Persisted row' },
  isActive: true,
  createdBy: 'import-user',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedBy: 'import-user',
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

async function importLeads(
  csv: string,
  fields = ['firstName', 'lastName', 'phone', 'source'],
  asyncMode = false,
  fileName?: string,
  rowKeys?: string[],
  jobOptions?: { batchSize?: number; threads?: number },
) {
  const app = express();
  app.use(express.json({ limit: '100mb' }));
  app.use('/api/data', dataAdministrationRoutes);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
  return fetch(`http://127.0.0.1:${address.port}/api/data/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      objectName: 'Lead',
      fields,
      csv,
      ...(asyncMode ? { async: true } : {}),
      ...(fileName ? { fileName } : {}),
      ...(rowKeys ? { rowKeys } : {}),
      ...(asyncMode && jobOptions ? jobOptions : {}),
    }),
  });
}

async function getLeadImportJob(jobId: string, since?: string) {
  const app = express();
  app.use('/api/data', dataAdministrationRoutes);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
  return fetch(`http://127.0.0.1:${address.port}/api/data/import/lead-jobs/${jobId}${since ? `?since=${encodeURIComponent(since)}` : ''}`);
}

async function cancelLeadImportJob(jobId: string) {
  const app = express();
  app.use('/api/data', dataAdministrationRoutes);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
  return fetch(`http://127.0.0.1:${address.port}/api/data/import/lead-jobs/${jobId}/cancel`, { method: 'POST' });
}

async function requestLeadImportProfiles(method: 'GET' | 'PUT', body?: unknown) {
  const app = express();
  app.use(express.json());
  app.use('/api/data', dataAdministrationRoutes);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
  return fetch(`http://127.0.0.1:${address.port}/api/data/import/lead-status-profiles`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function importUnits(csv: string, fields: string[]) {
  const app = express();
  app.use(express.json({ limit: '100mb' }));
  app.use('/api/data', dataAdministrationRoutes);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
  return fetch(`http://127.0.0.1:${address.port}/api/data/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ objectName: 'Unit', fields, csv }),
  });
}

async function importCustomObject(csv: string, objectName = 'CustomObject', fields = ['name']) {
  const app = express();
  app.use(express.json({ limit: '100mb' }));
  app.use('/api/data', dataAdministrationRoutes);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
  return fetch(`http://127.0.0.1:${address.port}/api/data/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      objectName,
      fields,
      csv,
    }),
  });
}

async function updateLeads(csv: string, fields = ['id', 'firstName'], objectName = 'Lead') {
  const app = express();
  app.use(express.json({ limit: '100mb' }));
  app.use('/api/data', dataAdministrationRoutes);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
  return fetch(`http://127.0.0.1:${address.port}/api/data/update`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ objectName, fields, csv }),
  });
}

async function exportCustomObject(path = 'CustomObject?tenantId=tenant-a&fields=name') {
  const app = express();
  app.use(express.json());
  app.use('/api/data', dataAdministrationRoutes);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
  return fetch(`http://127.0.0.1:${address.port}/api/data/export/${path}`);
}

async function getActivityDetail(id: string) {
  const app = express();
  app.use('/api/activities', activityRoutes);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
  return fetch(`http://127.0.0.1:${address.port}/api/activities/${id}`);
}

async function getCalendar(query: string) {
  const app = express();
  app.use('/api/activities', activityRoutes);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
  return fetch(`http://127.0.0.1:${address.port}/api/activities?${query}`);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isAdmin = true;
  mocks.getObjectDefinition.mockResolvedValue({ id: 'lead-object' });
  mocks.findProject.mockResolvedValue({ id: 'project-a' });
  mocks.findObjectDefinition.mockResolvedValue({ id: 'unit-object' });
  mocks.findPicklistField.mockImplementation(async ({ where }: { where: { name: string } }) =>
    where.name === 'Unit_Type__c'
      ? { label: 'Unit Type', defaultValue: null, picklistValues: [{ value: 'Plot', isDefault: true }] }
      : { label: 'Status', defaultValue: 'AVAILABLE', picklistValues: [{ value: 'AVAILABLE', isDefault: true }, { value: 'BOOKED' }] },
  );
  mocks.countCallDetails.mockResolvedValue(0);
  mocks.findCallDetails.mockResolvedValue([]);
  mocks.getPicklistFieldConfiguration.mockImplementation(async (_tenantId: string, objectName: string, fieldName: string) => ({
    defaultValue: objectName === 'Unit' ? 'AVAILABLE' : fieldName === 'status' ? 'COMPLETED' : null,
    values: objectName === 'Unit'
      ? [{ value: 'AVAILABLE' }, { value: 'BOOKED' }]
      : [{ value: fieldName === 'status' ? 'COMPLETED' : 'OUTBOUND' }],
  }));
  mocks.findUser.mockResolvedValue({ id: 'admin-a' });
  mocks.createUser.mockResolvedValue({ id: 'user-created' });
  mocks.countUser.mockResolvedValue(0);
  mocks.findTenant.mockResolvedValue({ country: 'IN', maxTotalUsers: 10, maxAdminUsers: 2 });
  mocks.findProfile.mockResolvedValue({ id: 'profile-a' });
  mocks.findUniqueProfile.mockResolvedValue({ id: 'profile-a', isAdmin: false });
  mocks.countRole.mockResolvedValue(1);
  mocks.lockTenant.mockResolvedValue([{ id: 'tenant-a' }]);
  mocks.getRecordScope.mockResolvedValue({ type: 'ALL' });
  mocks.findLeadImportProfiles.mockResolvedValue([]);
  mocks.findBookedBucketSetting.mockResolvedValue(null);
  mocks.createLeadImportJob.mockResolvedValue({ id: 'import-job-a' });
  mocks.updateLeadImportJob.mockResolvedValue({ id: 'import-job-a' });
  mocks.createLeadImportBatches.mockResolvedValue({ count: 1 });
  mocks.findLeadImportJob.mockResolvedValue(null);
  mocks.findLeadImportBatches.mockResolvedValue([]);
  mocks.countLeadImportBatches.mockResolvedValue(0);
  mocks.createAuditLog.mockResolvedValue({ id: 'audit-a' });
  mocks.upsertLeadImportProfile.mockResolvedValue({ id: 'profile-a' });
  mocks.getFieldDefinitions.mockResolvedValue(
    ['firstName', 'lastName', 'phone', 'email', 'source'].map((name) => ({
      name,
      required: false,
      isActive: true,
      isSystemField: false,
      fieldType: 'text',
    })),
  );
  mocks.processLeadEnquiryBatch.mockImplementation(async (inputs: unknown[]) =>
    inputs.map((_, index) => index === 0
      ? { action: 'NEW_LEAD', leadId: 'lead-a', lead: { id: 'lead-a' }, enquiry: { id: 'enquiry-a' } }
      : { action: 'EXISTING_ACTIVE', leadId: 'lead-b', lead: { id: 'lead-b' }, enquiry: { id: 'enquiry-b' } }),
  );
  mocks.bulkImportRecords.mockResolvedValue({ created: 1, errors: [], rowResults: [{ index: 0, status: 'success', id: 'custom-record', action: 'CREATE' }] });
  mocks.getUserObjectPermissions.mockResolvedValue({ canCreate: true, canUpdate: true, modifyAll: false });
  mocks.getUserFieldPermissions.mockResolvedValue([]);
  mocks.getAllFieldDefinitions.mockResolvedValue([]);
  mocks.hierarchyScope.mockResolvedValue({ type: 'ALL' });
  mocks.createActivity.mockResolvedValue({ id: 'activity-new', type: 'TASK', subject: 'Call', user: null, assignedTo: null, lead: null });
  mocks.createFollowUp.mockResolvedValue({ id: 'follow-up-new', followUpNumber: 'FU-000001', title: 'Call', description: 'Call client' });
  mocks.nextFollowUpNumber.mockResolvedValue({ nextValue: 1 });
  mocks.lockFollowUp.mockResolvedValue(1);
  mocks.tagFollowUp.mockResolvedValue(undefined);
  mocks.createSiteVisit.mockResolvedValue({ id: 'visit-new' });
  mocks.getSiteVisit.mockResolvedValue({ id: 'visit-new', status: 'SCHEDULED' });
  mocks.nextSiteVisitNumber.mockResolvedValue('SV000001');
  mocks.assignSiteVisit.mockResolvedValue(undefined);
  mocks.tagSiteVisit.mockResolvedValue(undefined);
  mocks.validateSiteVisitCustomFields.mockResolvedValue(null);
  mocks.findFollowUp.mockResolvedValue(null);
  mocks.txAudit.mockResolvedValue({});
  mocks.promoteLead.mockResolvedValue(undefined);
  mocks.getRecord.mockResolvedValue({ id: 'custom-record', ownerId: 'import-user', isActive: true });
  mocks.updateRecord.mockResolvedValue({ id: 'custom-record' });
  mocks.updateLeadRecord.mockResolvedValue({ status: 200, body: { success: true } });
  mocks.createUnit.mockResolvedValue({ id: 'unit-1' });
  mocks.updateProject.mockResolvedValue({ id: 'project-a' });
  mocks.createProjects.mockResolvedValue({ count: 2 });
  mocks.findUnit.mockResolvedValue(null);
  mocks.findBooking.mockResolvedValue(null);
  mocks.canAccessSiteVisit.mockResolvedValue(true);
  mocks.canAccessActivity.mockResolvedValue(true);
  mocks.canAccessLeadId.mockResolvedValue(true);
  mocks.getReportRecordAccessClause.mockResolvedValue(null);
  mocks.appendLeadProcessNote.mockResolvedValue(undefined);
  mocks.queryRaw.mockResolvedValue([]);
  mocks.findTaskLink.mockResolvedValue(null);
  mocks.deleteTaskLinks.mockResolvedValue({ count: 0 });
  mocks.createTaskLink.mockResolvedValue({});
  mocks.findLeadDuplicatesBatch.mockImplementation(async (_db: unknown, _tenantId: string, inputs: unknown[]) =>
    inputs.map(() => []),
  );
  mocks.canAccessLead.mockResolvedValue(true);
  mocks.findEnquiry.mockResolvedValue({
    id: 'enquiry-a',
    tenantId: 'tenant-a',
    originalSubmissionId: 'WEBSITE:external-1',
    source: 'WEBSITE',
    leadId: 'lead-a',
    phone: '9876543210',
    countryCode: '91',
    lead: {
      id: 'lead-a',
      tenantId: 'tenant-a',
      firstName: 'Old',
      lastName: 'Lead',
      phone: '9876543210',
      email: null,
      source: 'WEBSITE',
      customFields: { existing: 'kept' },
      ownerId: 'import-user',
      creatorId: 'import-user',
    },
  });
});

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  })));
});

describe('POST /api/data/import Lead batching', () => {
  it('returns structured 400 errors for missing files, unsupported file types, and unmapped fields', async () => {
    const missingFile = await importLeads('');
    expect(missingFile.status).toBe(400);
    await expect(missingFile.json()).resolves.toMatchObject({
      error: 'Select a CSV or TSV file, or paste CSV data.',
      details: { field: 'csv' },
    });

    const unsupportedFile = await importLeads(
      'firstName,lastName,phone,source\nValid,Lead,9876543210,WEBSITE',
      undefined,
      false,
      'leads.xlsx',
    );
    expect(unsupportedFile.status).toBe(400);
    await expect(unsupportedFile.json()).resolves.toMatchObject({
      error: 'Unsupported file type. Choose a .csv or .tsv file.',
      details: { field: 'fileName', acceptedTypes: ['.csv', '.tsv'] },
    });

    const missingMapping = await importLeads(
      'firstName,lastName,phone,source\nValid,Lead,9876543210,WEBSITE',
      [],
    );
    expect(missingMapping.status).toBe(400);
    await expect(missingMapping.json()).resolves.toMatchObject({
      error: 'Map at least one CSV column to a CRM field.',
      details: { field: 'fields' },
    });
  });

  it('restricts Lead imports to tenant administrators', async () => {
    mocks.isAdmin = false;
    const response = await importLeads('firstName,lastName,phone,source\nNew,Lead,9876543210,WEBSITE');

    expect(response.status).toBe(403);
    expect(mocks.processLeadEnquiryBatch).not.toHaveBeenCalled();
    expect(mocks.createLeadImportJob).not.toHaveBeenCalled();
  });

  it('loads and saves tenant-scoped status profile settings', async () => {
    mocks.findLeadImportProfiles.mockResolvedValue([{ status: 'NEW', profileNames: ['New Intake'] }]);
    const loaded = await requestLeadImportProfiles('GET');
    expect(loaded.status).toBe(200);
    const loadedPayload = await loaded.json() as {
      data: { profiles: Array<{ status: string; profileNames: string[]; userType: string }> };
    };
    expect(loadedPayload.data.profiles).toEqual(expect.arrayContaining([{ status: 'NEW', profileNames: ['New Intake'], userType: 'Pre Sales' }]));
    expect(mocks.findLeadImportProfiles).toHaveBeenCalledWith({ where: { tenantId: 'tenant-a' } });

    const saved = await requestLeadImportProfiles('PUT', {
      profiles: [{ status: 'NEW', profileNames: ['New Intake'] }],
    });
    expect(saved.status).toBe(200);
    expect(mocks.upsertLeadImportProfile).toHaveBeenCalledWith(expect.objectContaining({
      where: { tenantId_status: { tenantId: 'tenant-a', status: 'NEW' } },
      create: expect.objectContaining({ tenantId: 'tenant-a', updatedById: 'import-user' }),
    }));
  });

  it('cancels unstarted job batches and leaves in-progress batches to finish', async () => {
    mocks.lockTenant
      .mockResolvedValueOnce([{ id: 'import-job-a', status: 'RUNNING' }])
      .mockResolvedValueOnce([{ count: 2 }]);
    mocks.countLeadImportBatches.mockResolvedValueOnce(1);
    const response = await cancelLeadImportJob('import-job-a');
    expect(await response.json()).toMatchObject({ success: true, data: { status: 'CANCELLING', cancelled: 2 } });
    expect(mocks.updateLeadImportJob).toHaveBeenCalledWith({
      where: { id: 'import-job-a' }, data: { status: 'CANCELLING' },
    });
    const [lockQuery, ...lockValues] = mocks.lockTenant.mock.calls[0];
    expect(lockQuery.join('')).toContain('"tenantId"');
    expect(lockValues).toContain('tenant-a');
    const [cancelQuery] = mocks.lockTenant.mock.calls[1];
    expect(cancelQuery.join('')).toContain('batch."attempts" = 0');
  });

  it('finishes cancellation immediately when no batches remain', async () => {
    mocks.lockTenant
      .mockResolvedValueOnce([{ id: 'import-job-a', status: 'QUEUED' }])
      .mockResolvedValueOnce([{ count: 3 }]);
    const response = await cancelLeadImportJob('import-job-a');
    expect(await response.json()).toMatchObject({ data: { status: 'CANCELLED', cancelled: 3 } });
    expect(mocks.updateLeadImportJob).toHaveBeenCalledWith(expect.objectContaining({
      data: { status: 'CANCELLED', completedAt: expect.any(Date) },
    }));
  });

  it('counts cancelled rows across the whole job while reporting incremental progress', async () => {
    mocks.findLeadImportJob.mockResolvedValue({
      id: 'import-job-a', status: 'CANCELLING', totalRows: 10, processedCount: 3,
      createdCount: 3, linkedCount: 0, failedCount: 0, skippedCount: 0, rowResults: [],
    });
    mocks.findLeadImportBatches
      .mockResolvedValueOnce([{ result: [{ index: 8, status: 'cancelled' }], updatedAt: new Date() }])
      .mockResolvedValueOnce([{ payload: [{ index: 3 }, { index: 4 }] }]);
    mocks.queryRaw.mockResolvedValueOnce([{ count: 5n }]);
    const response = await getLeadImportJob('import-job-a', '2026-12-03T09:59:00.000Z');
    expect(await response.json()).toMatchObject({
      data: { progress: { cancelled: 5, processing: 2, queued: 0 }, rowResults: [{ index: 8, status: 'cancelled' }] },
    });
  });

  it('refuses cancellation without administrator access or for a missing tenant job', async () => {
    mocks.isAdmin = false;
    expect((await cancelLeadImportJob('import-job-a')).status).toBe(403);
    mocks.isAdmin = true;
    mocks.lockTenant.mockResolvedValueOnce([]);
    expect((await cancelLeadImportJob('other-tenant-job')).status).toBe(404);
    expect(mocks.updateLeadImportJob).not.toHaveBeenCalled();
  });

  it('reports pending round-robin assignments on successfully imported rows', async () => {
    mocks.processLeadEnquiryBatch.mockResolvedValue([{
      action: 'NEW_LEAD',
      leadId: 'lead-a',
      lead: { leadNumber: 'LN000001', status: 'NEW' },
      assignmentWarning: 'No eligible member; assignment is pending.',
    }]);
    const response = await importLeads('firstName,lastName,phone,source\nNew,Unique,9876543210,WEBSITE');
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      data: { rowResults: [{ status: 'success', warning: 'No eligible member; assignment is pending.' }] },
    });
  });

  it('submits all rows to one transactional batch operation and reports linked enquiries', async () => {
    const response = await importLeads(
      'firstName,lastName,phone,source\nNew,Unique,9876543210,WEBSITE\nExisting,Duplicate,9876543211,REFERRAL',
    );

    expect(response.status).toBe(201);
    expect(mocks.processLeadEnquiryBatch).toHaveBeenCalledOnce();
    expect(mocks.processLeadEnquiryBatch.mock.calls[0][0]).toHaveLength(2);
    expect(await response.json()).toMatchObject({
      success: true,
      data: {
        count: 1,
        linkedEnquiries: 1,
        rowResults: [
          { index: 0, status: 'success', id: 'lead-a', action: 'NEW_LEAD' },
          { index: 1, status: 'success', id: 'lead-b', action: 'EXISTING_ACTIVE' },
        ],
      },
    });

    describe('POST /api/data/update Lead', () => {
      beforeEach(() => {
        vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
          { name: 'LEAD_UPDATE', module: 'LEAD', action: 'UPDATE', source: 'PROFILE', sourceName: 'Admin' },
        ]);
      });
      afterEach(() => { vi.restoreAllMocks(); });

      it('updates Leads by record ID through the normal workflow', async () => {
        const response = await updateLeads('id,firstName\nlead-a,New');
        expect(response.status).toBe(200);
        expect(mocks.updateLeadRecord).toHaveBeenCalledWith(
          expect.objectContaining({ tenantId: 'tenant-a' }), 'lead-a', { firstName: 'New' }, 'tenant-a',
        );
        expect(mocks.findEnquiry).not.toHaveBeenCalled();
        await expect(response.json()).resolves.toMatchObject({ data: { created: 0, updated: 1, rowResults: [
          { index: 0, status: 'success', id: 'lead-a', action: 'UPDATE' },
        ] } });
      });

      it('reports missing or inaccessible Leads without creating them', async () => {
        mocks.updateLeadRecord.mockResolvedValueOnce({ status: 404, body: { success: false, error: 'Lead not found' } });
        const response = await updateLeads('id,firstName\nmissing,New');
        expect(response.status).toBe(400);
        expect(mocks.processLeadEnquiryBatch).not.toHaveBeenCalled();
        await expect(response.json()).resolves.toMatchObject({ success: false, data: { created: 0, updated: 0, rowResults: [
          { status: 'failed', error: 'Lead not found', safeToRetry: true },
        ] } });
      });

      it('requires a CRM ID and Lead edit permission', async () => {
        const response = await updateLeads('source,phone\nWEBSITE,9876543210', ['source', 'phone']);
        expect(response.status).toBe(400);
        await expect(response.json()).resolves.toMatchObject({ error: 'Map the Lead record ID to update Leads.', notProcessed: true });
        vi.mocked(EffectivePermissionService.getEffectivePermissionsCached).mockResolvedValueOnce([]);
        expect((await updateLeads('id,firstName\nlead-a,New')).status).toBe(403);
        expect(mocks.updateLeadRecord).not.toHaveBeenCalled();
      });

      it('validates clearing and blocks protected or unauthorized fields', async () => {
        mocks.getFieldDefinitions.mockResolvedValue([
          { name: 'totalLandAmount', label: 'Total Land Amount', fieldType: 'currency', required: false, isActive: true, isSystemField: false },
          { name: 'secondaryPhone', label: 'Secondary Phone', fieldType: 'phone', required: false, isActive: true, isSystemField: false },
          { name: 'firstName', label: 'First Name', fieldType: 'text', required: false, isActive: true, isSystemField: false },
          { name: 'lastName', label: 'Last Name', fieldType: 'text', required: true, isActive: true, isSystemField: false },
          { name: 'ownerId', label: 'Owner', fieldType: 'text', required: false, isActive: true, isSystemField: false },
        ]);
        expect((await updateLeads('id,totalLandAmount\nlead-a,', ['id', 'totalLandAmount'])).status).toBe(200);
        expect(mocks.updateLeadRecord).toHaveBeenCalledWith(expect.anything(), 'lead-a', { totalLandAmount: null }, 'tenant-a');
        expect((await updateLeads('id,firstName\nlead-a,', ['id', 'firstName'])).status).toBe(200);
        expect(mocks.updateLeadRecord).toHaveBeenCalledWith(expect.anything(), 'lead-a', { firstName: '' }, 'tenant-a');
        const invalid = await updateLeads('id,lastName\nlead-a,', ['id', 'lastName']);
        await expect(invalid.json()).resolves.toMatchObject({ error: 'Last Name cannot be cleared through the Lead workflow.' });
        const owner = await updateLeads('id,ownerId\nlead-a,other', ['id', 'ownerId']);
        expect(owner.status).toBe(400);
        const unpersisted = await updateLeads('id,secondaryPhone\nlead-a,123', ['id', 'secondaryPhone']);
        await expect(unpersisted.json()).resolves.toMatchObject({ error: 'Fields not supported for Lead updates: secondaryPhone', notProcessed: true });
        mocks.getUserFieldPermissions.mockResolvedValueOnce([{ fieldName: 'firstName', canEdit: false }]);
        const denied = await updateLeads('id,firstName\nlead-a,New');
        expect(denied.status).toBe(403);
        expect(mocks.updateLeadRecord).toHaveBeenCalledTimes(2);
      });

      it('rejects malformed or duplicate rows before unsafe writes', async () => {
        const malformed = await updateLeads('id,firstName\nlead-a');
        await expect(malformed.json()).resolves.toMatchObject({ notProcessed: true });
        const duplicate = await updateLeads('id,firstName\nlead-a,First\nlead-a,Second');
        await expect(duplicate.json()).resolves.toMatchObject({ data: { rowResults: [
          { status: 'success' }, { status: 'failed', error: 'The Lead record ID appears more than once in this upload.' },
        ] } });
        expect(mocks.updateLeadRecord).toHaveBeenCalledTimes(1);
      });

      it('reports workflow failures and does not retry uncertain outcomes', async () => {
        mocks.updateLeadRecord
          .mockResolvedValueOnce({ status: 409, body: { success: false, error: 'A completed site visit is required.' } })
          .mockResolvedValueOnce({ status: 500, body: { success: false, error: 'Failed to update lead' } });
        const response = await updateLeads('id,firstName\nlead-a,A\nlead-b,B');
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [
          { status: 'failed', error: 'A completed site visit is required.', safeToRetry: true },
          { status: 'failed', error: 'Failed to update lead', safeToRetry: false },
        ] } });
      });

      it('converts and clears custom Lead fields through the normal workflow', async () => {
        mocks.getFieldDefinitions.mockResolvedValue([
          { name: 'custom_flag', label: 'Flag', fieldType: 'boolean', required: false, isActive: true, isSystemField: false, isCustomField: true, isStandardField: false },
          { name: 'custom_note', label: 'Note', fieldType: 'text', required: false, isActive: true, isSystemField: false, isCustomField: true, isStandardField: false },
        ]);
        const response = await updateLeads('id,custom_flag,custom_note\nlead-a,yes,', ['id', 'custom_flag', 'custom_note']);
        expect(response.status).toBe(200);
        expect(mocks.updateLeadRecord).toHaveBeenCalledWith(
          expect.anything(), 'lead-a', { customFields: { custom_flag: true, custom_note: null } }, 'tenant-a',
        );
      });
    });
  });

  it('queues durable Lead batches when asynchronous import is requested', async () => {
    const response = await importLeads(
      'firstName,lastName,phone,source\nNew,Queued,9876543210,WEBSITE',
      ['firstName', 'lastName', 'phone', 'source'],
      true,
    );

    expect(response.status).toBe(202);
    expect(mocks.createLeadImportBatches).toHaveBeenCalledOnce();
    expect(mocks.createLeadImportBatches.mock.calls[0][0].data).toHaveLength(1);
    expect(mocks.createLeadImportBatches.mock.calls[0][0].data[0]).toMatchObject({
      jobId: 'import-job-a',
      batchNumber: 0,
      payload: [{
        index: 0,
        input: {
          tenantId: 'tenant-a',
          userId: 'import-user',
          importAssignment: { importJobId: 'import-job-a' },
          enquiry: { originalSubmissionId: 'IMPORT:import-job-a:0' },
        },
      }],
    });
    expect(mocks.processLeadEnquiryBatch).not.toHaveBeenCalled();
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      data: { job: { id: 'import-job-a', status: 'QUEUED', totalRows: 1 } },
    });
  });

  it('uses stable client row keys as Lead submission IDs', async () => {
    const response = await importLeads(
      'firstName,lastName,phone,source\nRetry,Safe,9876543210,WEBSITE',
      ['firstName', 'lastName', 'phone', 'source'],
      false,
      undefined,
      ['import-run-7:2'],
    );

    expect(response.status).toBe(201);
    expect(mocks.processLeadEnquiryBatch).toHaveBeenCalledWith(
      [expect.objectContaining({
        enquiry: expect.objectContaining({ originalSubmissionId: 'import-run-7:2' }),
      })],
      { rejectDuplicates: true },
    );
  });

  it('rejects malformed Lead row keys before processing rows', async () => {
    const response = await importLeads(
      'firstName,lastName,phone,source\nRetry,Safe,9876543210,WEBSITE',
      ['firstName', 'lastName', 'phone', 'source'],
      false,
      undefined,
      [],
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: 'Lead import row keys must contain one non-empty key per CSV row.',
    });
    expect(mocks.processLeadEnquiryBatch).not.toHaveBeenCalled();
  });

  it('returns job status only within the authenticated tenant', async () => {
    mocks.findLeadImportJob.mockResolvedValue({
      id: 'import-job-a',
      status: 'RUNNING',
      totalRows: 10,
      createdCount: 4,
      linkedCount: 0,
      failedCount: 1,
      rowResults: [{ index: 0, row: 2, status: 'success', id: 'lead-a' }],
      startedAt: new Date('2026-12-02T00:00:00.000Z'),
      completedAt: null,
    });

    const response = await getLeadImportJob('import-job-a');

    expect(response.status).toBe(200);
    expect(mocks.findLeadImportJob).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'import-job-a', tenantId: 'tenant-a' },
    }));
    expect(mocks.findLeadImportBatches).toHaveBeenCalledTimes(2);
    expect(mocks.findLeadImportBatches).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ jobId: 'import-job-a', status: 'PROCESSING' }),
      select: { payload: true },
    }));
    await expect(response.json()).resolves.toMatchObject({
      data: { job: { id: 'import-job-a', status: 'RUNNING', createdCount: 4 } },
    });
  });

  it('assembles completed job row reports from bounded batch results', async () => {
    mocks.findLeadImportJob.mockResolvedValue({
      id: 'import-job-a',
      status: 'PARTIAL',
      totalRows: 3,
      createdCount: 1,
      linkedCount: 0,
      failedCount: 1,
      rowResults: [{ index: 1, row: 3, status: 'failed', error: 'Invalid phone' }],
    });
    mocks.findLeadImportBatches.mockResolvedValue([{
      result: [
        { index: 0, row: 2, status: 'success', id: 'lead-a' },
        { index: 2, row: 4, status: 'skipped', error: 'Duplicate phone' },
      ],
    }]);

    const response = await getLeadImportJob('import-job-a');

    expect(response.status).toBe(200);
    expect(mocks.findLeadImportBatches).toHaveBeenCalledWith({
      where: { jobId: 'import-job-a', status: { in: ['COMPLETED', 'FAILED'] } },
      select: { result: true, updatedAt: true },
    });
    await expect(response.json()).resolves.toMatchObject({
      data: {
        rowResults: [
          { index: 0, status: 'success' },
          { index: 1, status: 'failed', row: 3, error: 'Invalid phone' },
          { index: 2, status: 'skipped' },
        ],
        summary: {
          total: 3,
          imported: 1,
          skipped: 1,
          failed: [{ row: 3, error: 'Invalid phone' }],
        },
      },
    });
  });

  it('returns cancelled rows and terminal progress without marking them processed', async () => {
    mocks.findLeadImportJob.mockResolvedValue({
      id: 'import-job-a', status: 'CANCELLED', totalRows: 3, batchSize: 2, threads: 1,
      createdCount: 0, linkedCount: 0, processedCount: 1, failedCount: 0,
      skippedCount: 1, rowResults: [],
    });
    mocks.findLeadImportBatches.mockResolvedValue([
      { result: [{ index: 0, status: 'skipped' }] },
      { result: [{ index: 1, status: 'cancelled' }, { index: 2, status: 'cancelled' }] },
    ]);

    const response = await getLeadImportJob('import-job-a');

    expect(mocks.findLeadImportBatches).toHaveBeenCalledWith({
      where: { jobId: 'import-job-a', status: { in: ['COMPLETED', 'FAILED', 'CANCELLED'] } },
      select: { result: true, updatedAt: true },
    });
    await expect(response.json()).resolves.toMatchObject({
      data: {
        rowResults: [{ index: 0, status: 'skipped' }, { index: 1, status: 'cancelled' }, { index: 2, status: 'cancelled' }],
        progress: { processed: 1, skipped: 1, cancelled: 2, processing: 0, queued: 0 },
        summary: { total: 3, imported: 0, skipped: 1, cancelled: 2, failed: [] },
      },
    });
  });

  it('returns completed row deltas and processing indexes while a job is running', async () => {
    const updatedAt = new Date('2026-12-03T10:00:00.000Z');
    mocks.findLeadImportJob.mockResolvedValue({
      id: 'import-job-a',
      status: 'RUNNING',
      totalRows: 400,
      batchSize: 200,
      threads: 2,
      createdCount: 200,
      linkedCount: 0,
      processedCount: 200,
      failedCount: 0,
      skippedCount: 0,
      rowResults: [],
    });

    mocks.findLeadImportBatches
      .mockResolvedValueOnce([{
        result: [{ index: 0, row: 2, status: 'success', id: 'lead-a' }],
        updatedAt,
      }])
      .mockResolvedValueOnce([{
        payload: [{ index: 200 }, { index: 201 }],
      }]);

    const response = await getLeadImportJob('import-job-a', '2026-12-03T09:59:00.000Z');

    expect(mocks.findLeadImportBatches).toHaveBeenNthCalledWith(1, {
      where: {
        jobId: 'import-job-a',
        status: { in: ['COMPLETED', 'FAILED'] },
        updatedAt: { gte: new Date('2026-12-03T09:59:00.000Z') },
      },
      select: { result: true, updatedAt: true },
      orderBy: { updatedAt: 'asc' },
    });
    await expect(response.json()).resolves.toMatchObject({
      data: {
        rowResults: [{ index: 0, status: 'success' }],
        processingRows: [200, 201],
        progress: {
          total: 400,
          processed: 200,
          succeeded: 200,
          processing: 2,
          queued: 198,
        },
        cursor: updatedAt.toISOString(),
      },
    });
  });

  it('reports recent worker activity for queued jobs', async () => {
    mocks.findLeadImportJob.mockResolvedValue({
      id: 'import-job-a',
      status: 'QUEUED',
      totalRows: 400,
      batchSize: 200,
      threads: 2,
      createdCount: 0,
      linkedCount: 0,
      processedCount: 0,
      failedCount: 0,
      skippedCount: 0,
      rowResults: [],
    });
    mocks.findLeadImportBatches.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    mocks.countLeadImportBatches.mockResolvedValue(2);

    const response = await getLeadImportJob('import-job-a');

    expect(mocks.countLeadImportBatches).toHaveBeenCalledWith({
      where: {
        status: 'PROCESSING',
        lockedAt: { gte: expect.any(Date) },
        job: { is: { tenantId: 'tenant-a' } },
      },
    });
    await expect(response.json()).resolves.toMatchObject({
      data: { hasActiveWorkerBatch: true },
    });
  });

  it.each([
    { batchSize: 200, threads: 2, expectedBatches: 250 },
    { batchSize: 500, threads: 4, expectedBatches: 100 },
  ])('stages 50,000 Lead rows with batch size $batchSize / $threads threads', async ({ batchSize, threads, expectedBatches }) => {
    const csv = [
      'firstName,lastName,phone,source',
      ...Array.from({ length: 50_000 }, (_, index) =>
        `Lead${index},Upload,98765${String(index).padStart(5, '0')},WEBSITE`,
      ),
    ].join('\n');
    const rowKeys = Array.from({ length: 50_000 }, (_, index) => `bulk-run:${index + 2}`);

    const response = await importLeads(
      csv,
      ['firstName', 'lastName', 'phone', 'source'],
      true,
      undefined,
      rowKeys,
      { batchSize, threads },
    );

    expect(response.status).toBe(202);
    expect(mocks.processLeadEnquiryBatch).not.toHaveBeenCalled();
    expect(mocks.findLeadDuplicatesBatch).not.toHaveBeenCalled();
    expect(mocks.createLeadImportBatches).toHaveBeenCalledOnce();
    const batches = mocks.createLeadImportBatches.mock.calls[0][0].data;
    expect(batches).toHaveLength(expectedBatches);
    expect(batches.every((batch: { payload: unknown[] }) => batch.payload.length <= batchSize)).toBe(true);
    expect(mocks.createLeadImportJob).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ batchSize, threads }),
    }));
    expect(batches[0].payload[0].input.enquiry.originalSubmissionId).toBe('bulk-run:2');
    expect(batches[batches.length - 1].payload[batches[batches.length - 1].payload.length - 1].input.enquiry.originalSubmissionId)
      .toBe('bulk-run:50001');
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      data: { job: { status: 'QUEUED', totalRows: 50_000 } },
    });
  }, 30_000);

  it('uses the requested batch size and thread count for durable jobs', async () => {
    const rows = [
      'firstName,lastName,phone,source',
      ...Array.from({ length: 401 }, (_, index) =>
        `Lead${index},Upload,98765${String(index).padStart(5, '0')},WEBSITE`,
      ),
    ].join('\n');

    const response = await importLeads(
      rows,
      ['firstName', 'lastName', 'phone', 'source'],
      true,
      undefined,
      undefined,
      { batchSize: 200, threads: 2 },
    );

    expect(response.status).toBe(202);
    expect(mocks.createLeadImportJob).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ batchSize: 200, threads: 2 }),
    }));
    const stagedBatches = mocks.createLeadImportBatches.mock.calls[0][0].data;
    expect(stagedBatches.map((batch: { payload: unknown[] }) => batch.payload.length)).toEqual([200, 200, 1]);
  });

  it('summarizes 503 imported rows, keeps owner rotation through failures, and reports spreadsheet rows', async () => {
    const invalidIndexes = new Set([17, 250, 502]);
    const owners = ['Owner A', 'Owner B', 'Owner C'];
    let inputIndex = 0;
    let assignmentIndex = 0;
    mocks.processLeadEnquiryBatch.mockImplementation(async (inputs: unknown[]) =>
      inputs.map(() => {
        const index = inputIndex++;
        if (invalidIndexes.has(index)) return { action: 'FAILED', error: 'INTENTIONALLY_BAD_ROW' };
        const owner = owners[assignmentIndex++ % owners.length];
        return {
          action: 'NEW_LEAD',
          leadId: `lead-${index}`,
          lead: {
            id: `lead-${index}`,
            leadNumber: `LN${String(index + 1).padStart(6, '0')}`,
            status: 'NEW',
            owner: { firstName: owner, lastName: '' },
          },
        };
      }),
    );
    const csv = [
      'firstName,lastName,phone,source',
      ...Array.from({ length: 503 }, (_, index) =>
        `Lead${index},Upload,${String(9000000000 + index)},WEBSITE`,
      ),
    ].join('\n');

    const response = await importLeads(csv);

    expect(response.status).toBe(201);
    const body = await response.json() as {
      data: {
        summary: { total: number; imported: number; skipped: number; failed: Array<{ row: number; error: string }> };
        rowResults: Array<Record<string, unknown>>;
      };
    };
    expect(body.data.summary).toEqual({
      total: 503,
      imported: 500,
      skipped: 0,
      failed: [
        { row: 19, error: 'INTENTIONALLY_BAD_ROW' },
        { row: 252, error: 'INTENTIONALLY_BAD_ROW' },
        { row: 504, error: 'INTENTIONALLY_BAD_ROW' },
      ],
    });
    expect(body.data.rowResults.slice(0, 4)).toMatchObject([
      { row: 2, status: 'success', assignedOwner: 'Owner A' },
      { row: 3, status: 'success', assignedOwner: 'Owner B' },
      { row: 4, status: 'success', assignedOwner: 'Owner C' },
      { row: 5, status: 'success', assignedOwner: 'Owner A' },
    ]);
    expect(body.data.rowResults[18]).toMatchObject({ row: 20, status: 'success', assignedOwner: 'Owner C' });
  });

  it('skips duplicate conflicts without counting them as failures', async () => {
    mocks.processLeadEnquiryBatch.mockResolvedValue([
      { action: 'NEW_LEAD', leadId: 'lead-a', lead: { id: 'lead-a' } },
      { action: 'DUPLICATE_CONFLICT', leadIds: ['existing-lead'], duplicateFields: ['phone'] },
    ]);

    const response = await importLeads(
      'firstName,lastName,phone,source\nNew,Lead,9876543210,WEBSITE\nDuplicate,Lead,9876543211,WEBSITE',
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      data: {
        count: 1,
        linkedEnquiries: 0,
        errors: [],
        rowResults: [
          { index: 0, status: 'success', id: 'lead-a' },
          { index: 1, row: 3, status: 'skipped', duplicateFields: ['phone'] },
        ],
        summary: { total: 2, imported: 1, skipped: 1, failed: [] },
        job: { status: 'COMPLETED', createdCount: 1, failedCount: 0 },
      },
    });
  });

  it('reports a bad row and continues to import later rows', async () => {
    mocks.processLeadEnquiryBatch.mockResolvedValue([
      { action: 'NEW_LEAD', leadId: 'lead-a', lead: { id: 'lead-a' } },
      { action: 'FAILED', error: 'PHONE_REQUIRED' },
      { action: 'NEW_LEAD', leadId: 'lead-c', lead: { id: 'lead-c' } },
    ]);

    const response = await importLeads(
      'firstName,lastName,phone,source\nFirst,Good,9876543210,WEBSITE\nSecond,Bad,9876543211,WEBSITE\nThird,Good,9876543212,REFERRAL',
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      data: {
        count: 2,
        summary: {
          total: 3,
          imported: 2,
          skipped: 0,
          failed: [{ row: 3, error: 'PHONE_REQUIRED' }],
        },
        rowResults: [
          { row: 2, status: 'success' },
          { row: 3, status: 'failed', error: 'PHONE_REQUIRED' },
          { row: 4, status: 'success' },
        ],
      },
    });
  });

  it('normalizes display labels for lead statuses before validation and import', async () => {
    mocks.getFieldDefinitions.mockResolvedValue([
      ...['firstName', 'lastName', 'phone', 'source'].map((name) => ({
        name,
        required: false,
        isActive: true,
        isSystemField: false,
        fieldType: 'text',
      })),
      { name: 'status', required: false, isActive: true, isSystemField: false, fieldType: 'picklist' },
    ]);

    const response = await importLeads(
      'firstName,lastName,phone,source,status\nNew,Unique,9876543210,WEBSITE,New\nSecond,Unique,9876543211,WEBSITE,Site Visit Scheduled',
      ['firstName', 'lastName', 'phone', 'source', 'status'],
    );

    expect(response.status).toBe(201);
    expect(mocks.processLeadEnquiryBatch.mock.calls[0][0]).toMatchObject([
      { lead: { status: 'NEW' }, importAssignment: { status: 'NEW', userType: 'Pre Sales', fallbackOwnerId: 'admin-a' } },
      { lead: { status: 'SITE_VISIT_SCHEDULED' }, importAssignment: { status: 'SITE_VISIT_SCHEDULED', userType: 'SVC' } },
    ]);
  });

  it('uses tenant-configured profile names and accepts an active mapped Owner override', async () => {
    mocks.findLeadImportProfiles.mockResolvedValue([{ status: 'NEW', profileNames: ['New Intake'] }]);
    mocks.findUser
      .mockResolvedValueOnce({ id: 'admin-a' })
      .mockResolvedValueOnce({ id: 'owner-b' });
    const response = await importLeads(
      'firstName,lastName,phone,source,status,ownerId\nNew,Lead,9876543210,WEBSITE,New,owner@example.com',
      ['firstName', 'lastName', 'phone', 'source', 'status', 'ownerId'],
    );

    expect(response.status).toBe(201);
    expect(mocks.processLeadEnquiryBatch.mock.calls[0][0]).toMatchObject([{
      importAssignment: {
        status: 'NEW',
        fallbackOwnerId: 'admin-a',
        importJobId: 'import-job-a',
        ownerId: 'owner-b',
        userType: 'Pre Sales',
        profileNames: ['New Intake'],
      },
    }]);
    await expect(response.json()).resolves.toMatchObject({
      data: { job: { id: 'import-job-a', status: 'COMPLETED', createdCount: 1 } },
    });
  });

  it('rejects a mapped Owner that is not active in the authenticated tenant', async () => {
    mocks.findUser
      .mockResolvedValueOnce({ id: 'admin-a' })
      .mockResolvedValueOnce(null);
    const response = await importLeads(
      'firstName,lastName,phone,source,ownerId\nNew,Lead,9876543210,WEBSITE,inactive@example.com',
      ['firstName', 'lastName', 'phone', 'source', 'ownerId'],
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      data: { rowResults: [{ row: 2, status: 'failed', error: expect.stringContaining('Mapped owner was not found or is inactive') }] },
    });
    expect(mocks.processLeadEnquiryBatch).not.toHaveBeenCalled();
  });

  it('rejects unknown status labels with a row-specific validation error', async () => {
    const response = await importLeads(
      'firstName,lastName,phone,source,status\nNew,Lead,9876543210,WEBSITE,Not a status',
      ['firstName', 'lastName', 'phone', 'source', 'status'],
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      data: { rowResults: [{ index: 0, row: 2, status: 'failed', safeToRetry: true, error: expect.stringContaining('Invalid Lead status') }] },
    });
    expect(mocks.processLeadEnquiryBatch).not.toHaveBeenCalled();
  });

  it('defaults blank status to NEW and sends Booked leads to the administrator fallback', async () => {
    const response = await importLeads(
      'firstName,lastName,phone,source,status\nNew,Lead,9876543210,WEBSITE,\nBooked,Lead,9876543211,WEBSITE,Booked',
      ['firstName', 'lastName', 'phone', 'source', 'status'],
    );

    expect(response.status).toBe(201);
    expect(mocks.processLeadEnquiryBatch.mock.calls[0][0]).toMatchObject([
      { importAssignment: { status: 'NEW', userType: 'Pre Sales', fallbackOwnerId: 'admin-a' } },
      { importAssignment: { status: 'BOOKED', userType: undefined, fallbackOwnerId: 'admin-a' } },
    ]);
  });

  it('validates Lead rows independently and imports valid rows alongside invalid rows', async () => {
    const response = await importLeads(
      'firstName,lastName,phone,source\nMissing,,9876543210,WEBSITE\nValid,Lead,9876543211,WEBSITE',
    );

    expect(response.status).toBe(201);
    expect(mocks.processLeadEnquiryBatch).toHaveBeenCalledOnce();
    expect(mocks.processLeadEnquiryBatch.mock.calls[0][0]).toHaveLength(1);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      data: {
        count: 1,
        errors: [{ index: 0, row: 2 }],
        rowResults: [
          { index: 0, row: 2, status: 'failed' },
          { index: 1, row: 3, status: 'success' },
        ],
      },
    });
  });

  it('returns a completed job report instead of HTTP 400 when every Lead row is invalid', async () => {
    const response = await importLeads('firstName,lastName,phone,source\nMissing,,9876543210,WEBSITE');

    expect(response.status).toBe(201);
    expect(mocks.processLeadEnquiryBatch).not.toHaveBeenCalled();
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      data: {
        summary: {
          total: 1,
          imported: 0,
          skipped: 0,
          failed: [{ row: 2 }],
        },
        job: { id: 'import-job-a', status: 'FAILED', failedCount: 1 },
      },
    });
    expect(mocks.updateLeadImportJob).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: 'FAILED',
        failedCount: 1,
        rowResults: [{ index: 0, row: 2, status: 'failed', error: expect.any(String), safeToRetry: true }],
      }),
    }));
  });

  it('returns HTTP 500 and records job failures when the database batch fails', async () => {
    const failure = new Error('Database connection lost.');
    mocks.processLeadEnquiryBatch.mockRejectedValue(failure);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await importLeads('firstName,lastName,phone,source\nValid,Lead,9876543210,WEBSITE');

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      error: 'The import failed because of a server error.',
      details: { jobId: 'import-job-a', message: 'Database connection lost.' },
    });
    expect(log).toHaveBeenCalledWith(expect.stringContaining('import-job-a'), failure);
    expect(mocks.updateLeadImportJob).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: 'FAILED',
        failedCount: 1,
        rowResults: [expect.objectContaining({ row: 2, status: 'failed' })],
      }),
    }));
    log.mockRestore();
  });

  it('returns the Prisma code when an import fails because the database schema is outdated', async () => {
    const failure = new Prisma.PrismaClientKnownRequestError(
      'The column `batchSize` does not exist in the current database.',
      { code: 'P2022', clientVersion: 'test' },
    );
    mocks.processLeadEnquiryBatch.mockRejectedValue(failure);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await importLeads('firstName,lastName,phone,source\nValid,Lead,9876543210,WEBSITE');

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      error: 'The import failed because of a server error.',
      details: {
        jobId: 'import-job-a',
        code: 'P2022',
        message: 'The column `batchSize` does not exist in the current database.',
      },
    });
    log.mockRestore();
  });

  it('maps supported custom Lead fields into customFields while preserving standard fields', async () => {
    mocks.getFieldDefinitions.mockResolvedValue([
      ...['firstName', 'lastName', 'phone', 'source'].map((name) => ({
        name,
        required: false,
        isActive: true,
        isSystemField: false,
        fieldType: 'text',
      })),
      { name: 'External_Region__c', label: 'External Region', required: false, isActive: true, isSystemField: false, fieldType: 'text' },
    ]);

    const response = await importLeads(
      'firstName,lastName,phone,source,External_Region__c\nAva,Lead,9876543210,WEBSITE,South',
      ['firstName', 'lastName', 'phone', 'source', 'External_Region__c'],
    );

    expect(response.status).toBe(201);
    expect(mocks.processLeadEnquiryBatch.mock.calls[0][0]).toMatchObject([
      { lead: { firstName: 'Ava', customFields: { External_Region__c: 'South' } } },
    ]);
  });

  it('resolves Salesforce allocated-project names to tenant projects for RR assignment', async () => {
    mocks.getFieldDefinitions.mockResolvedValue([
      ...['firstName', 'lastName', 'phone', 'source'].map((name) => ({
        name,
        required: false,
        isActive: true,
        isSystemField: false,
        fieldType: 'text',
      })),
      { name: 'sf_allocated_project__c', label: 'Allocated Project', required: false, isActive: true, isSystemField: false, fieldType: 'text' },
    ]);

    const response = await importLeads(
      'firstName,lastName,phone,source,sf_allocated_project__c\nNew,Unique,9876543210,WEBSITE,DCT Valley',
      ['firstName', 'lastName', 'phone', 'source', 'sf_allocated_project__c'],
    );

    expect(response.status).toBe(201);
    expect(mocks.findProject).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-a',
        isActive: true,
        OR: [
          { id: 'DCT Valley' },
          { name: { equals: 'DCT Valley', mode: 'insensitive' } },
        ],
      },
      select: { id: true },
    });
    expect(mocks.processLeadEnquiryBatch.mock.calls[0][0]).toMatchObject([
      { lead: { projectId: 'project-a' } },
    ]);
  });

  it('rejects allocated-project values that do not belong to the authenticated tenant', async () => {
    mocks.getFieldDefinitions.mockResolvedValue([
      ...['firstName', 'lastName', 'phone', 'source'].map((name) => ({
        name,
        required: false,
        isActive: true,
        isSystemField: false,
        fieldType: 'text',
      })),
      { name: 'sf_allocated_project__c', label: 'Allocated Project', required: false, isActive: true, isSystemField: false, fieldType: 'text' },
    ]);
    mocks.findProject.mockResolvedValue(null);

    const response = await importLeads(
      'firstName,lastName,phone,source,sf_allocated_project__c\nNew,Unique,9876543210,WEBSITE,Other Company Project',
      ['firstName', 'lastName', 'phone', 'source', 'sf_allocated_project__c'],
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      data: { rowResults: [{ row: 2, status: 'failed', error: 'Import failed on row 2: Project "Other Company Project" was not found for this company.' }] },
    });
    expect(mocks.processLeadEnquiryBatch).not.toHaveBeenCalled();
  });

  it('reports an unexpected batch failure without labeling a guessed row as the cause', async () => {
    mocks.processLeadEnquiryBatch.mockRejectedValue(
      Object.assign(new Error('DUPLICATE_CONFLICT'), { rowIndex: 1, leadIds: ['lead-a', 'lead-b'] }),
    );
    const response = await importLeads(
      'firstName,lastName,phone,source\nFirst,Unique,9876543210,WEBSITE\nOther,Ambiguous,9876543211,REFERRAL',
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      success: false,
      error: 'The import failed because of a server error.',
      details: { jobId: 'import-job-a' },
    });
    expect(mocks.updateLeadImportJob).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'FAILED', failedCount: 2 }),
    }));
  });

  it('reports duplicate contact rows within the uploaded file and retains spreadsheet row numbers', async () => {
    const response = await importLeads(
      'firstName,lastName,phone,email,source\nFirst,Unique,9876543210,Sales@Example.com,WEBSITE\nSecond,Unique,(987) 654-3210,sales@example.com,REFERRAL',
      ['firstName', 'lastName', 'phone', 'email', 'source'],
    );
    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      data: {
        count: 1,
        errors: [],
        rowResults: [
          { row: 2, status: 'success' },
          { row: 3, status: 'skipped', duplicateFields: ['phone', 'email'] },
        ],
        summary: { total: 2, imported: 1, skipped: 1, failed: [] },
      },
    });
    expect(mocks.processLeadEnquiryBatch).toHaveBeenCalledOnce();
    expect(mocks.processLeadEnquiryBatch.mock.calls[0][0]).toHaveLength(1);
  });

  it('reports existing tenant duplicates without disclosing the matching lead', async () => {
    mocks.findLeadDuplicatesBatch.mockImplementationOnce(async (_db: unknown, _tenantId: string, inputs: any[]) =>
      inputs.map(() => [{
        evidence: [
          { contactKey: 'PHONE:+919876543210' },
          { contactKey: 'EMAIL:sales@example.com' },
        ],
      }]),
    );

    const response = await importLeads(
      'firstName,lastName,phone,email,source\nNew,Lead,9876543210,sales@example.com,WEBSITE',
      ['firstName', 'lastName', 'phone', 'email', 'source'],
    );
    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      data: {
        count: 0,
        errors: [],
        rowResults: [{ row: 2, status: 'skipped', duplicateFields: ['phone', 'email'] }],
        summary: { total: 1, imported: 0, skipped: 1, failed: [] },
      },
    });
    expect(mocks.processLeadEnquiryBatch).not.toHaveBeenCalled();
  });

  describe('POST /api/data/import Unit', () => {
    const fields = ['Project__c', 'Unit_Number__c', 'Unit_Type__c', 'Base_Price__c'];
    const csv = 'Project__c,Unit_Number__c,Unit_Type__c,Base_Price__c\nproject-a,A-101,Plot,5000';

    beforeEach(() => {
      mocks.getObjectDefinition.mockResolvedValue({ id: 'unit-object', objectType: 'standard', name: 'Unit' });
      mocks.findObjectDefinition.mockResolvedValue({ id: 'unit-object' });
      mocks.findPicklistField.mockImplementation(async ({ where }: { where: { name: string } }) =>
        where.name === 'Unit_Type__c'
          ? { label: 'Unit Type', defaultValue: null, picklistValues: [{ value: 'Plot', isDefault: true }] }
          : { label: 'Status', defaultValue: 'AVAILABLE', picklistValues: [{ value: 'AVAILABLE', isDefault: true }] },
      );
      mocks.getFieldDefinitions.mockResolvedValue(fields.map((name) => ({
        name, required: false, isActive: true, isSystemField: false, editable: true, fieldType: 'text',
      })));
      mocks.findProject.mockResolvedValue({ id: 'project-a', name: 'Project A', projectType: null });
      mocks.findUnit.mockResolvedValue(null);
    });

    it('checks create and field permissions before writing', async () => {
      const permissions = vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([]);
      expect((await importUnits(csv, fields)).status).toBe(403);
      permissions.mockResolvedValue([{ name: 'UNIT_CREATE', module: 'UNIT', action: 'CREATE', source: 'PROFILE', sourceName: 'Profile' }]);
      mocks.getUserFieldPermissions.mockResolvedValueOnce([{ fieldName: 'Base_Price__c', canEdit: false }]);
      expect((await importUnits(csv, fields)).status).toBe(403);
      expect(mocks.createUnit).not.toHaveBeenCalled();
      vi.restoreAllMocks();
    });

    it('creates through the normal Unit workflow with audit and project count', async () => {
      vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
        { name: 'UNIT_CREATE', module: 'UNIT', action: 'CREATE', source: 'PROFILE', sourceName: 'Profile' },
      ]);
      const response = await importUnits(csv, fields);
      expect(response.status).toBe(201);
      await expect(response.json()).resolves.toMatchObject({
        success: true, data: { rowResults: [{ index: 0, status: 'success', id: 'unit-1' }] },
      });
      expect(mocks.createUnit).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ tenantId: 'tenant-a', projectId: 'project-a', number: 'A-101', price: 5000 }),
      }));
      expect(mocks.updateProject).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: 'project-a' }, data: expect.objectContaining({ totalUnits: { increment: 1 } }),
      }));
      expect(mocks.createAuditLog).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ tenantId: 'tenant-a', objectType: 'Unit', objectId: 'unit-1', action: 'CREATE' }),
      }));
      vi.restoreAllMocks();
    });

    it('returns HTTP 500 for an uncertain Unit write', async () => {
      vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
        { name: 'UNIT_CREATE', module: 'UNIT', action: 'CREATE', source: 'PROFILE', sourceName: 'Profile' },
      ]);
      mocks.createUnit.mockRejectedValueOnce(new Error('Connection lost'));
      const response = await importUnits(`${csv}\nproject-a,A-102,Plot,invalid`, fields);
      expect(response.status).toBe(500);
      await expect(response.json()).resolves.toMatchObject({
        error: 'The import failed because of a server error.',
        details: { jobId: null },
      });
      expect(mocks.createUnit).toHaveBeenCalledTimes(1);
      vi.restoreAllMocks();
    });
  });

  describe('POST /api/data/import custom objects', () => {
    describe('User inserts', () => {
      const fields = ['email', 'firstName', 'phone', 'profileId', 'roleId'];
      const csv = 'email,firstName,phone,profileId,roleId,isSuperAdmin\nsam@example.com,Sam,9876543210,profile-a,role-a,true';
      beforeEach(() => {
        mocks.getObjectDefinition.mockResolvedValue({ id: 'user-object', name: 'User', objectType: 'standard' });
        mocks.getFieldDefinitions.mockResolvedValue(fields.map((name) => ({
          name, isActive: true, isSystemField: ['email', 'profileId'].includes(name),
          editable: !['email', 'profileId'].includes(name), required: ['email', 'firstName', 'phone'].includes(name), fieldType: 'text',
        })));
        mocks.findUser.mockResolvedValue(null);
      });

      it('requires User create and mapped field permissions', async () => {
        const permissions = vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([]);
        expect((await importCustomObject(csv, 'User', fields)).status).toBe(403);
        permissions.mockResolvedValue([{ name: 'USER_CREATE', module: 'USER', action: 'CREATE', source: 'PROFILE', sourceName: 'Profile' }]);
        mocks.getUserFieldPermissions.mockResolvedValueOnce([{ fieldName: 'phone', canEdit: false }]);
        expect((await importCustomObject(csv, 'User', fields)).status).toBe(403);
        expect(mocks.createUser).not.toHaveBeenCalled();
        vi.restoreAllMocks();
      });

      it('validates roles and capacity, creates only mapped values, and audits the result', async () => {
        vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
          { name: 'USER_CREATE', module: 'USER', action: 'CREATE', source: 'PROFILE', sourceName: 'Profile' },
        ]);
        const response = await importCustomObject(csv, 'User', fields);
        expect(response.status).toBe(201);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'success', id: 'user-created' }] } });
        expect(mocks.lockTenant).toHaveBeenCalled();
        expect(mocks.countRole).toHaveBeenCalledWith({ where: { id: { in: ['role-a'] }, tenantId: 'tenant-a' } });
        expect(mocks.createUser).toHaveBeenCalledWith(expect.objectContaining({
          data: expect.objectContaining({ tenantId: 'tenant-a', email: 'sam@example.com', profileId: 'profile-a' }),
        }));
        expect(mocks.createUser.mock.calls[0][0].data).not.toHaveProperty('isSuperAdmin');
        expect(mocks.createAuditLog).toHaveBeenCalledWith(expect.objectContaining({
          data: expect.objectContaining({ tenantId: 'tenant-a', objectType: 'User', objectId: 'user-created' }),
        }));
        vi.restoreAllMocks();
      });

      it('blocks capacity overflow and rejects invalid tenant roles before creating', async () => {
        vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
          { name: 'USER_CREATE', module: 'USER', action: 'CREATE', source: 'PROFILE', sourceName: 'Profile' },
        ]);
        mocks.countRole.mockResolvedValueOnce(0);
        const invalidRole = await importCustomObject(csv, 'User', fields);
        await expect(invalidRole.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', safeToRetry: true }] } });
        mocks.countUser.mockResolvedValueOnce(10);
        const capacity = await importCustomObject(csv, 'User', fields);
        await expect(capacity.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', error: expect.stringContaining('Total user limit reached'), safeToRetry: true }] } });
        expect(mocks.createUser).not.toHaveBeenCalled();
        vi.restoreAllMocks();
      });

      it('returns HTTP 500 after an uncertain post-creation audit failure', async () => {
        vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
          { name: 'USER_CREATE', module: 'USER', action: 'CREATE', source: 'PROFILE', sourceName: 'Profile' },
        ]);
        mocks.createAuditLog.mockRejectedValueOnce(new Error('Audit unavailable'));
        const response = await importCustomObject(csv, 'User', fields);
        expect(response.status).toBe(500);
        await expect(response.json()).resolves.toMatchObject({
          error: 'The import failed because of a server error.',
          details: { jobId: null },
        });
        expect(mocks.createUser).toHaveBeenCalledTimes(1);
        vi.restoreAllMocks();
      });
    });

    it('does not import unsupported standard objects into custom record storage', async () => {
      mocks.getObjectDefinition.mockResolvedValue({ id: 'booking-object', name: 'Booking', objectType: 'standard' });
      const response = await importCustomObject('name\nExample', 'Booking');
      expect(response.status).toBe(501);
      await expect(response.json()).resolves.toMatchObject({ success: false, notProcessed: true });
      expect(bulkImportRecords).not.toHaveBeenCalled();
    });

    describe('Call Detail inserts', () => {
      const fields = ['leadId', 'callType', 'startAt', 'endAt', 'notes'];
      const csv = 'leadId,callType,startAt,endAt,notes\nlead-a,outbound,2030-01-02T10:00:00Z,2030-01-02T10:05:00Z,Called';
      beforeEach(() => {
        mocks.getObjectDefinition.mockResolvedValue({ id: 'call-object', name: 'CallDetail', objectType: 'standard', isActive: true });
        mocks.getAllFieldDefinitions.mockResolvedValue([{
          name: 'leadId', isActive: true, isSystemField: true, visible: true, editable: false, required: true,
        }]);
        mocks.findLead.mockResolvedValue({ id: 'lead-a', status: 'NEW' });
        mocks.findFollowUp.mockResolvedValue({ id: 'follow-up-a', title: 'Call back', isMissed: false });
        mocks.createCallDetail.mockImplementation(async ({ data }) => ({ ...data, id: 'call-a' }));
        vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue(
          ['CALL_DETAIL_CREATE', 'ACTIVITY_CREATE'].map((name) => ({
            name, module: 'TEST', action: 'CREATE', source: 'PROFILE' as const, sourceName: 'Profile',
          })),
        );
      });
      afterEach(() => { vi.restoreAllMocks(); });

      it('uses the call transaction, completes a Follow-up and updates Lead status', async () => {
        const response = await importCustomObject(csv, 'CallDetail', fields);
        expect(response.status).toBe(201);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'success', id: 'call-a' }] } });
        expect(mocks.createCallDetail).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
          tenantId: 'tenant-a', leadId: 'lead-a', callType: 'OUTBOUND', duration: 300, notes: 'Called',
        }) }));
        expect(mocks.updateFollowUp).toHaveBeenCalledWith(expect.objectContaining({
          where: { id: 'follow-up-a' }, data: expect.objectContaining({ isCompleted: true }),
        }));
        expect(mocks.updateLead).toHaveBeenCalledWith({ where: { id: 'lead-a' }, data: { status: 'INCOMING' } });
        expect(mocks.txAudit).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ objectType: 'CallDetail' }) }));
      });

      it('preserves the regular Call Detail endpoint and its validation', async () => {
        const app = express();
        app.use(express.json());
        app.use('/api/call-details', callDetailRoutes);
        const server = app.listen(0);
        servers.push(server);
        const address = server.address();
        if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
        const post = (body: unknown) => fetch(`http://127.0.0.1:${address.port}/api/call-details`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const body = { leadId: 'lead-a', callType: 'OUTBOUND', startAt: '2030-01-02T10:00:00Z', endAt: '2030-01-02T10:05:00Z' };
        const response = await post(body);
        expect(response.status).toBe(201);
        await expect(response.json()).resolves.toMatchObject({ success: true, data: { id: 'call-a' } });
        const invalid = await post({ ...body, endAt: '2030-01-02T09:00:00Z' });
        expect(invalid.status).toBe(400);
        await expect(invalid.json()).resolves.toMatchObject({ success: false, error: 'End time must be after start time' });
        expect(mocks.createCallDetail).toHaveBeenCalledTimes(1);
      });

      it('rejects invalid dates, inaccessible Leads and fields without writing', async () => {
        let response = await importCustomObject(csv.replace('10:05:00Z', '09:00:00Z'), 'CallDetail', fields);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', safeToRetry: true }] } });
        mocks.canAccessLeadId.mockResolvedValueOnce(false);
        response = await importCustomObject(csv, 'CallDetail', fields);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', safeToRetry: true }] } });
        mocks.getUserFieldPermissions.mockResolvedValueOnce([{ fieldName: 'notes', canRead: false, canEdit: true }]);
        response = await importCustomObject(csv, 'CallDetail', fields);
        expect(response.status).toBe(403);
        expect(mocks.createCallDetail).not.toHaveBeenCalled();
      });

      it('requires both creation permissions and returns HTTP 500 for uncertain writes', async () => {
        vi.mocked(EffectivePermissionService.getEffectivePermissionsCached).mockResolvedValueOnce([]);
        expect((await importCustomObject(csv, 'CallDetail', fields)).status).toBe(403);
        mocks.createCallDetail.mockRejectedValueOnce(new Error('Connection lost'));
        const response = await importCustomObject(csv, 'CallDetail', fields);
        expect(response.status).toBe(500);
        await expect(response.json()).resolves.toMatchObject({ error: 'The import failed because of a server error.' });
      });
    });

    describe('Task inserts', () => {
      const fields = ['sf_Subject', 'sf_ActivityDate', 'sf_Status', 'sf_OwnerId', 'sf_WhoId', 'sf_WhatId', 'sf_Priority'];
      const csv = 'sf_Subject,sf_ActivityDate,sf_Status,sf_OwnerId,sf_WhoId,sf_WhatId,sf_Priority\nCall,2099-01-01,Completed,user-a,lead-a,related-a,Normal';
      beforeEach(() => {
        mocks.getObjectDefinition.mockImplementation(async (_tenant: string, name: string) => ({
          id: `${name}-object`, name, objectType: 'standard', isActive: true,
        }));
        mocks.getAllFieldDefinitions.mockResolvedValue(fields.map((name) => ({
          name, visible: true, isActive: true, editable: true, isSystemField: false,
        })));
        mocks.findLead.mockResolvedValue({ id: 'lead-a' });
        mocks.findSiteVisit.mockResolvedValue(null);
        mocks.findProject.mockResolvedValue(null);
        mocks.findUnit.mockResolvedValue(null);
        mocks.queryRaw.mockResolvedValue([{ available: true }]);
        vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
          ...['TASK_CREATE', 'ACTIVITY_CREATE', 'SITE_VISIT_READ', 'PROJECT_READ', 'UNIT_READ'].map((name) => ({
            name, module: 'TEST', action: 'READ', source: 'PROFILE' as const, sourceName: 'Profile',
          })),
        ]);
      });
      afterEach(() => { vi.restoreAllMocks(); });

      it.each([
        ['SiteVisit', 'siteVisitId'],
        ['Project', 'projectId'],
        ['Unit', 'unitId'],
      ])('persists an accessible %s relationship through the Activity workflow', async (target, column) => {
        const find = target === 'SiteVisit' ? mocks.findSiteVisit : target === 'Project' ? mocks.findProject : mocks.findUnit;
        find.mockResolvedValue({ id: 'related-a' });
        const response = await importCustomObject(csv, 'Task', fields);
        expect(response.status).toBe(201);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'success', id: 'activity-new' }] } });
        expect(find).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'related-a', tenantId: 'tenant-a' }) }));
        expect(mocks.createActivity).toHaveBeenCalledWith(expect.objectContaining({
          data: expect.objectContaining({
            type: 'TASK', status: 'COMPLETED', priority: 'MEDIUM', completedAt: expect.any(Date),
            leadId: 'lead-a', assignedToId: 'user-a',
            ...(column === 'siteVisitId'
              ? { siteVisitId: 'related-a' }
              : { taskLink: { create: expect.objectContaining({ tenantId: 'tenant-a', [column]: 'related-a' }) } }),
          }),
        }));
        expect(mocks.promoteLead).toHaveBeenCalled();
        expect(mocks.txAudit).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ objectType: 'Activity' }) }));
      });

      it('enforces Task and Activity creation permissions and field visibility', async () => {
        vi.mocked(EffectivePermissionService.getEffectivePermissionsCached).mockResolvedValueOnce([]);
        expect((await importCustomObject(csv, 'Task', fields)).status).toBe(403);
        vi.mocked(EffectivePermissionService.getEffectivePermissionsCached).mockResolvedValueOnce([
          { name: 'TASK_CREATE', module: 'TASK', action: 'CREATE', source: 'PROFILE', sourceName: 'Profile' },
        ]).mockResolvedValueOnce([]);
        expect((await importCustomObject(csv, 'Task', fields)).status).toBe(403);
        mocks.getUserFieldPermissions.mockResolvedValueOnce([{ fieldName: 'sf_WhatId', canRead: true, canEdit: false }]);
        expect((await importCustomObject(csv, 'Task', fields)).status).toBe(403);
        mocks.getAllFieldDefinitions.mockResolvedValueOnce(fields.map((name) => ({
          name, visible: name !== 'sf_WhatId', isActive: true, editable: true, isSystemField: false,
        })));
        expect((await importCustomObject(csv, 'Task', fields)).status).toBe(400);
        expect(mocks.createActivity).not.toHaveBeenCalled();
      });

      it('rejects invalid dates, unknown targets, ambiguous IDs and inaccessible Leads', async () => {
        let response = await importCustomObject(csv.replace('2099-01-01', '2099-02-31'), 'Task', fields);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', safeToRetry: true }] } });
        response = await importCustomObject(csv, 'Task', fields);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', error: expect.stringContaining('Related To'), safeToRetry: true }] } });
        mocks.findProject.mockResolvedValue({ id: 'related-a' });
        mocks.findUnit.mockResolvedValue({ id: 'related-a' });
        response = await importCustomObject(csv, 'Task', fields);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', error: expect.stringContaining('Related To'), safeToRetry: true }] } });
        mocks.findLead.mockResolvedValueOnce(null);
        response = await importCustomObject(csv, 'Task', fields);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', safeToRetry: true }] } });
        expect(mocks.createActivity).not.toHaveBeenCalled();
      });

      it('returns HTTP 500 when the Task-link database migration is missing', async () => {
        mocks.findProject.mockResolvedValue({ id: 'related-a' });
        mocks.queryRaw.mockResolvedValueOnce([{ available: false }]);
        const response = await importCustomObject(csv, 'Task', fields);
        expect(response.status).toBe(500);
        await expect(response.json()).resolves.toMatchObject({ error: 'The import failed because of a server error.' });
        expect(mocks.createActivity).not.toHaveBeenCalled();
      });

      it('does not create Tasks for inaccessible related records or Leads', async () => {
        mocks.findProject.mockResolvedValue({ id: 'related-a' });
        vi.mocked(EffectivePermissionService.getEffectivePermissionsCached).mockResolvedValue([
          { name: 'TASK_CREATE', module: 'TASK', action: 'CREATE', source: 'PROFILE', sourceName: 'Profile' },
          { name: 'ACTIVITY_CREATE', module: 'ACTIVITY', action: 'CREATE', source: 'PROFILE', sourceName: 'Profile' },
        ]);
        let response = await importCustomObject(csv, 'Task', fields);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', safeToRetry: true }] } });
        expect(mocks.findProject).not.toHaveBeenCalled();
        vi.mocked(EffectivePermissionService.getEffectivePermissionsCached).mockResolvedValue([
          { name: 'TASK_CREATE', module: 'TASK', action: 'CREATE', source: 'PROFILE', sourceName: 'Profile' },
          { name: 'ACTIVITY_CREATE', module: 'ACTIVITY', action: 'CREATE', source: 'PROFILE', sourceName: 'Profile' },
          { name: 'PROJECT_READ', module: 'PROJECT', action: 'READ', source: 'PROFILE', sourceName: 'Profile' },
        ]);
        mocks.canAccessLeadId.mockResolvedValueOnce(false);
        response = await importCustomObject(csv, 'Task', fields);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', safeToRetry: true }] } });
        expect(mocks.createActivity).not.toHaveBeenCalled();
      });

      it('rejects fields without persistent backing and returns HTTP 500 for uncertain writes', async () => {
        mocks.getAllFieldDefinitions.mockResolvedValueOnce([...fields, 'sf_IsRecurrence'].map((name) => ({
          name, visible: true, isActive: true, editable: true, isSystemField: false,
        })));
        const unsupported = await importCustomObject(`${csv.split('\n')[0]},sf_IsRecurrence\n${csv.split('\n')[1]},true`, 'Task', [...fields, 'sf_IsRecurrence']);
        expect(unsupported.status).toBe(400);
        mocks.findProject.mockResolvedValue({ id: 'related-a' });
        mocks.createActivity.mockRejectedValueOnce(new Error('Connection lost'));
        const response = await importCustomObject(csv, 'Task', fields);
        expect(response.status).toBe(500);
        await expect(response.json()).resolves.toMatchObject({ error: 'The import failed because of a server error.' });
      });
    });

    describe('SiteVisit inserts', () => {
      const fields = ['leadId', 'projectId', 'scheduledAt', 'notes', 'assigneeId', 'rating', 'transportRequired'];
      const csv = 'leadId,projectId,scheduledAt,notes,assigneeId,rating,transportRequired\nlead-a,project-a,2099-01-01T10:00:00Z,Visit,svc-a,4,yes';
      beforeEach(() => {
        mocks.getObjectDefinition.mockResolvedValue({ id: 'visit-object', name: 'SiteVisit', objectType: 'standard' });
        mocks.getAllFieldDefinitions.mockResolvedValue([]);
        mocks.findLead.mockResolvedValue({ id: 'lead-a', tenantId: 'tenant-a', status: 'NEW' });
        mocks.findProject.mockResolvedValue({ id: 'project-a', name: 'Project A' });
        vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
          { name: 'SITE_VISIT_CREATE', module: 'SITE_VISIT', action: 'CREATE', source: 'PROFILE', sourceName: 'Profile' },
        ]);
      });
      afterEach(() => { vi.restoreAllMocks(); });

      it('creates through the normal transaction, assignment, lead tagging and audit', async () => {
        const response = await importCustomObject(csv, 'SiteVisit', fields);
        expect(response.status).toBe(201);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ index: 0, status: 'success', id: 'visit-new' }] } });
        expect(mocks.findProject).toHaveBeenCalledWith({ where: { id: 'project-a', tenantId: 'tenant-a', isActive: true }, select: { id: true, name: true } });
        expect(mocks.createSiteVisit).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
          tenantId: 'tenant-a', leadId: 'lead-a', projectId: 'project-a', rating: 4, transportRequired: true,
        }) }));
        expect(mocks.assignSiteVisit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tenantId: 'tenant-a', requestedAssigneeId: 'svc-a' }));
        expect(mocks.tagSiteVisit).toHaveBeenCalled();
        expect(mocks.txAudit).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ objectType: 'SiteVisit', objectId: 'visit-new' }) }));
        expect(mocks.appendLeadProcessNote).toHaveBeenCalled();
      });

      it('enforces creation, field permissions, and existing hidden metadata', async () => {
        vi.mocked(EffectivePermissionService.getEffectivePermissionsCached).mockResolvedValueOnce([]);
        expect((await importCustomObject(csv, 'SiteVisit', fields)).status).toBe(403);
        mocks.getUserFieldPermissions.mockResolvedValueOnce([{ fieldName: 'notes', canRead: true, canEdit: false }]);
        expect((await importCustomObject(csv, 'SiteVisit', fields)).status).toBe(403);
        mocks.getUserFieldPermissions.mockResolvedValueOnce([{ fieldName: 'notes', canRead: false, canEdit: true }]);
        expect((await importCustomObject(csv, 'SiteVisit', fields)).status).toBe(403);
        mocks.getAllFieldDefinitions.mockResolvedValueOnce([{ name: 'leadId', visible: false, isActive: true, isSystemField: false }]);
        expect((await importCustomObject(csv, 'SiteVisit', fields)).status).toBe(400);
        expect(mocks.createSiteVisit).not.toHaveBeenCalled();
      });

      it('rejects invalid values and inaccessible leads before writes', async () => {
        for (const invalid of [csv.replace('yes', 'maybe'), csv.replace(',4,', ',8,'), csv.replace('2099-01-01T10:00:00Z', 'bad-date')]) {
          const response = await importCustomObject(invalid, 'SiteVisit', fields);
          await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', safeToRetry: true }] } });
        }
        mocks.findLead.mockResolvedValueOnce(null);
        let response = await importCustomObject(csv, 'SiteVisit', fields);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', safeToRetry: true }] } });
        mocks.canAccessLead.mockResolvedValueOnce(false);
        response = await importCustomObject(csv, 'SiteVisit', fields);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', safeToRetry: true }] } });
        expect(mocks.createSiteVisit).not.toHaveBeenCalled();
      });

      it('does not silently ignore unsupported fields or completion actions', async () => {
        mocks.getAllFieldDefinitions.mockResolvedValueOnce([{ name: 'queueId', visible: true, isActive: true, isSystemField: false }]);
        expect((await importCustomObject(`${csv.split('\n')[0]},queueId\n${csv.split('\n')[1]},queue-a`, 'SiteVisit', [...fields, 'queueId'])).status).toBe(400);
        const statusFields = [...fields, 'status'];
        const response = await importCustomObject(`${csv.split('\n')[0]},status\n${csv.split('\n')[1]},completed`, 'SiteVisit', statusFields);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', error: expect.stringContaining('completion action'), safeToRetry: true }] } });
        expect(mocks.createSiteVisit).not.toHaveBeenCalled();
      });

      it('validates and stores configured custom fields in the Site Visit workflow', async () => {
        mocks.getAllFieldDefinitions.mockResolvedValue([
          { name: 'custom_flag', label: 'Flag', fieldType: 'boolean', visible: true, isActive: true, isSystemField: false, isCustomField: true, isStandardField: false },
          { name: 'custom_choice', label: 'Choice', fieldType: 'picklist', visible: true, isActive: true, isSystemField: false, isCustomField: true, isStandardField: false, picklistValues: [{ value: 'A', isActive: true }] },
        ]);
        const customFields = [...fields, 'custom_flag', 'custom_choice'];
        const customCsv = `${csv.split('\n')[0]},custom_flag,custom_choice\n${csv.split('\n')[1]},yes,A`;
        const response = await importCustomObject(customCsv, 'SiteVisit', customFields);
        expect(response.status).toBe(201);
        expect(mocks.validateSiteVisitCustomFields).toHaveBeenCalledWith('tenant-a', 'SiteVisit', { custom_flag: true, custom_choice: 'A' }, false);
        expect(mocks.createSiteVisit).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ customFields: { custom_flag: true, custom_choice: 'A' } }) }));
        const invalid = await importCustomObject(customCsv.replace(',yes,A', ',maybe,A'), 'SiteVisit', customFields);
        await expect(invalid.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', safeToRetry: true }] } });
        expect(mocks.createSiteVisit).toHaveBeenCalledTimes(1);
      });

      it('rejects inaccessible custom relationship IDs before creating a Site Visit', async () => {
        mocks.getObjectDefinition.mockImplementation(async (_tenant: string, name: string) => name === 'Lead'
          ? { id: 'lead-object', name: 'Lead', objectType: 'standard' }
          : { id: 'visit-object', name: 'SiteVisit', objectType: 'standard' });
        mocks.getAllFieldDefinitions.mockResolvedValue([
          { name: 'custom_lead', label: 'Related Lead', fieldType: 'lookup', lookupObject: 'Lead', visible: true, isActive: true, isSystemField: false, isCustomField: true, isStandardField: false },
        ]);
        vi.mocked(EffectivePermissionService.getEffectivePermissionsCached).mockResolvedValue([
          { name: 'SITE_VISIT_CREATE', module: 'SITE_VISIT', action: 'CREATE', source: 'PROFILE', sourceName: 'Profile' },
          { name: 'LEAD_READ', module: 'LEAD', action: 'READ', source: 'PROFILE', sourceName: 'Profile' },
        ]);
        mocks.findLead.mockResolvedValueOnce(null);
        const response = await importCustomObject(`${csv.split('\n')[0]},custom_lead\n${csv.split('\n')[1]},other-lead`, 'SiteVisit', [...fields, 'custom_lead']);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', error: expect.stringContaining('inaccessible'), safeToRetry: true }] } });
        expect(mocks.findLead).toHaveBeenCalledWith({ where: { id: 'other-lead', tenantId: 'tenant-a' }, select: { id: true } });
        expect(mocks.createSiteVisit).not.toHaveBeenCalled();
      });

      it('reports assignment conflicts as row failures and database errors as HTTP 500', async () => {
        mocks.assignSiteVisit.mockRejectedValueOnce(new Error('SVC_QUEUE_NOT_CONFIGURED'));
        let response = await importCustomObject(csv, 'SiteVisit', fields);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', error: expect.stringContaining('SVC'), safeToRetry: true }] } });
        mocks.txAudit.mockRejectedValueOnce(new Error('Connection lost'));
        response = await importCustomObject(csv, 'SiteVisit', fields);
        expect(response.status).toBe(500);
        await expect(response.json()).resolves.toMatchObject({ error: 'The import failed because of a server error.' });
      });

      it('preserves the regular SiteVisit POST response', async () => {
        const app = express();
        app.use(express.json());
        app.use('/api/site-visits', siteVisitRoutes);
        const server = app.listen(0);
        servers.push(server);
        const address = server.address();
        if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
        const response = await fetch(`http://127.0.0.1:${address.port}/api/site-visits`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ leadId: 'lead-a', projectId: 'project-a', scheduledAt: '2099-01-01T10:00:00Z', notes: 'Visit' }),
        });
        expect(response.status).toBe(201);
        await expect(response.json()).resolves.toMatchObject({ success: true, data: { id: 'visit-new' } });
      });
    });

    describe('FollowUp inserts', () => {
      const fields = ['title', 'description', 'dueDate', 'leadId', 'status', 'awaitedFollowUp'];
      const csv = 'title,description,dueDate,leadId,status,awaitedFollowUp\nCall,Call client,2099-01-01T10:00:00Z,lead-a,scheduled,yes';
      beforeEach(() => {
        mocks.getObjectDefinition.mockResolvedValue({ id: 'follow-up-object', name: 'FollowUp', objectType: 'standard' });
        mocks.getAllFieldDefinitions.mockResolvedValue(fields.map((name) => ({
          name, required: false, visible: true, editable: true, isActive: true, isSystemField: false, fieldType: 'text',
        })));
        mocks.findLead.mockResolvedValue({ id: 'lead-a' });
        vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
          { name: 'FOLLOW_UP_CREATE', module: 'FOLLOW_UP', action: 'CREATE', source: 'PROFILE', sourceName: 'Profile' },
        ]);
      });

      afterEach(() => { vi.restoreAllMocks(); });

      it('uses the normal transaction, lead workflow and audit', async () => {
        const response = await importCustomObject(csv, 'FollowUp', fields);
        expect(response.status).toBe(201);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ index: 0, status: 'success', id: 'follow-up-new' }] } });
        expect(mocks.findLead).toHaveBeenCalledWith({ where: { id: 'lead-a', tenantId: 'tenant-a' }, select: { id: true } });
        expect(mocks.lockFollowUp).toHaveBeenCalled();
        expect(mocks.createFollowUp).toHaveBeenCalledWith(expect.objectContaining({
          data: expect.objectContaining({ tenantId: 'tenant-a', leadId: 'lead-a', status: 'SCHEDULED', awaitedFollowUp: true }),
        }));
        expect(mocks.promoteLead).toHaveBeenCalled();
        expect(mocks.tagFollowUp).toHaveBeenCalled();
        expect(mocks.appendLeadProcessNote).toHaveBeenCalled();
        expect(mocks.txAudit).toHaveBeenCalledWith(expect.objectContaining({
          data: expect.objectContaining({ tenantId: 'tenant-a', objectType: 'FollowUp', objectId: 'follow-up-new' }),
        }));
      });

      it('rejects denied, hidden and unsupported fields before writing', async () => {
        vi.mocked(EffectivePermissionService.getEffectivePermissionsCached).mockResolvedValueOnce([]);
        expect((await importCustomObject(csv, 'FollowUp', fields)).status).toBe(403);
        mocks.getUserFieldPermissions.mockResolvedValueOnce([{ fieldName: 'title', canEdit: false }]);
        expect((await importCustomObject(csv, 'FollowUp', fields)).status).toBe(403);
        mocks.getAllFieldDefinitions.mockResolvedValueOnce(fields.map((name) => ({
          name, visible: name !== 'title', editable: true, isActive: true, isSystemField: false,
        })));
        expect((await importCustomObject(csv, 'FollowUp', fields)).status).toBe(400);
        mocks.getAllFieldDefinitions.mockResolvedValueOnce([{ name: 'followUpNumber', visible: true, isActive: true, isSystemField: false }]);
        expect((await importCustomObject('followUpNumber\nFU-1', 'FollowUp', ['followUpNumber'])).status).toBe(400);
        expect(mocks.createFollowUp).not.toHaveBeenCalled();
      });

      it('rejects invalid values, duplicate schedules and inaccessible leads without writing', async () => {
        for (const invalid of [csv.replace('2099-01-01T10:00:00Z', 'invalid').replace('scheduled', 'completed'), csv.replace('yes', 'maybe')]) {
          const response = await importCustomObject(invalid, 'FollowUp', fields);
          await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', safeToRetry: true }] } });
        }
        mocks.findLead.mockResolvedValueOnce(null);
        let response = await importCustomObject(csv, 'FollowUp', fields);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', safeToRetry: true }] } });
        mocks.canAccessLeadId.mockResolvedValueOnce(false);
        response = await importCustomObject(csv, 'FollowUp', fields);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', safeToRetry: true }] } });
        mocks.findFollowUp.mockResolvedValueOnce({ id: 'existing' });
        response = await importCustomObject(csv, 'FollowUp', fields);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', error: expect.stringContaining('already scheduled'), safeToRetry: true }] } });
        expect(mocks.createFollowUp).not.toHaveBeenCalled();
      });

      it('checks derived Lead tenancy and assigned-user scope', async () => {
        const linkedFields = ['title', 'description', 'dueDate', 'enquiryId'];
        mocks.getAllFieldDefinitions.mockResolvedValueOnce(linkedFields.map((name) => ({
          name, visible: true, isActive: true, isSystemField: false,
        })));
        mocks.findEnquiry.mockResolvedValueOnce({ leadId: 'other-tenant-lead' });
        mocks.findLead.mockResolvedValueOnce(null);
        const linked = await importCustomObject('title,description,dueDate,enquiryId\nCall,Note,2099-01-01,enquiry-a', 'FollowUp', linkedFields);
        await expect(linked.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', safeToRetry: true }] } });
        expect(mocks.findLead).toHaveBeenCalledWith({ where: { id: 'other-tenant-lead', tenantId: 'tenant-a' }, select: { id: true } });
        mocks.getRecordScope.mockResolvedValueOnce({ type: 'OWNER', userId: 'other-user' });
        const scoped = await importCustomObject(csv, 'FollowUp', fields);
        await expect(scoped.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', error: expect.stringContaining('hierarchy'), safeToRetry: true }] } });
        expect(mocks.createFollowUp).not.toHaveBeenCalled();
      });

      it('returns HTTP 500 after an uncertain transaction failure', async () => {
        mocks.txAudit.mockRejectedValueOnce(new Error('Connection lost'));
        const response = await importCustomObject(csv, 'FollowUp', fields);
        expect(response.status).toBe(500);
        await expect(response.json()).resolves.toMatchObject({ error: 'The import failed because of a server error.' });
      });

      it('preserves the regular FollowUp POST response', async () => {
        const app = express();
        app.use(express.json());
        app.use('/api/follow-ups', followUpRoutes);
        const server = app.listen(0);
        servers.push(server);
        const address = server.address();
        if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
        const response = await fetch(`http://127.0.0.1:${address.port}/api/follow-ups`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: 'Call', description: 'Call client', dueDate: '2099-01-01T10:00:00Z', leadId: 'lead-a' }),
        });
        expect(response.status).toBe(201);
        await expect(response.json()).resolves.toMatchObject({ success: true, data: { id: 'follow-up-new' } });
      });
    });

    describe('Activity inserts', () => {
      const fields = ['type', 'subject', 'leadId'];
      const csv = 'type,subject,leadId\nTASK,Follow up,lead-a';
      beforeEach(() => {
        mocks.getObjectDefinition.mockResolvedValue({ id: 'activity-object', name: 'Activity', objectType: 'standard' });
        mocks.getFieldDefinitions.mockResolvedValue([]);
        mocks.findLead.mockResolvedValue({ id: 'lead-a' });
      });

      it('uses the normal Activity transaction and preserves lead workflow and audit', async () => {
        vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
          { name: 'ACTIVITY_CREATE', module: 'ACTIVITY', action: 'CREATE', source: 'PROFILE', sourceName: 'Profile' },
        ]);
        const response = await importCustomObject(csv, 'Activity', fields);
        expect(response.status).toBe(201);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'success', id: 'activity-new' }] } });
        expect(mocks.findLead).toHaveBeenCalledWith({ where: { id: 'lead-a', tenantId: 'tenant-a' }, select: { id: true } });
        expect(mocks.createActivity).toHaveBeenCalledWith(expect.objectContaining({
          data: expect.objectContaining({ tenantId: 'tenant-a', userId: 'import-user', type: 'TASK', leadId: 'lead-a' }),
        }));
        expect(mocks.promoteLead).toHaveBeenCalled();
        expect(mocks.appendLeadProcessNote).toHaveBeenCalled();
        expect(mocks.txAudit).toHaveBeenCalledWith(expect.objectContaining({
          data: expect.objectContaining({ objectType: 'Activity', objectId: 'activity-new', tenantId: 'tenant-a' }),
        }));
        vi.restoreAllMocks();
      });

      it('enforces permissions and does not synthesize hidden configured fields', async () => {
        const permissions = vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([]);
        expect((await importCustomObject(csv, 'Activity', fields)).status).toBe(403);
        permissions.mockResolvedValue([{ name: 'ACTIVITY_CREATE', module: 'ACTIVITY', action: 'CREATE', source: 'PROFILE', sourceName: 'Profile' }]);
        mocks.getAllFieldDefinitions.mockResolvedValueOnce([{ name: 'subject', visible: false }]);
        expect((await importCustomObject(csv, 'Activity', fields)).status).toBe(400);
        mocks.getUserFieldPermissions.mockResolvedValueOnce([{ fieldName: 'subject', canEdit: false }]);
        expect((await importCustomObject(csv, 'Activity', fields)).status).toBe(403);
        expect(mocks.createActivity).not.toHaveBeenCalled();
        vi.restoreAllMocks();
      });

      it('rejects inaccessible and cross-tenant references before writing', async () => {
        vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
          { name: 'ACTIVITY_CREATE', module: 'ACTIVITY', action: 'CREATE', source: 'PROFILE', sourceName: 'Profile' },
        ]);
        mocks.findLead.mockResolvedValueOnce(null);
        let response = await importCustomObject(csv, 'Activity', fields);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', safeToRetry: true }] } });
        mocks.canAccessLeadId.mockResolvedValueOnce(false);
        response = await importCustomObject(csv, 'Activity', fields);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', safeToRetry: true }] } });
        expect(mocks.createActivity).not.toHaveBeenCalled();
        vi.restoreAllMocks();
      });

      it('returns HTTP 500 after an uncertain Activity write', async () => {
        vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
          { name: 'ACTIVITY_CREATE', module: 'ACTIVITY', action: 'CREATE', source: 'PROFILE', sourceName: 'Profile' },
        ]);
        mocks.createActivity.mockRejectedValueOnce(new Error('Connection lost'));
        const response = await importCustomObject(csv, 'Activity', fields);
        expect(response.status).toBe(500);
        await expect(response.json()).resolves.toMatchObject({ error: 'The import failed because of a server error.' });
        expect(mocks.createActivity).toHaveBeenCalledTimes(1);
        vi.restoreAllMocks();
      });

      it('preserves the regular Activity POST response', async () => {
        vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
          { name: 'ACTIVITY_CREATE', module: 'ACTIVITY', action: 'CREATE', source: 'PROFILE', sourceName: 'Profile' },
        ]);
        const app = express();
        app.use(express.json());
        app.use('/api/activities', activityRoutes);
        const server = app.listen(0);
        servers.push(server);
        const address = server.address();
        if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
        const response = await fetch(`http://127.0.0.1:${address.port}/api/activities`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'TASK', subject: 'Call' }),
        });
        expect(response.status).toBe(201);
        await expect(response.json()).resolves.toMatchObject({ success: true, data: { id: 'activity-new', type: 'TASK' } });
        expect(mocks.txAudit).toHaveBeenCalled();
        vi.restoreAllMocks();
      });
    });

    it('creates Projects through the normal workflow and returns their IDs', async () => {
      mocks.getObjectDefinition.mockResolvedValue({ id: 'project-object' });
      mocks.getFieldDefinitions.mockResolvedValue([
        { name: 'name', required: true, isActive: true, isSystemField: false, fieldType: 'text' },
      ]);
      vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
        { name: 'PROJECT_CREATE', module: 'PROJECT', action: 'CREATE', source: 'PROFILE', sourceName: 'Profile' },
      ]);
      mocks.createProject.mockResolvedValueOnce({ id: 'project-1', latitude: null, longitude: null })
        .mockResolvedValueOnce({ id: 'project-2', latitude: null, longitude: null });
      const response = await importCustomObject('name\nFirst\nSecond', 'Project');
      expect(response.status).toBe(201);
      await expect(response.json()).resolves.toMatchObject({
        data: { rowResults: [
          { index: 0, status: 'success', id: 'project-1', action: 'CREATE' },
          { index: 1, status: 'success', id: 'project-2', action: 'CREATE' },
        ] },
      });
      expect(mocks.createProject).toHaveBeenCalledWith({ data: expect.objectContaining({ name: 'First', tenantId: 'tenant-a' }) });
      expect(mocks.createProjects).not.toHaveBeenCalled();
      expect(mocks.createAuditLog).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ tenantId: 'tenant-a', action: 'CREATE', objectType: 'Project', objectId: 'project-1' }),
      }));
      vi.restoreAllMocks();
    });

    it('checks Project permissions and validates coordinate pairs before creation', async () => {
      mocks.getObjectDefinition.mockResolvedValue({ id: 'project-object', name: 'Project', objectType: 'standard' });
      mocks.getFieldDefinitions.mockResolvedValue([
        { name: 'name', required: true, isActive: true, isSystemField: false, fieldType: 'text' },
        { name: 'latitude', required: false, isActive: true, isSystemField: false, fieldType: 'number' },
      ]);
      const permissions = vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([]);
      expect((await importCustomObject('name,latitude\nTower,12', 'Project', ['name', 'latitude'])).status).toBe(403);
      permissions.mockResolvedValue([{ name: 'PROJECT_CREATE', module: 'PROJECT', action: 'CREATE', source: 'PROFILE', sourceName: 'Profile' }]);
      const invalid = await importCustomObject('name,latitude\nTower,12', 'Project', ['name', 'latitude']);
      await expect(invalid.json()).resolves.toMatchObject({
        success: true, data: { rowResults: [{ status: 'failed', error: 'Latitude and longitude must be provided together', safeToRetry: true }] },
      });
      mocks.getUserFieldPermissions.mockResolvedValueOnce([{ fieldName: 'name', canEdit: false }]);
      expect((await importCustomObject('name\nTower', 'Project')).status).toBe(403);
      expect(mocks.createProject).not.toHaveBeenCalled();
      vi.restoreAllMocks();
    });

    it('reports saved Project warnings and returns HTTP 500 for uncertain writes', async () => {
      mocks.getObjectDefinition.mockResolvedValue({ id: 'project-object', name: 'Project', objectType: 'standard' });
      mocks.getFieldDefinitions.mockResolvedValue([
        { name: 'name', required: true, isActive: true, isSystemField: false, fieldType: 'text' },
      ]);
      vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
        { name: 'PROJECT_CREATE', module: 'PROJECT', action: 'CREATE', source: 'PROFILE', sourceName: 'Profile' },
      ]);
      vi.spyOn(projectLocation, 'resolveLocationForProjectWrite').mockResolvedValue({
        address: null, city: null, state: null, mapUrl: null, warning: 'Location could not be refreshed.',
      });
      mocks.createProject.mockResolvedValueOnce({ id: 'project-1', latitude: null, longitude: null })
        .mockRejectedValueOnce(new Error('Connection lost'));
      const response = await importCustomObject('name\nFirst\nSecond', 'Project');
      expect(response.status).toBe(500);
      await expect(response.json()).resolves.toMatchObject({
        error: 'The import failed because of a server error.',
      });
      expect(mocks.createProject).toHaveBeenCalledTimes(2);
      vi.restoreAllMocks();
    });

    it('reports invalid custom rows and imports the valid rows in the same request', async () => {
      mocks.getObjectDefinition.mockResolvedValue({ id: 'custom-object', objectType: 'custom' });
      mocks.getFieldDefinitions.mockResolvedValue([
        { name: 'name', required: true, isActive: true, isSystemField: false, fieldType: 'text' },
      ]);

      const response = await importCustomObject('name\n""\nValid row');

      expect(response.status).toBe(201);
      await expect(response.json()).resolves.toMatchObject({
        success: true,
        data: {
          errors: [{ index: 0, error: 'name is required' }],
          rowResults: [
            { index: 0, status: 'failed', error: 'name is required' },
            { index: 1, status: 'success' },
          ],
        },
      });
      expect(bulkImportRecords).toHaveBeenCalledOnce();
    });

    it('returns HTTP 500 for a custom-record database failure', async () => {
      mocks.getObjectDefinition.mockResolvedValue({ id: 'custom-object', objectType: 'custom' });
      mocks.getFieldDefinitions.mockResolvedValue([
        { name: 'name', required: true, isActive: true, isSystemField: false, fieldType: 'text' },
      ]);
      const failure = new Error('Database connection lost.');
      mocks.bulkImportRecords.mockRejectedValueOnce(failure);
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});

      const response = await importCustomObject('name\nValid');

      expect(response.status).toBe(500);
      await expect(response.json()).resolves.toMatchObject({
        error: 'The import failed because of a server error.',
        details: { jobId: null },
      });
      expect(log).toHaveBeenCalledWith(expect.stringContaining('not-created'), failure);
      log.mockRestore();
    });

    it('converts custom fields and reports invalid rows using their original indexes', async () => {
      mocks.getObjectDefinition.mockResolvedValue({ id: 'custom-object', name: 'CustomObject', objectType: 'custom' });
      mocks.getFieldDefinitions.mockResolvedValue([
        { name: 'active', label: 'Active', fieldType: 'boolean' },
        { name: 'amount', label: 'Amount', fieldType: 'currency' },
        { name: 'tags', label: 'Tags', fieldType: 'multiPicklist', picklistValues: [{ value: 'A' }, { value: 'B' }] },
        { name: 'date', label: 'Date', fieldType: 'date' },
      ].map((field) => ({ ...field, required: false, isActive: true, isSystemField: false })));
      const response = await importCustomObject(
        'active,amount,tags,date\nmaybe,1,A,2030-01-01\nyes,12.5,A;B,2030-01-02',
        'CustomObject', ['active', 'amount', 'tags', 'date'],
      );
      expect(response.status).toBe(201);
      expect(bulkImportRecords).toHaveBeenCalledWith('tenant-a', 'CustomObject', [
        { active: true, amount: 12.5, tags: ['A', 'B'], date: '2030-01-02' },
      ], 'import-user');
      await expect(response.json()).resolves.toMatchObject({
        data: { rowResults: [
          { index: 0, status: 'failed', safeToRetry: true },
          { index: 1, status: 'success', id: 'custom-record' },
        ] },
      });
    });

    it('rejects custom inserts without create or field edit permission', async () => {
      mocks.getObjectDefinition.mockResolvedValue({ id: 'custom-object', name: 'CustomObject', objectType: 'custom' });
      mocks.getFieldDefinitions.mockResolvedValue([{ name: 'name', required: false, isActive: true, isSystemField: false, fieldType: 'text' }]);
      mocks.getUserObjectPermissions.mockResolvedValueOnce({ canCreate: false, modifyAll: false });
      expect((await importCustomObject('name\nExample')).status).toBe(403);
      mocks.getUserFieldPermissions.mockResolvedValueOnce([{ fieldName: 'name', canEdit: false }]);
      expect((await importCustomObject('name\nExample')).status).toBe(403);
      expect(bulkImportRecords).not.toHaveBeenCalled();
    });

    it('does not apply an owner default during custom imports', async () => {
      mocks.getObjectDefinition.mockResolvedValue({ id: 'custom-object', name: 'CustomObject', objectType: 'custom' });
      mocks.getFieldDefinitions.mockResolvedValue([
        { name: 'name', required: false, isActive: true, isSystemField: false, fieldType: 'text' },
        { name: 'ownerId', defaultValue: 'other-user', required: false, isActive: true, isSystemField: true, fieldType: 'text' },
      ]);
      const response = await importCustomObject('name\nExample');
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toMatchObject({ notProcessed: true, error: 'Assign record owners through the normal owner action.' });
      expect(bulkImportRecords).not.toHaveBeenCalled();
    });

    it('imports only custom relationships that resolve in the authenticated tenant', async () => {
      mocks.getObjectDefinition.mockImplementation(async (_tenant: string, name: string) => name === 'ParentObject'
        ? { id: 'parent-object', name: 'ParentObject', objectType: 'custom', isActive: true }
        : { id: 'custom-object', name: 'CustomObject', objectType: 'custom' });
      mocks.getFieldDefinitions.mockResolvedValue([
        { name: 'parent', label: 'Parent', fieldType: 'relationship', lookupObject: 'ParentObject', required: false, isActive: true, isSystemField: false },
      ]);
      mocks.getUserObjectPermissions.mockResolvedValue({ canCreate: true, canRead: true, modifyAll: false, viewAll: false });
      mocks.getRecord.mockImplementation(async (tenant: string, object: string, id: string) =>
        tenant === 'tenant-a' && object === 'ParentObject' && id === 'parent-ok'
          ? { id, ownerId: 'import-user', isActive: true } : null);
      const response = await importCustomObject('parent\nparent-ok\nother-tenant-id', 'CustomObject', ['parent']);
      expect(response.status).toBe(201);
      expect(mocks.getRecord).toHaveBeenCalledWith('tenant-a', 'ParentObject', 'other-tenant-id');
      expect(bulkImportRecords).toHaveBeenCalledWith('tenant-a', 'CustomObject', [{ parent: 'parent-ok' }], 'import-user');
      await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [
        { index: 0, status: 'success' },
        { index: 1, status: 'failed', error: 'Parent: related record was not found or is inaccessible.' },
      ] } });
    });

    describe('POST /api/data/update custom objects', () => {
      it('updates only an accessible custom record using its ID', async () => {
        mocks.getObjectDefinition.mockResolvedValue({ id: 'custom-object', name: 'CustomObject', objectType: 'custom' });
        mocks.getFieldDefinitions.mockResolvedValue([{ name: 'name', required: false, isActive: true, isSystemField: false, fieldType: 'text' }]);
        mocks.getRecord
          .mockResolvedValueOnce({ id: 'custom-record', ownerId: 'import-user', isActive: true })
          .mockResolvedValueOnce({ id: 'other-record', ownerId: 'other-user', isActive: true });
        const response = await updateLeads('id,name\ncustom-record,New name\nother-record,Denied', ['id', 'name'], 'CustomObject');
        expect(response.status).toBe(200);
        await expect(response.json()).resolves.toMatchObject({
          data: { rowResults: [
            { index: 0, status: 'success', id: 'custom-record', action: 'UPDATE' },
            { index: 1, status: 'failed', error: 'You do not have access to update this record.' },
          ] },
        });
        expect(mocks.updateRecord).toHaveBeenCalledWith('tenant-a', 'CustomObject', 'custom-record', { name: 'New name' }, 'import-user');
        expect(mocks.updateRecord).toHaveBeenCalledTimes(1);
      });

      it('clears mapped optional fields, converts values, and rejects required blanks', async () => {
        mocks.getObjectDefinition.mockResolvedValue({ id: 'custom-object', name: 'CustomObject', objectType: 'custom' });
        mocks.getFieldDefinitions.mockResolvedValue([
          { name: 'name', label: 'Name', fieldType: 'text', required: true },
          { name: 'notes', label: 'Notes', fieldType: 'text', required: false },
          { name: 'active', label: 'Active', fieldType: 'boolean', required: false },
          { name: 'tags', label: 'Tags', fieldType: 'multiPicklist', required: false, picklistValues: [{ value: 'A' }, { value: 'B' }] },
        ].map((field) => ({ ...field, isActive: true, isSystemField: false })));
        const response = await updateLeads(
          'id,name,notes,active,tags\ncustom-record,New,,no,A;B\ncustom-record,,Note,yes,A',
          ['id', 'name', 'notes', 'active', 'tags'], 'CustomObject',
        );
        expect(response.status).toBe(200);
        expect(mocks.updateRecord).toHaveBeenCalledWith('tenant-a', 'CustomObject', 'custom-record',
          { name: 'New', notes: null, active: false, tags: ['A', 'B'] }, 'import-user');
        expect(mocks.updateRecord).toHaveBeenCalledTimes(1);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [
          { index: 0, status: 'success' },
          { index: 1, status: 'failed', error: 'Name is required', safeToRetry: true },
        ] } });
      });

      it('rejects short rows and duplicate CSV headers before clearing any values', async () => {
        mocks.getObjectDefinition.mockResolvedValue({ id: 'custom-object', name: 'CustomObject', objectType: 'custom' });
        mocks.getFieldDefinitions.mockResolvedValue([{ name: 'name', label: 'Name', fieldType: 'text', required: false, isActive: true, isSystemField: false }]);
        const short = await updateLeads('id,name\ncustom-record', ['id', 'name'], 'CustomObject');
        expect(short.status).toBe(400);
        await expect(short.json()).resolves.toMatchObject({ success: false, notProcessed: true });
        const duplicate = await updateLeads('id,name,name\ncustom-record,New,', ['id', 'name'], 'CustomObject');
        await expect(duplicate.json()).resolves.toMatchObject({ success: false, error: 'CSV column names must be unique.', notProcessed: true });
        expect(mocks.updateRecord).not.toHaveBeenCalled();
      });

      it('does not allow bulk updates to change record ownership', async () => {
        mocks.getObjectDefinition.mockResolvedValue({ id: 'custom-object', name: 'CustomObject', objectType: 'custom' });
        mocks.getFieldDefinitions.mockResolvedValue([{ name: 'ownerId', fieldType: 'text', required: false, isActive: true, isSystemField: false }]);
        const response = await updateLeads('id,ownerId\ncustom-record,another-user', ['id', 'ownerId'], 'CustomObject');
        expect(response.status).toBe(400);
        await expect(response.json()).resolves.toMatchObject({ error: 'Assign record owners through the normal owner action.', notProcessed: true });
        expect(mocks.updateRecord).not.toHaveBeenCalled();
      });

      it('rejects invalid picklists and unconfigured relationships', async () => {
        mocks.getObjectDefinition.mockResolvedValue({ id: 'custom-object', name: 'CustomObject', objectType: 'custom' });
        mocks.getFieldDefinitions.mockResolvedValue([
          { name: 'tags', label: 'Tags', fieldType: 'multiPicklist', picklistValues: [{ value: 'A' }] },
          { name: 'parent', label: 'Parent', fieldType: 'lookup' },
        ].map((field) => ({ ...field, required: false, isActive: true, isSystemField: false })));
        const invalid = await updateLeads('id,tags\ncustom-record,A;B', ['id', 'tags'], 'CustomObject');
        await expect(invalid.json()).resolves.toMatchObject({ success: false, error: 'Tags: Select a configured picklist value.' });
        const lookup = await updateLeads('id,parent\ncustom-record,other-tenant-id', ['id', 'parent'], 'CustomObject');
        await expect(lookup.json()).resolves.toMatchObject({ success: false, error: 'Parent: related object is not configured.' });
        expect(mocks.updateRecord).not.toHaveBeenCalled();
      });

      it('accepts exported JSON arrays for custom multi-picklists', async () => {
        mocks.getObjectDefinition.mockResolvedValue({ id: 'custom-object', name: 'CustomObject', objectType: 'custom' });
        mocks.getFieldDefinitions.mockResolvedValue([
          { name: 'tags', label: 'Tags', fieldType: 'multiPicklist', picklistValues: [{ value: 'A' }, { value: 'B' }], required: false, isActive: true, isSystemField: false },
        ]);
        const response = await updateLeads('id,tags\ncustom-record,"[""A"",""B""]"', ['id', 'tags'], 'CustomObject');
        expect(response.status).toBe(200);
        expect(mocks.updateRecord).toHaveBeenCalledWith('tenant-a', 'CustomObject', 'custom-record', { tags: ['A', 'B'] }, 'import-user');
      });

      it('validates custom relationships against accessible records in the tenant', async () => {
        mocks.getObjectDefinition.mockImplementation(async (_tenant: string, name: string) => name === 'ParentObject'
          ? { id: 'parent-object', name: 'ParentObject', objectType: 'custom', isActive: true }
          : { id: 'custom-object', name: 'CustomObject', objectType: 'custom' });
        mocks.getFieldDefinitions.mockResolvedValue([
          { name: 'parent', label: 'Parent', fieldType: 'lookup', lookupObject: 'ParentObject', required: false, isActive: true, isSystemField: false },
        ]);
        mocks.getUserObjectPermissions.mockResolvedValue({ canUpdate: true, canRead: true, modifyAll: false, viewAll: false });
        mocks.getRecord.mockImplementation(async (_tenant: string, object: string, id: string) =>
          object === 'CustomObject' ? { id, ownerId: 'import-user', isActive: true }
            : id === 'parent-ok' ? { id, ownerId: 'import-user', isActive: true }
              : { id, ownerId: 'other-user', isActive: true });
        const response = await updateLeads('id,parent\ncustom-record,parent-ok\ncustom-record,parent-denied',
          ['id', 'parent'], 'CustomObject');
        expect(response.status).toBe(200);
        expect(mocks.getRecord).toHaveBeenCalledWith('tenant-a', 'ParentObject', 'parent-ok');
        expect(mocks.updateRecord).toHaveBeenCalledTimes(1);
        expect(mocks.updateRecord).toHaveBeenCalledWith('tenant-a', 'CustomObject', 'custom-record', { parent: 'parent-ok' }, 'import-user');
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [
          { index: 0, status: 'success' },
          { index: 1, status: 'failed', error: 'Parent: related record was not found or is inaccessible.' },
        ] } });
      });

      it('resolves standard Lead relationships only within the tenant and record scope', async () => {
        mocks.getObjectDefinition.mockImplementation(async (_tenant: string, name: string) => name === 'Lead'
          ? { id: 'lead-object', name: 'Lead', objectType: 'standard', isActive: true }
          : { id: 'custom-object', name: 'CustomObject', objectType: 'custom' });
        mocks.getFieldDefinitions.mockResolvedValue([
          { name: 'lead', label: 'Lead', fieldType: 'lookup', lookupObject: 'Lead', required: false, isActive: true, isSystemField: false },
        ]);
        vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
          { name: 'LEAD_READ', module: 'LEAD', action: 'READ', source: 'PROFILE', sourceName: 'Profile' },
        ]);
        mocks.getReportRecordAccessClause.mockResolvedValue({ ownerId: { in: ['import-user'] } });
        mocks.findLead.mockResolvedValueOnce({ id: 'lead-ok' }).mockResolvedValueOnce(null);
        const response = await updateLeads('id,lead\ncustom-record,lead-ok\ncustom-record,other-tenant-lead',
          ['id', 'lead'], 'CustomObject');
        expect(response.status).toBe(200);
        expect(mocks.findLead).toHaveBeenCalledWith({
          where: { id: 'lead-ok', tenantId: 'tenant-a', AND: [{ ownerId: { in: ['import-user'] } }] },
          select: { id: true },
        });
        expect(mocks.findLead).toHaveBeenCalledWith({
          where: { id: 'other-tenant-lead', tenantId: 'tenant-a', AND: [{ ownerId: { in: ['import-user'] } }] },
          select: { id: true },
        });
        expect(mocks.updateRecord).toHaveBeenCalledTimes(1);
        await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [
          { status: 'success' },
          { status: 'failed', error: 'Lead: related record was not found or is inaccessible.' },
        ] } });
        vi.restoreAllMocks();
      });

      it.each([
        ['Booking', 'BOOKING_READ', mocks.findBooking],
        ['Receipt', 'RECEIPT_READ', mocks.findReceipt],
        ['Quotation', 'QUOTATION_READ', mocks.findQuotation],
      ])('resolves %s relationships for custom inserts and updates within access scope', async (target, permission, findTarget) => {
        mocks.getObjectDefinition.mockImplementation(async (_tenant: string, name: string) => name === target
          ? { id: 'target-object', name: target, objectType: 'standard', isActive: true }
          : { id: 'custom-object', name: 'CustomObject', objectType: 'custom' });
        mocks.getFieldDefinitions.mockResolvedValue([
          { name: 'related', label: 'Related', fieldType: 'lookup', lookupObject: target, required: false, isActive: true, isSystemField: false },
        ]);
        mocks.getUserObjectPermissions.mockResolvedValue({ canCreate: true, canUpdate: true, canRead: true, viewAll: true });
        mocks.getRecord.mockResolvedValue({ id: 'custom-record', ownerId: 'import-user', isActive: true });
        vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
          { name: permission, module: target.toUpperCase(), action: 'READ', source: 'PROFILE', sourceName: 'Profile' },
        ]);
        mocks.getReportRecordAccessClause.mockResolvedValue({ ownerScope: 'allowed' });
        findTarget.mockImplementation(async ({ where }) => where.id === 'accessible' ? { id: 'accessible' } : null);

        const inserted = await importCustomObject('related\naccessible\ninaccessible', 'CustomObject', ['related']);
        expect(inserted.status).toBe(201);
        await expect(inserted.json()).resolves.toMatchObject({ data: { rowResults: [
          { status: 'success' }, { status: 'failed', error: 'Related: related record was not found or is inaccessible.' },
        ] } });
        expect(bulkImportRecords).toHaveBeenCalledWith('tenant-a', 'CustomObject', [{ related: 'accessible' }], 'import-user');
        const updated = await updateLeads('id,related\ncustom-record,accessible', ['id', 'related'], 'CustomObject');
        expect(updated.status).toBe(200);
        expect(mocks.updateRecord).toHaveBeenCalledWith('tenant-a', 'CustomObject', 'custom-record', { related: 'accessible' }, 'import-user');
        expect(findTarget).toHaveBeenCalledWith({
          where: { id: 'accessible', tenantId: 'tenant-a', AND: [{ ownerScope: 'allowed' }] },
          select: { id: true },
        });

        vi.mocked(EffectivePermissionService.getEffectivePermissionsCached).mockResolvedValue([]);
        const denied = await updateLeads('id,related\ncustom-record,accessible', ['id', 'related'], 'CustomObject');
        await expect(denied.json()).resolves.toMatchObject({ error: 'Related: related object is unavailable or not supported.' });
        expect(mocks.updateRecord).toHaveBeenCalledTimes(1);
        vi.restoreAllMocks();
      });

      it('rejects standard references without object read permission or a supported access policy', async () => {
        mocks.getObjectDefinition.mockImplementation(async (_tenant: string, name: string) =>
          name === 'Lead' || name === 'Unsupported'
            ? { id: 'target-object', name, objectType: 'standard', isActive: true }
            : { id: 'custom-object', name: 'CustomObject', objectType: 'custom' });
        mocks.getFieldDefinitions.mockResolvedValue([
          { name: 'lead', label: 'Lead', fieldType: 'lookup', lookupObject: 'Lead', required: false, isActive: true, isSystemField: false },
          { name: 'unsupported', label: 'Unsupported', fieldType: 'lookup', lookupObject: 'Unsupported', required: false, isActive: true, isSystemField: false },
        ]);
        vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([]);
        const denied = await updateLeads('id,lead\ncustom-record,lead-a', ['id', 'lead'], 'CustomObject');
        await expect(denied.json()).resolves.toMatchObject({ error: 'Lead: related object is unavailable or not supported.' });
        const unsupported = await updateLeads('id,unsupported\ncustom-record,target-a', ['id', 'unsupported'], 'CustomObject');
        await expect(unsupported.json()).resolves.toMatchObject({ error: 'Unsupported: related object is unavailable or not supported.' });
        expect(mocks.findLead).not.toHaveBeenCalled();
        expect(mocks.updateRecord).not.toHaveBeenCalled();
        vi.restoreAllMocks();
      });

      describe('POST /api/data/update projects', () => {
        beforeEach(() => {
          vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
            { name: 'PROJECT_UPDATE', module: 'PROJECT', action: 'UPDATE', source: 'PROFILE', sourceName: 'Admin' },
          ]);
          mocks.getObjectDefinition.mockResolvedValue({ id: 'project-object', name: 'Project', objectType: 'standard' });
          mocks.getFieldDefinitions.mockResolvedValue(['name', 'totalUnits', 'latitude', 'longitude'].map((name) => ({
            name, isActive: true, isSystemField: false,
          })));
          mocks.findProject.mockResolvedValue({ id: 'project-a', latitude: null, longitude: null });
          mocks.updateProject.mockResolvedValue({ id: 'project-a', latitude: null, longitude: null });
        });

        describe('POST /api/data/update units', () => {
          beforeEach(() => {
            vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
              { name: 'UNIT_UPDATE', module: 'UNIT', action: 'UPDATE', source: 'PROFILE', sourceName: 'Admin' },
            ]);
            mocks.getObjectDefinition.mockResolvedValue({ id: 'unit-object', name: 'Unit', objectType: 'standard' });
            mocks.getFieldDefinitions.mockResolvedValue(['Unit_Price__c', 'Status__c'].map((name) => ({
              name, isActive: true, isSystemField: false,
            })));
            mocks.findUnit.mockResolvedValue({
              id: 'unit-a', tenantId: 'tenant-a', projectId: 'project-a', number: '101',
              status: 'AVAILABLE', price: 100, customFields: {}, type: 'Flat',
            });
            mocks.findProject.mockResolvedValue({ id: 'project-a', name: 'Tower' });
            mocks.updateUnit.mockResolvedValue({ id: 'unit-a', price: 150, type: 'Flat', bookings: [] });
          });
          afterEach(() => { vi.restoreAllMocks(); });

          it('updates Salesforce-mapped fields through the normal tenant-scoped Unit update', async () => {
            const response = await updateLeads('id,Unit_Price__c\nunit-a,150', ['id', 'Unit_Price__c'], 'Unit');
            expect(response.status).toBe(200);
            await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [
              { index: 0, status: 'success', id: 'unit-a', action: 'UPDATE' },
            ] } });
            expect(mocks.findUnit).toHaveBeenCalledWith({ where: { id: 'unit-a', tenantId: 'tenant-a' } });
            expect(mocks.updateUnit).toHaveBeenCalledWith(expect.objectContaining({
              where: { id: 'unit-a' },
              data: expect.objectContaining({ price: 150, updatedById: 'import-user' }),
            }));
            expect(mocks.createAuditLog).toHaveBeenCalledWith(expect.objectContaining({
              data: expect.objectContaining({ tenantId: 'tenant-a', action: 'UPDATE', objectType: 'Unit', objectId: 'unit-a' }),
            }));
          });

          describe('POST /api/data/update users', () => {
            beforeEach(() => {
              vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
                { name: 'USER_UPDATE', module: 'USER', action: 'UPDATE', source: 'PROFILE', sourceName: 'Admin' },
              ]);
              mocks.getObjectDefinition.mockResolvedValue({ id: 'user-object', name: 'User', objectType: 'standard' });
              mocks.getFieldDefinitions.mockResolvedValue([
                { name: 'firstName', isActive: true, isSystemField: false },
                { name: 'isActive', isActive: true, isSystemField: true },
              ]);
              mocks.findUser.mockResolvedValue({ id: 'user-a', tenantId: 'tenant-a', email: 'old@example.com', phone: '+14155550123' });
              mocks.findTenant.mockResolvedValue({ country: 'US' });
              mocks.updateUser.mockResolvedValue({ id: 'user-a', firstName: 'New' });
            });
            afterEach(() => { vi.restoreAllMocks(); });

            it('updates users in scope and rejects users outside the reporting hierarchy', async () => {
              mocks.getRecordScope.mockResolvedValue({ type: 'TEAM', userIds: ['user-a'] });
              const response = await updateLeads('id,firstName\nuser-a,New\nuser-b,Denied', ['id', 'firstName'], 'User');
              await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [
                { index: 0, status: 'success', id: 'user-a', action: 'UPDATE' },
                { index: 1, status: 'failed', error: 'User not found.', safeToRetry: true },
              ] } });
              expect(mocks.findUser).toHaveBeenCalledWith({ where: { id: 'user-a', tenantId: 'tenant-a' } });
              expect(mocks.updateUser).toHaveBeenCalledWith(expect.objectContaining({
                where: { id: 'user-a' }, data: expect.objectContaining({ firstName: 'New' }),
              }));
              expect(mocks.updateUser).toHaveBeenCalledTimes(1);
            });

            describe('POST /api/data/update follow-ups', () => {
              beforeEach(() => {
                vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
                  { name: 'FOLLOW_UP_UPDATE', module: 'FOLLOW_UP', action: 'UPDATE', source: 'PROFILE', sourceName: 'Admin' },
                ]);
                mocks.getObjectDefinition.mockResolvedValue({ id: 'follow-up-object', name: 'FollowUp', objectType: 'standard' });
                mocks.getFieldDefinitions.mockResolvedValue(['title', 'status', 'awaitedFollowUp', 'dueDate'].map((name) => ({
                  name, isActive: true, isSystemField: false,
                })));
                mocks.findFollowUp.mockResolvedValue({
                  id: 'follow-up-a', tenantId: 'tenant-a', ownerId: 'import-user',
                  leadId: null, enquiryId: null, bookingId: null, status: 'SCHEDULED',
                  isCompleted: false, dueDate: new Date('2030-01-01T00:00:00Z'),
                });
                mocks.updateFollowUp.mockResolvedValue({ id: 'follow-up-a', leadId: null, title: 'Call', isCompleted: true });
              });
              afterEach(() => { vi.restoreAllMocks(); });

              it('updates status and booleans using the normal follow-up workflow', async () => {
                const response = await updateLeads('id,status,awaitedFollowUp\nfollow-up-a,completed,yes', ['id', 'status', 'awaitedFollowUp'], 'FollowUp');
                await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [
                  { index: 0, status: 'success', id: 'follow-up-a', action: 'UPDATE' },
                ] } });
                expect(mocks.findFollowUp).toHaveBeenCalledWith({ where: { id: 'follow-up-a', tenantId: 'tenant-a' } });
                expect(mocks.updateFollowUp).toHaveBeenCalledWith(expect.objectContaining({
                  data: expect.objectContaining({ status: 'COMPLETED', awaitedFollowUp: true, isCompleted: true }),
                }));
              });

              describe('POST /api/data/update site visits', () => {
                beforeEach(() => {
                  vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
                    { name: 'SITE_VISIT_UPDATE', module: 'SITE_VISIT', action: 'UPDATE', source: 'PROFILE', sourceName: 'Admin' },
                  ]);
                  mocks.getObjectDefinition.mockResolvedValue({ id: 'visit-object', name: 'SiteVisit', objectType: 'standard' });
                  mocks.getFieldDefinitions.mockResolvedValue(['notes', 'status', 'rating'].map((name) => ({
                    name, isActive: true, isSystemField: false,
                  })));
                  mocks.findSiteVisit.mockResolvedValue({
                    id: 'visit-a', tenantId: 'tenant-a', leadId: 'lead-a', status: 'SCHEDULED',
                    projectId: 'project-a', scheduledAt: new Date('2030-01-01T00:00:00Z'),
                  });
                  mocks.updateSiteVisit.mockResolvedValue({
                    id: 'visit-a', leadId: 'lead-a', status: 'SCHEDULED', notes: 'Updated', siteVisitNumber: 'SV-1',
                  });
                  mocks.getSiteVisit.mockResolvedValue({ id: 'visit-a', status: 'SCHEDULED', notes: 'Updated' });
                });
                afterEach(() => { vi.restoreAllMocks(); });

                it('updates visits with normal access checks and lead activity logging', async () => {
                  const response = await updateLeads('id,notes,rating\nvisit-a,Updated,4', ['id', 'notes', 'rating'], 'SiteVisit');
                  await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [
                    { index: 0, status: 'success', id: 'visit-a', action: 'UPDATE' },
                  ] } });
                  expect(mocks.findSiteVisit).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'visit-a', tenantId: 'tenant-a' } }));
                  expect(mocks.updateSiteVisit).toHaveBeenCalledWith(expect.objectContaining({
                    where: { id: 'visit-a' }, data: expect.objectContaining({ notes: 'Updated', rating: 4 }),
                  }));
                  expect(mocks.appendLeadProcessNote).toHaveBeenCalled();
                });

                describe('POST /api/data/update activities', () => {
                  beforeEach(() => {
                    vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
                      { name: 'ACTIVITY_UPDATE', module: 'ACTIVITY', action: 'UPDATE', source: 'PROFILE', sourceName: 'Admin' },
                    ]);
                    mocks.getObjectDefinition.mockResolvedValue({ id: 'activity-object', name: 'Activity', objectType: 'standard' });
                    mocks.getFieldDefinitions.mockResolvedValue([]);
                    mocks.findActivity.mockResolvedValue({
                      id: 'activity-a', tenantId: 'tenant-a', userId: 'import-user', leadId: null,
                      type: 'TASK', subject: 'Old subject', status: 'PLANNED', startAt: null, endAt: null,
                    });
                    mocks.updateActivity.mockResolvedValue({
                      id: 'activity-a', type: 'TASK', subject: 'New subject', status: 'PLANNED',
                      startAt: null, endAt: null, user: null, assignedTo: null, lead: null,
                    });
                  });
                  afterEach(() => { vi.restoreAllMocks(); });

                  it('updates activity fields despite empty metadata and writes the normal audit record', async () => {
                    const response = await updateLeads('id,subject,status\nactivity-a,New subject,IN_PROGRESS', ['id', 'subject', 'status'], 'Activity');
                    await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [
                      { index: 0, status: 'success', id: 'activity-a', action: 'UPDATE' },
                    ] } });
                    expect(mocks.findActivity).toHaveBeenCalledWith({ where: { id: 'activity-a', tenantId: 'tenant-a' } });
                    expect(mocks.updateActivity).toHaveBeenCalledWith(expect.objectContaining({
                      where: { id: 'activity-a' },
                      data: expect.objectContaining({ subject: 'New subject', status: 'IN_PROGRESS' }),
                    }));
                    expect(mocks.appendLeadProcessNote).not.toHaveBeenCalled();
                  });

                  it('enforces activity record access and calendar constraints', async () => {
                    mocks.canAccessActivity.mockResolvedValueOnce(false);
                    const denied = await updateLeads('id,subject\nactivity-a,Denied', ['id', 'subject'], 'Activity');
                    await expect(denied.json()).resolves.toMatchObject({ data: { rowResults: [
                      { status: 'failed', error: 'You do not have access to this activity', safeToRetry: true },
                    ] } });
                    const invalidCalendar = await updateLeads('id,startAt\nactivity-a,2030-01-01T10:00:00Z', ['id', 'startAt'], 'Activity');
                    await expect(invalidCalendar.json()).resolves.toMatchObject({ data: { rowResults: [
                      { status: 'failed', error: 'Both start and end date/time are required for calendar activities', safeToRetry: true },
                    ] } });
                    expect(mocks.updateActivity).not.toHaveBeenCalled();
                  });

                  it('maps supported Salesforce Task fields to TASK activities only', async () => {
                    vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
                      { name: 'TASK_UPDATE', module: 'TASK', action: 'UPDATE', source: 'PROFILE', sourceName: 'Admin' },
                      { name: 'ACTIVITY_UPDATE', module: 'ACTIVITY', action: 'UPDATE', source: 'PROFILE', sourceName: 'Admin' },
                    ]);
                    mocks.getObjectDefinition.mockResolvedValue({ id: 'task-object', name: 'Task', objectType: 'standard' });
                    mocks.getAllFieldDefinitions.mockResolvedValue(['sf_Subject', 'sf_Status'].map((name) => ({
                      name, isActive: true, isSystemField: false,
                    })));
                    const response = await updateLeads('id,sf_Subject,sf_Status\ntask-a,New task,Completed', ['id', 'sf_Subject', 'sf_Status'], 'Task');
                    await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [
                      { index: 0, status: 'success', id: 'activity-a', action: 'UPDATE' },
                    ] } });
                    expect(mocks.findActivity).toHaveBeenCalledWith({
                      where: { id: 'task-a', tenantId: 'tenant-a', type: 'TASK' },
                    });
                    expect(mocks.updateActivity).toHaveBeenCalledWith(expect.objectContaining({
                      where: { id: 'task-a', tenantId: 'tenant-a', type: 'TASK' },
                      data: expect.objectContaining({ subject: 'New task', status: 'COMPLETED' }),
                    }));
                  });

                  it('rejects Salesforce Task fields without persistent backing', async () => {
                    vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
                      { name: 'TASK_UPDATE', module: 'TASK', action: 'UPDATE', source: 'PROFILE', sourceName: 'Admin' },
                      { name: 'ACTIVITY_UPDATE', module: 'ACTIVITY', action: 'UPDATE', source: 'PROFILE', sourceName: 'Admin' },
                    ]);
                    mocks.getObjectDefinition.mockResolvedValue({ id: 'task-object', name: 'Task', objectType: 'standard' });
                    const response = await updateLeads('id,sf_IsRecurrence\n task-a,true', ['id', 'sf_IsRecurrence'], 'Task');
                    await expect(response.json()).resolves.toMatchObject({
                      success: false,
                      notProcessed: true,
                      error: 'Fields not supported for Task updates: sf_IsRecurrence',
                    });
                    expect(mocks.findActivity).not.toHaveBeenCalled();
                  });

                  it('updates Task relationships atomically and refuses missing migrations and ambiguous IDs', async () => {
                    vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue(
                      ['TASK_UPDATE', 'ACTIVITY_UPDATE', 'PROJECT_READ', 'UNIT_READ', 'SITE_VISIT_READ'].map((name) => ({
                        name, module: 'TEST', action: 'READ', source: 'PROFILE' as const, sourceName: 'Admin',
                      })),
                    );
                    mocks.getObjectDefinition.mockImplementation(async (_tenant: string, name: string) => ({
                      id: `${name}-object`, name, objectType: 'standard', isActive: true,
                    }));
                    mocks.getAllFieldDefinitions.mockResolvedValue([{ name: 'sf_WhatId', isActive: true, isSystemField: false }]);
                    mocks.findProject.mockResolvedValue({ id: 'related-a' });
                    mocks.findSiteVisit.mockResolvedValue(null);
                    mocks.findUnit.mockResolvedValue(null);
                    mocks.queryRaw.mockResolvedValue([{ available: false }]);
                    const csv = 'id,sf_WhatId\ntask-a,related-a';
                    let response = await updateLeads(csv, ['id', 'sf_WhatId'], 'Task');
                    await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', error: expect.stringContaining('migration'), safeToRetry: true }] } });
                    expect(mocks.updateActivity).not.toHaveBeenCalled();
                    mocks.queryRaw.mockResolvedValue([{ available: true }]);
                    response = await updateLeads(csv, ['id', 'sf_WhatId'], 'Task');
                    await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'success', action: 'UPDATE' }] } });
                    expect(mocks.updateActivity).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ siteVisitId: null }) }));
                    expect(mocks.deleteTaskLinks).toHaveBeenCalledWith({ where: { activityId: 'task-a', tenantId: 'tenant-a' } });
                    expect(mocks.createTaskLink).toHaveBeenCalledWith({ data: {
                      activityId: 'task-a', tenantId: 'tenant-a', projectId: 'related-a', unitId: null,
                    } });
                    mocks.findUnit.mockResolvedValue({ id: 'related-a' });
                    mocks.updateActivity.mockClear();
                    response = await updateLeads(csv, ['id', 'sf_WhatId'], 'Task');
                    await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', error: expect.stringContaining('Related To') }] } });
                    expect(mocks.updateActivity).not.toHaveBeenCalled();
                  });

                  it('updates a Task to a Site Visit and removes its previous Project link', async () => {
                    vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue(
                      ['TASK_UPDATE', 'ACTIVITY_UPDATE', 'PROJECT_READ', 'UNIT_READ', 'SITE_VISIT_READ'].map((name) => ({
                        name, module: 'TEST', action: 'READ', source: 'PROFILE' as const, sourceName: 'Admin',
                      })),
                    );
                    mocks.getObjectDefinition.mockImplementation(async (_tenant: string, name: string) => ({
                      id: `${name}-object`, name, objectType: 'standard', isActive: true,
                    }));
                    mocks.getAllFieldDefinitions.mockResolvedValue([{ name: 'sf_WhatId', isActive: true, isSystemField: false }]);
                    mocks.findProject.mockResolvedValue(null);
                    mocks.findUnit.mockResolvedValue(null);
                    mocks.findSiteVisit.mockResolvedValue({ id: 'visit-a' });
                    mocks.findTaskLink.mockResolvedValue({ activityId: 'task-a', tenantId: 'tenant-a', projectId: 'project-a', unitId: null });
                    mocks.queryRaw.mockResolvedValue([{ available: true }]);
                    const response = await updateLeads('id,sf_WhatId\ntask-a,visit-a', ['id', 'sf_WhatId'], 'Task');
                    await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'success' }] } });
                    expect(mocks.updateActivity).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ siteVisitId: 'visit-a' }) }));
                    expect(mocks.deleteTaskLinks).toHaveBeenCalled();
                    expect(mocks.createTaskLink).not.toHaveBeenCalled();
                    expect(mocks.txAudit).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
                      oldValues: expect.objectContaining({ taskLink: expect.objectContaining({ projectId: 'project-a' }) }),
                    }) }));
                  });

                  it('rejects Task updates without Activity permission or Task owner access', async () => {
                    vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
                      { name: 'TASK_UPDATE', module: 'TASK', action: 'UPDATE', source: 'PROFILE', sourceName: 'Admin' },
                    ]);
                    let response = await updateLeads('id,sf_Subject\ntask-a,New', ['id', 'sf_Subject'], 'Task');
                    expect(response.status).toBe(403);
                    vi.mocked(EffectivePermissionService.getEffectivePermissionsCached).mockResolvedValue([
                      { name: 'TASK_UPDATE', module: 'TASK', action: 'UPDATE', source: 'PROFILE', sourceName: 'Admin' },
                      { name: 'ACTIVITY_UPDATE', module: 'ACTIVITY', action: 'UPDATE', source: 'PROFILE', sourceName: 'Admin' },
                    ]);
                    mocks.getObjectDefinition.mockResolvedValue({ id: 'task-object', name: 'Task', objectType: 'standard' });
                    mocks.getAllFieldDefinitions.mockResolvedValue([{ name: 'sf_Subject', isActive: true, isSystemField: false }]);
                    mocks.getRecordScope.mockResolvedValue({ type: 'OWNER', userId: 'import-user' });
                    response = await updateLeads('id,sf_Subject\ntask-a,New', ['id', 'sf_Subject'], 'Task');
                    await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [{ status: 'failed', error: 'You do not have access to this Task' }] } });
                    expect(mocks.updateActivity).not.toHaveBeenCalled();
                  });

                  it('rejects Activity edits that would overwrite a Task Project relationship', async () => {
                    mocks.queryRaw.mockResolvedValue([{ available: true }]);
                    mocks.findTaskLink.mockResolvedValue({ activityId: 'activity-a', tenantId: 'tenant-a', projectId: 'project-a', unitId: null });
                    mocks.findSiteVisit.mockResolvedValue({ id: 'visit-a' });
                    const response = await updateLeads('id,siteVisitId\nactivity-a,visit-a', ['id', 'siteVisitId'], 'Activity');
                    await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [
                      { status: 'failed', error: expect.stringContaining('Use Task data update') },
                    ] } });
                    expect(mocks.deleteTaskLinks).not.toHaveBeenCalled();
                    expect(mocks.txAudit).not.toHaveBeenCalled();
                  });

                  it('updates Enquiries through their configured source, access, and audit workflow', async () => {
                    vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
                      { name: 'ENQUIRY_UPDATE', module: 'ENQUIRY', action: 'UPDATE', source: 'PROFILE', sourceName: 'Admin' },
                    ]);
                    mocks.getObjectDefinition.mockResolvedValue({ id: 'enquiry-object', name: 'Enquiry', objectType: 'standard' });
                    mocks.getFieldDefinitions.mockResolvedValue(['description'].map((name) => ({
                      name, isActive: true, isSystemField: false,
                    })));
                    mocks.updateEnquiry.mockResolvedValue({ id: 'enquiry-a', description: 'Imported description' });
                    const response = await updateLeads('id,description\nenquiry-a,Imported description', ['id', 'description'], 'Enquiry');
                    await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [
                      { index: 0, status: 'success', id: 'enquiry-a', action: 'UPDATE' },
                    ] } });
                    expect(mocks.updateEnquiry).toHaveBeenCalledWith(expect.objectContaining({
                      where: { id: 'enquiry-a' },
                      data: expect.objectContaining({ description: 'Imported description', updatedById: 'import-user' }),
                    }));
                  });

                  it('updates Call Details through the normal access, audit, and process-note workflow', async () => {
                    vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue([
                      { name: 'CALL_DETAIL_UPDATE', module: 'CALL_DETAIL', action: 'UPDATE', source: 'PROFILE', sourceName: 'Admin' },
                    ]);
                    mocks.getObjectDefinition.mockResolvedValue({ id: 'call-object', name: 'CallDetail', objectType: 'standard' });
                    mocks.getFieldDefinitions.mockResolvedValue([{ name: 'notes', isActive: true, isSystemField: false }]);
                    mocks.findCallDetail.mockResolvedValue({
                      id: 'call-a', tenantId: 'tenant-a', leadId: null, startAt: new Date('2026-01-01T10:00:00Z'),
                      endAt: new Date('2026-01-01T10:05:00Z'), callType: 'OUTBOUND', status: 'COMPLETED', notes: 'Old note',
                      ownerId: 'import-user', caseId: null,
                    });
                    mocks.updateCallDetail.mockResolvedValue({
                      id: 'call-a', startAt: new Date('2026-01-01T10:00:00Z'), endAt: new Date('2026-01-01T10:05:00Z'),
                      callType: 'OUTBOUND', status: 'COMPLETED', notes: 'Imported note',
                    });
                    const response = await updateLeads('id,notes\ncall-a,Imported note', ['id', 'notes'], 'CallDetail');
                    await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [
                      { index: 0, status: 'success', id: 'call-a', action: 'UPDATE' },
                    ] } });
                    expect(mocks.updateCallDetail).toHaveBeenCalledWith(expect.objectContaining({
                      where: { id: 'call-a' }, data: expect.objectContaining({ notes: 'Imported note', lastModifiedById: 'import-user' }),
                    }));
                  });
                });

                it('blocks inaccessible visits and status changes reserved for completion', async () => {
                  mocks.canAccessSiteVisit.mockResolvedValueOnce(false);
                  const denied = await updateLeads('id,notes\nvisit-a,Updated', ['id', 'notes'], 'SiteVisit');
                  await expect(denied.json()).resolves.toMatchObject({ data: { rowResults: [
                    { status: 'failed', error: 'You do not have access to this site visit', safeToRetry: true },
                  ] } });
                  const completion = await updateLeads('id,status\nvisit-a,COMPLETED', ['id', 'status'], 'SiteVisit');
                  await expect(completion.json()).resolves.toMatchObject({ data: { rowResults: [
                    { status: 'failed', error: 'Use the completion action to complete a site visit.', safeToRetry: true },
                  ] } });
                  expect(mocks.updateSiteVisit).not.toHaveBeenCalled();
                });
              });

              it('enforces record ownership and rejects invalid values before writing', async () => {
                mocks.isAdmin = false;
                mocks.findFollowUp.mockResolvedValue(null);
                const denied = await updateLeads('id,title\nfollow-up-a,New', ['id', 'title'], 'FollowUp');
                await expect(denied.json()).resolves.toMatchObject({ data: { rowResults: [
                  { status: 'failed', error: 'Follow-up not found', safeToRetry: true },
                ] } });
                expect(mocks.findFollowUp).toHaveBeenCalledWith({ where: { id: 'follow-up-a', tenantId: 'tenant-a', ownerId: 'import-user' } });
                const invalid = await updateLeads('id,dueDate\nfollow-up-a,not-a-date', ['id', 'dueDate'], 'FollowUp');
                await expect(invalid.json()).resolves.toMatchObject({ data: { rowResults: [
                  { status: 'failed', error: 'dueDate: Enter a valid date.', safeToRetry: true },
                ] } });
                expect(mocks.updateFollowUp).not.toHaveBeenCalled();
              });
            });

            it('rejects system fields and missing User permission without updating', async () => {
              const system = await updateLeads('id,isActive\nuser-a,false', ['id', 'isActive'], 'User');
              expect(system.status).toBe(400);
              await expect(system.json()).resolves.toMatchObject({ notProcessed: true });
              vi.mocked(EffectivePermissionService.getEffectivePermissionsCached).mockResolvedValueOnce([]);
              const denied = await updateLeads('id,firstName\nuser-a,New', ['id', 'firstName'], 'User');
              expect(denied.status).toBe(403);
              expect(mocks.updateUser).not.toHaveBeenCalled();
            });
          });

          it('enforces booking and permission checks and reports invalid values', async () => {
            mocks.findBooking.mockResolvedValue({ id: 'booking-a' });
            const blocked = await updateLeads('id,Status__c\nunit-a,BOOKED', ['id', 'Status__c'], 'Unit');
            await expect(blocked.json()).resolves.toMatchObject({ data: { rowResults: [
              { status: 'failed', error: 'Unit status is controlled by its active booking', safeToRetry: true },
            ] } });
            const invalid = await updateLeads('id,Unit_Price__c\nunit-a,nope', ['id', 'Unit_Price__c'], 'Unit');
            await expect(invalid.json()).resolves.toMatchObject({ data: { rowResults: [
              { status: 'failed', error: 'Unit_Price__c: Enter a valid number.', safeToRetry: true },
            ] } });
            vi.mocked(EffectivePermissionService.getEffectivePermissionsCached).mockResolvedValueOnce([]);
            const denied = await updateLeads('id,Unit_Price__c\nunit-a,150', ['id', 'Unit_Price__c'], 'Unit');
            expect(denied.status).toBe(403);
            expect(mocks.updateUnit).not.toHaveBeenCalled();
          });
        });

        afterEach(() => { vi.restoreAllMocks(); });

        it('updates tenant-scoped projects and reports row validation errors', async () => {
          mocks.findProject.mockResolvedValueOnce({ id: 'project-a', latitude: null, longitude: null }).mockResolvedValueOnce(null);
          const response = await updateLeads(
            'id,name,totalUnits\nproject-a,New name,42\nmissing,Other,5\nproject-b,Invalid,nope',
            ['id', 'name', 'totalUnits'],
            'Project',
          );
          expect(response.status).toBe(200);
          await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [
            { index: 0, status: 'success', id: 'project-a', action: 'UPDATE' },
            { index: 1, status: 'failed', error: 'Project not found.', safeToRetry: true },
            { index: 2, status: 'failed', error: 'totalUnits: Enter a valid number.', safeToRetry: true },
          ] } });
          expect(mocks.findProject).toHaveBeenCalledWith({ where: { id: 'project-a', tenantId: 'tenant-a' } });
          expect(mocks.updateProject).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'project-a' },
            data: expect.objectContaining({ name: 'New name', totalUnits: 42 }),
          }));
          expect(mocks.updateProject).toHaveBeenCalledTimes(1);
          expect(mocks.createAuditLog).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ tenantId: 'tenant-a', action: 'UPDATE', objectType: 'Project', objectId: 'project-a' }),
          }));
        });

        it('rejects unauthorized and unsupported updates without writing', async () => {
          vi.mocked(EffectivePermissionService.getEffectivePermissionsCached).mockResolvedValueOnce([]);
          const unauthorized = await updateLeads('id,name\nproject-a,New name', ['id', 'name'], 'Project');
          expect(unauthorized.status).toBe(403);
          mocks.getFieldDefinitions.mockResolvedValue([{ name: 'isActive', isActive: true, isSystemField: false }]);
          const invalid = await updateLeads('id,isActive\nproject-a,false', ['id', 'isActive'], 'Project');
          expect(invalid.status).toBe(400);
          await expect(invalid.json()).resolves.toMatchObject({ notProcessed: true, error: 'Fields not supported for Project updates: isActive' });
          expect(mocks.updateProject).not.toHaveBeenCalled();
        });

        it('does not retry uncertain write failures or accept unpaired coordinates', async () => {
          mocks.updateProject.mockRejectedValueOnce(new Error('database connection lost'));
          const response = await updateLeads('id,name,latitude\nproject-a,New,\nproject-b,,12', ['id', 'name', 'latitude'], 'Project');
          await expect(response.json()).resolves.toMatchObject({ data: { rowResults: [
            { index: 0, status: 'failed', safeToRetry: false },
            { index: 1, status: 'failed', error: 'Latitude and longitude must be provided together', safeToRetry: true },
          ] } });
          expect(mocks.updateProject).toHaveBeenCalledTimes(1);
        });
      });

      it('rejects denied field and object permissions without writing records', async () => {
        mocks.getObjectDefinition.mockResolvedValue({ id: 'custom-object', name: 'CustomObject', objectType: 'custom' });
        mocks.getFieldDefinitions.mockResolvedValue([{ name: 'name', isActive: true, isSystemField: false, fieldType: 'text' }]);
        mocks.getUserFieldPermissions.mockResolvedValue([{ fieldName: 'name', canEdit: false }]);
        const fieldDenied = await updateLeads('id,name\ncustom-record,New name', ['id', 'name'], 'CustomObject');
        expect(fieldDenied.status).toBe(403);
        await expect(fieldDenied.json()).resolves.toMatchObject({ error: 'You cannot edit fields: name', notProcessed: true });
        mocks.getUserObjectPermissions.mockResolvedValue({ canUpdate: false, modifyAll: false });
        const objectDenied = await updateLeads('id,name\ncustom-record,New name', ['id', 'name'], 'CustomObject');
        expect(objectDenied.status).toBe(403);
        expect(mocks.updateRecord).not.toHaveBeenCalled();
      });
    });

    it('persists custom rows in the authenticated tenant and returns the created count', async () => {
      mocks.getObjectDefinition.mockResolvedValue({ id: 'custom-object', objectType: 'custom' });
      mocks.getFieldDefinitions.mockResolvedValue([
        { name: 'name', required: true, isActive: true, isSystemField: false, fieldType: 'text' },
      ]);
      vi.mocked(bulkImportRecords).mockResolvedValue({
        created: 1,
        errors: [],
        rowResults: [{ index: 0, status: 'success', id: 'custom-record', action: 'CREATE' }],
      });

      const response = await importCustomObject('name\nPersisted row');

      expect(response.status).toBe(201);
      await expect(response.json()).resolves.toMatchObject({
        success: true,
        data: {
          created: 1,
          rowResults: [{ index: 0, status: 'success', id: 'custom-record', action: 'CREATE' }],
        },
      });
      expect(bulkImportRecords).toHaveBeenCalledWith(
        'tenant-a',
        'CustomObject',
        [{ name: 'Persisted row' }],
        'import-user',
      );
    });

    it('returns a completed request when every custom row has a validation failure', async () => {
      mocks.getObjectDefinition.mockResolvedValue({ id: 'custom-object', objectType: 'custom' });
      mocks.getFieldDefinitions.mockResolvedValue([
        { name: 'name', required: true, isActive: true, isSystemField: false, fieldType: 'text' },
      ]);
      vi.mocked(bulkImportRecords).mockResolvedValue({
        created: 0,
        errors: [{ index: 0, error: 'Name is required' }],
        rowResults: [{ index: 0, status: 'failed', error: 'Name is required' }],
      });

      const response = await importCustomObject('name\nAttempt');

      expect(response.status).toBe(201);
      await expect(response.json()).resolves.toMatchObject({
        success: true,
        data: {
          created: 0,
          errors: [{ index: 0, error: 'Name is required' }],
          rowResults: [{ index: 0, status: 'failed', error: 'Name is required' }],
        },
      });
    });
  });

  describe('GET /api/data/export custom objects', () => {
    it('does not treat the selected tenant query as a record field filter', async () => {
      vi.mocked(listRecords).mockResolvedValue({
        data: [persistedCustomRecord],
        pagination: { page: 1, limit: 1000, total: 1, totalPages: 1 },
      });

      const response = await exportCustomObject();

      expect(response.status).toBe(200);
      await expect(response.text()).resolves.toContain('Persisted row');
      expect(listRecords).toHaveBeenCalledWith('tenant-a', 'CustomObject', expect.objectContaining({
        filters: undefined,
      }));
    });

    describe('GET /api/data/export Task', () => {
      beforeEach(() => {
        mocks.getObjectDefinition.mockImplementation(async (_tenant: string, name: string) => ({
          id: `${name}-object`, name, objectType: 'standard', isActive: true,
        }));
        mocks.getAllFieldDefinitions.mockResolvedValue(
          ['sf_Subject', 'sf_ActivityDate', 'sf_Status', 'sf_Priority', 'sf_WhatId'].map((name) => ({
            name, isActive: true, visible: true, isSystemField: false,
          })),
        );
        mocks.findActivities.mockResolvedValue([{
          id: 'task-a', type: 'TASK', subject: 'Call, customer', description: null,
          dueDate: new Date('2030-01-02T00:00:00Z'), status: 'IN_PROGRESS', priority: 'MEDIUM',
          assignedToId: 'owner-a', leadId: 'lead-a', siteVisitId: 'visit-a',
        }]);
        mocks.findSiteVisit.mockResolvedValue({ id: 'visit-a' });
        mocks.findTaskLinks.mockResolvedValue([]);
        mocks.queryRaw.mockResolvedValue([{ available: false }]);
        vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue(
          ['TASK_READ', 'ACTIVITY_READ', 'SITE_VISIT_READ', 'PROJECT_READ'].map((name) => ({
            name, module: 'TEST', action: 'READ', source: 'PROFILE' as const, sourceName: 'Profile',
          })),
        );
      });
      afterEach(() => { vi.restoreAllMocks(); });

      it('exports Task fields and Site Visit relationships without the optional migration', async () => {
        mocks.getRecordScope.mockResolvedValue({ type: 'OWNER', userId: 'import-user' });
        const response = await exportCustomObject('Task?fields=id,sf_Subject,sf_ActivityDate,sf_Status,sf_Priority,sf_WhatId');
        expect(response.status).toBe(200);
        expect(await response.text()).toContain('task-a,"Call, customer",2030-01-02T00:00:00.000Z,In Progress,Normal,visit-a');
        expect(mocks.findActivities).toHaveBeenCalledWith(expect.objectContaining({
          where: expect.objectContaining({ tenantId: 'tenant-a', type: 'TASK', assignedToId: { in: ['import-user'] } }),
        }));
        expect(mocks.findTaskLinks).not.toHaveBeenCalled();
      });

      it('exports a persisted Project relationship after checking access', async () => {
        mocks.findActivities.mockResolvedValueOnce([{
          id: 'task-a', type: 'TASK', subject: 'Call', dueDate: null, status: 'PLANNED', priority: 'HIGH',
          assignedToId: 'owner-a', leadId: 'lead-a', siteVisitId: null,
        }]);
        mocks.queryRaw.mockResolvedValueOnce([{ available: true }]);
        mocks.findTaskLinks.mockResolvedValueOnce([{ activityId: 'task-a', projectId: 'project-a', unitId: null }]);
        const response = await exportCustomObject('Task?fields=id,sf_WhatId');
        expect(response.status).toBe(200);
        expect(await response.text()).toContain('task-a,project-a');
        expect(mocks.findTaskLinks).toHaveBeenCalledWith(expect.objectContaining({
          where: { tenantId: 'tenant-a', activityId: { in: ['task-a'] } },
        }));
        expect(mocks.findProject).toHaveBeenCalledWith(expect.objectContaining({
          where: expect.objectContaining({ tenantId: 'tenant-a', id: 'project-a' }),
        }));
      });

      it('rejects inaccessible fields, related records and missing Activity permission', async () => {
        mocks.getUserFieldPermissions.mockResolvedValueOnce([{ fieldName: 'sf_Subject', canRead: false }]);
        expect((await exportCustomObject('Task?fields=sf_Subject')).status).toBe(400);
        mocks.findSiteVisit.mockResolvedValueOnce(null);
        expect((await exportCustomObject('Task?fields=sf_WhatId')).status).toBe(403);
        vi.mocked(EffectivePermissionService.getEffectivePermissionsCached).mockResolvedValue([
          { name: 'TASK_READ', module: 'TASK', action: 'READ', source: 'PROFILE', sourceName: 'Profile' },
        ]);
        expect((await exportCustomObject('Task?fields=id')).status).toBe(403);
      });

      describe('GET /api/activities/:id Task relationship', () => {
        beforeEach(() => {
          mocks.findActivity.mockResolvedValue({
            id: 'task-a', tenantId: 'tenant-a', type: 'TASK', userId: 'import-user',
            assignedToId: 'import-user', leadId: null, siteVisitId: null,
          });
          mocks.getObjectDefinition.mockResolvedValue({ id: 'task-object', name: 'Task', objectType: 'standard', isActive: true });
          mocks.getAllFieldDefinitions.mockResolvedValue([{ name: 'sf_WhatId', isActive: true, visible: true, isSystemField: false }]);
          mocks.queryRaw.mockResolvedValue([{ available: true }]);
          vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue(
            ['ACTIVITY_READ', 'TASK_READ', 'PROJECT_READ', 'UNIT_READ'].map((name) => ({
              name, module: 'TEST', action: 'READ', source: 'PROFILE' as const, sourceName: 'Profile',
            })),
          );
        });
        afterEach(() => { vi.restoreAllMocks(); });

        it.each([
          ['Project', { projectId: 'project-a', unitId: null }, 'Project A'],
          ['Unit', { projectId: null, unitId: 'unit-a' }, 'A-101'],
        ])('returns an accessible %s relationship', async (type, link, label) => {
          mocks.findTaskLink.mockResolvedValue(link);
          if (type === 'Project') mocks.findProject.mockResolvedValue({ id: 'project-a', name: label });
          else mocks.findUnit.mockResolvedValue({ id: 'unit-a', number: label });
          const response = await getActivityDetail('task-a');
          expect(response.status).toBe(200);
          await expect(response.json()).resolves.toMatchObject({ data: {
            taskRelationship: { state: 'visible', type, id: type === 'Project' ? 'project-a' : 'unit-a', label },
          } });
          expect(mocks.findTaskLink).toHaveBeenCalledWith(expect.objectContaining({
            where: { activityId: 'task-a', tenantId: 'tenant-a' },
          }));
        });

        it('does not query the relationship table when its migration is missing', async () => {
          mocks.queryRaw.mockResolvedValue([{ available: false }]);
          const response = await getActivityDetail('task-a');
          await expect(response.json()).resolves.toMatchObject({ data: { taskRelationship: { state: 'migration-required' } } });
          expect(mocks.findTaskLink).not.toHaveBeenCalled();
        });

        it('does not disclose fields without Task or field access, and restricts inaccessible targets', async () => {
          mocks.getUserFieldPermissions.mockResolvedValueOnce([{ fieldName: 'sf_WhatId', canRead: false }]);
          let response = await getActivityDetail('task-a');
          await expect(response.json()).resolves.not.toHaveProperty('data.taskRelationship');
          expect(mocks.findTaskLink).not.toHaveBeenCalled();
          mocks.findTaskLink.mockResolvedValue({ projectId: 'project-a', unitId: null });
          mocks.findProject.mockResolvedValue(null);
          response = await getActivityDetail('task-a');
          await expect(response.json()).resolves.toMatchObject({ data: { taskRelationship: { state: 'restricted' } } });
          vi.mocked(EffectivePermissionService.getEffectivePermissionsCached).mockResolvedValue([
            { name: 'ACTIVITY_READ', module: 'ACTIVITY', action: 'READ', source: 'PROFILE', sourceName: 'Profile' },
          ]);
          mocks.findTaskLink.mockClear();
          response = await getActivityDetail('task-a');
          await expect(response.json()).resolves.not.toHaveProperty('data.taskRelationship');
          expect(mocks.findTaskLink).not.toHaveBeenCalled();
        });

        it('preserves ordinary Activity reads and hides Task links outside owner scope', async () => {
          mocks.findActivity.mockResolvedValueOnce({ id: 'activity-a', tenantId: 'tenant-a', type: 'MEETING' });
          let response = await getActivityDetail('activity-a');
          expect(response.status).toBe(200);
          expect(mocks.queryRaw).not.toHaveBeenCalled();
          mocks.getRecordScope.mockResolvedValue({ type: 'OWNER', userId: 'another-user' });
          response = await getActivityDetail('task-a');
          await expect(response.json()).resolves.not.toHaveProperty('data.taskRelationship');
          expect(mocks.findTaskLink).not.toHaveBeenCalled();
        });

        describe('GET /api/activities calendar due-only Tasks', () => {
          const query = 'start=2030-01-01T00:00:00Z&end=2030-01-31T23:59:59Z&includeDueTasks=true&dueStart=2030-01-01&dueEnd=2030-01-31';
          beforeEach(() => {
            mocks.findActivities.mockResolvedValue([{
              id: 'task-a', type: 'TASK', startAt: null, endAt: null, dueDate: new Date('2030-01-02T00:00:00Z'),
              user: null, assignedTo: null, lead: null,
            }]);
            vi.spyOn(EffectivePermissionService, 'getEffectivePermissionsCached').mockResolvedValue(
              ['ACTIVITY_READ', 'TASK_READ'].map((name) => ({
                name, module: 'TEST', action: 'READ', source: 'PROFILE' as const, sourceName: 'Profile',
              })),
            );
          });
          afterEach(() => { vi.restoreAllMocks(); });

          it('includes scoped due-only Tasks without inventing a scheduled time', async () => {
            mocks.getRecordScope.mockResolvedValue({ type: 'OWNER', userId: 'import-user' });
            const response = await getCalendar(`${query}&search=call`);
            expect(response.status).toBe(200);
            await expect(response.json()).resolves.toMatchObject({ data: [{
              id: 'task-a', dueOnly: true, dueDate: '2030-01-02T00:00:00.000Z', start: null, end: null,
            }] });
            expect(mocks.findActivities).toHaveBeenCalledWith(expect.objectContaining({
              where: expect.objectContaining({
                tenantId: 'tenant-a',
                OR: expect.any(Array),
                AND: [{ OR: [
                  expect.objectContaining({ startAt: expect.any(Object) }),
                  { type: 'TASK', startAt: null, dueDate: { gte: new Date('2030-01-01T00:00:00Z'), lt: new Date('2030-02-01T00:00:00Z') }, assignedToId: { in: ['import-user'] } },
                ] }],
              }),
            }));
          });

          it('does not include due-only Tasks without Task read permission', async () => {
            vi.mocked(EffectivePermissionService.getEffectivePermissionsCached).mockResolvedValue([
              { name: 'ACTIVITY_READ', module: 'ACTIVITY', action: 'READ', source: 'PROFILE', sourceName: 'Profile' },
            ]);
            await getCalendar(query);
            expect(mocks.findActivities).toHaveBeenCalledWith(expect.objectContaining({
              where: expect.objectContaining({ AND: [{ OR: [expect.objectContaining({ startAt: expect.any(Object) })] }] }),
            }));
          });

          it('rejects invalid due-date ranges before querying', async () => {
            const response = await getCalendar(query.replace('dueStart=2030-01-01', 'dueStart=2030-02-31'));
            expect(response.status).toBe(400);
            expect(mocks.findActivities).not.toHaveBeenCalled();
          });
        });
      });
    });
  });
});
