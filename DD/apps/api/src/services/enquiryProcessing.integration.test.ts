import 'dotenv/config';
import express from 'express';
import jwt from 'jsonwebtoken';
import { afterAll, describe, expect, it } from 'vitest';
import { leadCreateSchema } from '@dct-crm/shared';
import { prisma } from '@dct-crm/db';
import { processLeadEnquiry, processLeadEnquiryBatch } from './enquiryProcessing';
import { leadRoutes } from '../routes/leads';

const integrationEnabled = process.env.LEAD_DUPLICATE_INTEGRATION === '1';
const createdPhones: Array<{ tenantId: string; phone: string }> = [];
const createdAuditIds: string[] = [];
const createdRRQueueIds: string[] = [];
const createdImportJobIds: string[] = [];
const servers: Array<import('http').Server> = [];

afterAll(async () => {
  if (!integrationEnabled) return;
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  })));
  if (createdAuditIds.length) {
    await prisma.auditLog.deleteMany({ where: { id: { in: createdAuditIds } } });
  }
  const phonesByTenant = new Map<string, Set<string>>();
  for (const item of createdPhones) {
    const phones = phonesByTenant.get(item.tenantId) ?? new Set<string>();
    phones.add(item.phone);
    phonesByTenant.set(item.tenantId, phones);
  }
  for (const [tenantId, phones] of phonesByTenant) {
    const leads = await prisma.lead.findMany({
      where: { tenantId, phone: { in: [...phones] } },
      select: { id: true },
    });
    const leadIds = leads.map((lead) => lead.id);
    if (!leadIds.length) continue;
    await prisma.auditLog.deleteMany({ where: { leadId: { in: leadIds } } });
    await prisma.enquiry.deleteMany({ where: { leadId: { in: leadIds } } });
    await prisma.lead.deleteMany({ where: { id: { in: leadIds } } });
  }
  if (createdRRQueueIds.length) {
    await prisma.rRQueue.deleteMany({ where: { id: { in: createdRRQueueIds } } });
  }
  if (createdImportJobIds.length) {
    await prisma.leadImportJob.deleteMany({ where: { id: { in: createdImportJobIds } } });
  }
  await prisma.$disconnect();
}, 120000);

describe.skipIf(!integrationEnabled)('live Lead duplicate integration', () => {
  async function getSalesUser() {
    const salesUser = await prisma.user.findFirst({
      where: {
        isActive: true,
        profile: { name: { equals: 'Sales', mode: 'insensitive' } },
        tenant: { isActive: true },
      },
      select: { id: true, tenantId: true, profile: { select: { name: true } } },
    });
    expect(salesUser).not.toBeNull();
    if (!salesUser) throw new Error('Integration test requires an active Sales user');
    return salesUser;
  }

  function createInput(
    salesUser: { id: string; tenantId: string; profile: { name: string } | null },
    suffix: string,
    source: 'WEBSITE' | 'REFERRAL',
    phone: string,
    email: string,
    projectId?: string,
  ) {
    return {
      tenantId: salesUser.tenantId,
      userId: salesUser.id,
      salesUserId: salesUser.id,
      profileName: salesUser.profile?.name,
      lead: leadCreateSchema.parse({
        firstName: 'Integration',
        lastName: `Integration-${suffix}`,
        company: `Integration-${suffix}`,
        phone,
        email,
        source,
        projectId,
      }),
      enquiry: {
        source,
        countryCode: '91',
        campaign: `integration-${source}`,
      },
    };
  }

  async function checkDuplicatesAs(user: {
    id: string;
    email: string;
    tenantId: string;
    isSuperAdmin: boolean;
  }, phone: string) {
    const app = express();
    app.use(express.json());
    app.use('/api/leads', leadRoutes);
    const server = app.listen(0);
    servers.push(server);
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
    const token = jwt.sign(user, process.env.JWT_SECRET!);
    return fetch(`http://127.0.0.1:${address.port}/api/leads/duplicates`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ phone, countryCode: '91' }),
    });
  }

  async function createLeadAs(
    user: { id: string; email: string; tenantId: string; isSuperAdmin: boolean },
    body: Record<string, unknown>,
  ) {
    const app = express();
    app.use(express.json());
    app.use('/api/leads', leadRoutes);
    const server = app.listen(0);
    servers.push(server);
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
    const token = jwt.sign(user, process.env.JWT_SECRET!);
    return fetch(`http://127.0.0.1:${address.port}/api/leads`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
  }

  async function getLeadAs(
    user: { id: string; email: string; tenantId: string; isSuperAdmin: boolean },
    leadId: string,
  ) {
    const app = express();
    app.use(express.json());
    app.use('/api/leads', leadRoutes);
    const server = app.listen(0);
    servers.push(server);
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
    const token = jwt.sign(user, process.env.JWT_SECRET!);
    return fetch(`http://127.0.0.1:${address.port}/api/leads/${leadId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
  }

  async function updateLeadAs(
    user: { id: string; email: string; tenantId: string; isSuperAdmin: boolean },
    leadId: string,
    body: Record<string, unknown>,
  ) {
    const app = express();
    app.use(express.json());
    app.use('/api/leads', leadRoutes);
    const server = app.listen(0);
    servers.push(server);
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
    const token = jwt.sign(user, process.env.JWT_SECRET!);
    return fetch(`http://127.0.0.1:${address.port}/api/leads/${leadId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
  }

  it('serializes simultaneous duplicate enquiries and retains one Main Lead', async () => {
    const salesUser = await getSalesUser();

    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-10);
    const localPhone = `9${suffix.slice(1)}`;
    const phone = `+91${localPhone}`;
    const email = `duplicate-integration-${suffix}@example.invalid`;
    createdPhones.push({ tenantId: salesUser.tenantId, phone });
    const results = await Promise.all([
      processLeadEnquiry(createInput(salesUser, suffix, 'WEBSITE', localPhone, email)),
      processLeadEnquiry(createInput(salesUser, suffix, 'REFERRAL', localPhone, email)),
    ]);
    expect(results.map((result) => result.action).sort()).toEqual(['EXISTING_ACTIVE', 'NEW_LEAD']);
    expect(new Set(results.map((result) => result.leadId)).size).toBe(1);

    const persistedLeads = await prisma.lead.findMany({
      where: { tenantId: salesUser.tenantId, phone },
      select: { id: true, ownerId: true, projectId: true },
    });
    expect(persistedLeads).toHaveLength(1);
    expect(persistedLeads[0].ownerId).toBe(salesUser.id);
    expect(persistedLeads[0].projectId).toBeNull();
    expect(await prisma.enquiry.count({ where: { leadId: persistedLeads[0].id } })).toBeGreaterThanOrEqual(2);
  }, 30000);

  it('preserves the Main Lead project and links an enquiry for a different project', async () => {
    const salesUser = await getSalesUser();
    const projects = await prisma.project.findMany({
      where: { tenantId: salesUser.tenantId },
      select: { id: true },
      take: 2,
    });
    expect(projects).toHaveLength(2);
    if (projects.length < 2) throw new Error('Integration test requires two projects in the Sales user tenant');

    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-10);
    const localPhone = `9${suffix.slice(1)}`;
    const phone = `+91${localPhone}`;
    createdPhones.push({ tenantId: salesUser.tenantId, phone });
    const original = await processLeadEnquiry(createInput(
      salesUser,
      suffix,
      'WEBSITE',
      localPhone,
      `project-original-${suffix}@example.invalid`,
      projects[0].id,
    ));
    const followUp = await processLeadEnquiry(createInput(
      salesUser,
      `${suffix}-follow-up`,
      'REFERRAL',
      localPhone,
      `project-follow-up-${suffix}@example.invalid`,
      projects[1].id,
    ));
    await processLeadEnquiry(createInput(
      salesUser,
      `${suffix}-follow-up`,
      'REFERRAL',
      localPhone,
      `project-follow-up-${suffix}@example.invalid`,
      projects[1].id,
    ));

    expect(followUp.action).toBe('EXISTING_ACTIVE');
    expect(followUp.leadId).toBe(original.leadId);
    const mainLead = await prisma.lead.findUnique({
      where: { id: original.leadId },
      select: { projectId: true },
    });
    expect(mainLead?.projectId).toBe(projects[0].id);
    expect(await prisma.enquiry.findFirst({
      where: { leadId: original.leadId, projectId: projects[1].id },
      select: { id: true },
    })).not.toBeNull();
    expect(await prisma.enquiry.count({
      where: { leadId: original.leadId, projectId: projects[1].id },
    })).toBe(1);
  }, 30000);

  it('imports unique and already-matching enquiries atomically in one batch', async () => {
    const salesUser = await getSalesUser();
    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-10);
    const anchorPhone = `9${suffix.slice(1)}`;
    const anchorEmail = `batch-anchor-${suffix}@example.invalid`;
    const uniquePhone = `8${suffix.slice(1)}`;
    const uniqueEmail = `batch-unique-${suffix}@example.invalid`;
    const storedPhone = `+91${anchorPhone}`;
    createdPhones.push(
      { tenantId: salesUser.tenantId, phone: storedPhone },
      { tenantId: salesUser.tenantId, phone: `+91${uniquePhone}` },
    );
    const anchor = await processLeadEnquiry(
      createInput(salesUser, suffix, 'WEBSITE', anchorPhone, anchorEmail),
    );
    const results = await processLeadEnquiryBatch([
      createInput(salesUser, `${suffix}-unique`, 'WEBSITE', uniquePhone, uniqueEmail),
      createInput(salesUser, `${suffix}-linked`, 'REFERRAL', anchorPhone, anchorEmail),
    ]);

    expect(results.map((result) => result.action)).toEqual(['NEW_LEAD', 'EXISTING_ACTIVE']);
    const linkedResult = results[1];
    if (linkedResult.action === 'FAILED') throw new Error(linkedResult.error);
    expect(linkedResult.leadId).toBe(anchor.leadId);
    expect(await prisma.lead.count({
      where: { tenantId: salesUser.tenantId, phone: { in: [`+91${anchorPhone}`, `+91${uniquePhone}`] } },
    })).toBe(2);
    expect(await prisma.enquiry.count({ where: { leadId: anchor.leadId } })).toBeGreaterThanOrEqual(2);
  }, 30000);

  it('replays a committed batch row without creating a second lead', async () => {
    const salesUser = await getSalesUser();
    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-10);
    const firstPhone = `7${suffix.slice(1)}`;
    const retryPhone = `6${suffix.slice(1)}`;
    const submissionId = `batch-idempotency-${suffix}`;
    createdPhones.push(
      { tenantId: salesUser.tenantId, phone: `+91${firstPhone}` },
      { tenantId: salesUser.tenantId, phone: `+91${retryPhone}` },
    );

    const firstInput = createInput(salesUser, `${suffix}-first`, 'WEBSITE', firstPhone, `first-${suffix}@example.invalid`);
    const first = await processLeadEnquiryBatch([{
      ...firstInput,
      enquiry: { ...firstInput.enquiry, originalSubmissionId: submissionId },
    }]);
    const retryInput = createInput(salesUser, `${suffix}-retry`, 'WEBSITE', retryPhone, `retry-${suffix}@example.invalid`);
    const retry = await processLeadEnquiryBatch([{
      ...retryInput,
      enquiry: { ...retryInput.enquiry, originalSubmissionId: submissionId },
    }]);

    expect(first[0]?.action).toBe('NEW_LEAD');
    if (first[0]?.action !== 'NEW_LEAD') throw new Error('Expected the first batch row to create a lead');
    expect(retry[0]?.action).toBe('IDEMPOTENT_REPLAY');
    if (retry[0]?.action !== 'IDEMPOTENT_REPLAY') throw new Error('Expected the retry to replay the prior enquiry');
    expect(retry[0].leadId).toBe(first[0].leadId);
    expect(await prisma.lead.count({
      where: { tenantId: salesUser.tenantId, phone: { in: [`+91${firstPhone}`, `+91${retryPhone}`] } },
    })).toBe(1);
  }, 30000);

  it('imports 503 rows in bounded transactions, rotates RR owners, and continues after bad rows', async () => {
    const salesUser = await getSalesUser();
    const project = await prisma.project.findFirst({
      where: { tenantId: salesUser.tenantId, isActive: true },
      select: { id: true },
    });
    expect(project).not.toBeNull();
    if (!project) throw new Error('Integration test requires an active project');
    const users = await prisma.user.findMany({
      where: {
        tenantId: salesUser.tenantId,
        isActive: true,
        profile: { name: { equals: 'Sales', mode: 'insensitive' } },
      },
      orderBy: { id: 'asc' },
      take: 3,
      select: { id: true },
    });
    expect(users).toHaveLength(3);
    if (users.length !== 3) throw new Error('Integration test requires three active Sales users');

    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-10);
    const queue = await prisma.rRQueue.create({
      data: {
        tenantId: salesUser.tenantId,
        name: `Import RR ${suffix}`,
        projectId: project.id,
        active: true,
        leadSource: [],
        createdById: salesUser.id,
      },
      select: { id: true },
    });
    createdRRQueueIds.push(queue.id);
    await prisma.rRQueueMember.createMany({
      data: users.map((user, index) => ({
        tenantId: salesUser.tenantId,
        name: `Import RR ${suffix} ${index}`,
        rrQueueId: queue.id,
        userId: user.id,
        sequenceId: index + 1,
        userType: 'Pre Sales',
        activeMember: true,
        isAvailable: true,
        isWorking: true,
        weekOff: false,
        currentLeadCount: 0,
        maxLeadCapacity: -1,
        lastAssignedTimeUser: null,
        createdAt: new Date(Date.UTC(2020, 0, index + 1)),
      })),
    });
    const job = await prisma.leadImportJob.create({
      data: { tenantId: salesUser.tenantId, createdById: salesUser.id, totalRows: 503 },
      select: { id: true },
    });
    createdImportJobIds.push(job.id);
    const invalidIndexes = new Set([17, 250, 502]);
    const inputs = Array.from({ length: 503 }, (_, index) => {
      const phone = `8${String(100_000_000 + index)}`;
      createdPhones.push({ tenantId: salesUser.tenantId, phone: `+91${phone}` });
      const base = createInput(
        salesUser,
        `bulk-${suffix}-${index}`,
        'WEBSITE',
        phone,
        `bulk-${suffix}-${index}@example.invalid`,
        project.id,
      );
      const lead = { ...base.lead };
      if (invalidIndexes.has(index)) lead.phone = '';
      return {
        ...base,
        lead,
        importAssignment: {
          status: 'NEW',
          fallbackOwnerId: salesUser.id,
          importJobId: job.id,
          userType: 'Pre Sales' as const,
          profileNames: ['Sales'],
        },
      };
    });

    const batchDurations: number[] = [];
    const results: Awaited<ReturnType<typeof processLeadEnquiryBatch>> = [];
    for (let start = 0; start < inputs.length; start += 100) {
      const batchStartedAt = Date.now();
      const batchResults = await processLeadEnquiryBatch(inputs.slice(start, start + 100), { rejectDuplicates: true });
      batchDurations.push(Date.now() - batchStartedAt);
      results.push(...batchResults);
    }

    expect(results).toHaveLength(503);
    expect(results.flatMap((result, index) => result.action === 'FAILED' ? [index] : []))
      .toEqual([17, 250, 502]);
    const assignedOwnerIds = results.flatMap((result) =>
      result.action === 'FAILED' ? [] : [result.lead?.ownerId],
    );
    expect(assignedOwnerIds).toHaveLength(500);
    expect(assignedOwnerIds.every((userId) => users.some((user) => user.id === userId))).toBe(true);
    const ownerCounts = users.map((user) => assignedOwnerIds.filter((userId) => userId === user.id).length).sort();
    expect(ownerCounts).toEqual([166, 167, 167]);
    expect(Math.max(...batchDurations)).toBeLessThan(30_000);
    expect(Math.max(...batchDurations)).toBeLessThan(120_000);
  }, 180000);

  it('reserves distinct lead-number ranges for concurrent import batches', async () => {
    const salesUser = await getSalesUser();
    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-9);
    const makeBatch = (prefix: string) => Array.from({ length: 3 }, (_, index) => {
      const phone = `${prefix}${String(Number(suffix) + index).slice(-9)}`;
      createdPhones.push({ tenantId: salesUser.tenantId, phone: `+91${phone}` });
      return createInput(
        salesUser,
        `concurrent-${prefix}-${suffix}-${index}`,
        'WEBSITE',
        phone,
        `concurrent-${prefix}-${suffix}-${index}@example.invalid`,
      );
    });

    const [firstBatch, secondBatch] = await Promise.all([
      processLeadEnquiryBatch(makeBatch('7')),
      processLeadEnquiryBatch(makeBatch('8')),
    ]);
    const leadNumbers = [...firstBatch, ...secondBatch].flatMap((result) =>
      result.action === 'FAILED' ? [] : [result.lead?.leadNumber],
    );

    expect(leadNumbers).toHaveLength(6);
    expect(leadNumbers.every((leadNumber) => typeof leadNumber === 'string')).toBe(true);
    expect(new Set(leadNumbers).size).toBe(6);
  }, 30000);

  it('commits valid rows and records an audit when another row has an ambiguous duplicate', async () => {
    const salesUser = await getSalesUser();
    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-10);
    const firstPhone = `+919${suffix.slice(1)}`;
    const secondPhone = `+918${suffix.slice(1)}`;
    const uniquePhone = `+917${suffix.slice(1)}`;
    const sharedEmail = `ambiguous-${suffix}@example.invalid`;
    const uniqueEmail = `unique-${suffix}@example.invalid`;
    createdPhones.push(
      { tenantId: salesUser.tenantId, phone: firstPhone },
      { tenantId: salesUser.tenantId, phone: secondPhone },
      { tenantId: salesUser.tenantId, phone: uniquePhone },
    );
    const firstLead = await prisma.lead.create({
      data: {
        tenantId: salesUser.tenantId,
        creatorId: salesUser.id,
        lastName: `Ambiguous-A-${suffix}`,
        company: `Ambiguous-A-${suffix}`,
        phone: firstPhone,
        countryCode: '+91',
        email: sharedEmail,
      },
      select: { id: true },
    });
    const secondLead = await prisma.lead.create({
      data: {
        tenantId: salesUser.tenantId,
        creatorId: salesUser.id,
        lastName: `Ambiguous-B-${suffix}`,
        company: `Ambiguous-B-${suffix}`,
        phone: secondPhone,
        countryCode: '+91',
        email: sharedEmail,
      },
      select: { id: true },
    });

    const results = await processLeadEnquiryBatch([
      createInput(salesUser, `${suffix}-new`, 'WEBSITE', `7${suffix.slice(1)}`, uniqueEmail),
      createInput(salesUser, `${suffix}-ambiguous`, 'REFERRAL', `6${suffix.slice(1)}`, sharedEmail),
    ]);

    expect(results.map((result) => result.action)).toEqual(['NEW_LEAD', 'DUPLICATE_CONFLICT']);
    expect(results[1]).toMatchObject({ duplicateFields: ['email'] });
    expect(await prisma.lead.count({
      where: { tenantId: salesUser.tenantId, phone: uniquePhone },
    })).toBe(1);
    const logs = await prisma.auditLog.findMany({
      where: {
        tenantId: salesUser.tenantId,
        action: 'DUPLICATE_MATCH_AMBIGUOUS',
        objectType: 'LeadDuplicate',
      },
      select: { id: true, newValues: true },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });
    const audit = logs.find((log) => {
      const values = log.newValues;
      return Boolean(values && typeof values === 'object' && !Array.isArray(values)
        && 'leadIds' in values
        && Array.isArray(values.leadIds)
        && values.leadIds.includes(firstLead.id)
        && values.leadIds.includes(secondLead.id));
    });
    expect(audit).toBeDefined();
    if (audit) createdAuditIds.push(audit.id);
  }, 30000);

  it('keeps valid rows when an import row conflicts with an existing lead', async () => {
    const salesUser = await getSalesUser();
    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-10);
    const existingPhone = `+919${suffix.slice(1)}`;
    const newPhone = `+918${suffix.slice(1)}`;
    const existingEmail = `duplicate-${suffix}@example.invalid`;
    createdPhones.push(
      { tenantId: salesUser.tenantId, phone: existingPhone },
      { tenantId: salesUser.tenantId, phone: newPhone },
    );
    await prisma.lead.create({
      data: {
        tenantId: salesUser.tenantId,
        creatorId: salesUser.id,
        lastName: `Existing-${suffix}`,
        company: `Existing-${suffix}`,
        phone: existingPhone,
        countryCode: '+91',
        email: existingEmail,
      },
    });

    const results = await processLeadEnquiryBatch([
      createInput(salesUser, `${suffix}-new`, 'WEBSITE', newPhone, `new-${suffix}@example.invalid`),
      createInput(salesUser, `${suffix}-duplicate`, 'REFERRAL', existingPhone, existingEmail),
    ], { rejectDuplicates: true });

    expect(results.map((result) => result.action)).toEqual(['NEW_LEAD', 'DUPLICATE_CONFLICT']);
    expect(results[1]).toMatchObject({ duplicateFields: ['phone', 'email'] });
    expect(await prisma.lead.count({
      where: { tenantId: salesUser.tenantId, phone: newPhone },
    })).toBe(1);
  }, 30000);

  it('enforces Lead-create permissions and record visibility for duplicate previews', async () => {
    const dataEntryUser = await prisma.user.findFirst({
      where: {
        isActive: true,
        profile: { name: { equals: 'PreSales', mode: 'insensitive' } },
        tenant: { isActive: true },
      },
      select: { id: true, email: true, tenantId: true, isSuperAdmin: true },
    });
    const restrictedSalesUser = await prisma.user.findFirst({
      where: {
        isActive: true,
        profile: { name: { equals: 'Sales', mode: 'insensitive' } },
        tenant: { isActive: true },
      },
      select: { id: true, email: true, tenantId: true, isSuperAdmin: true },
    });
    expect(dataEntryUser).not.toBeNull();
    expect(restrictedSalesUser).not.toBeNull();
    if (!dataEntryUser || !restrictedSalesUser) {
      throw new Error('Integration test requires active PreSales and Sales users');
    }

    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-10);
    const phone = `+919${suffix.slice(1)}`;
    createdPhones.push({ tenantId: dataEntryUser.tenantId, phone });
    const lead = await prisma.lead.create({
      data: {
        tenantId: dataEntryUser.tenantId,
        creatorId: dataEntryUser.id,
        ownerId: dataEntryUser.id,
        lastName: `Permission-${suffix}`,
        company: `Permission-${suffix}`,
        phone,
        countryCode: '+91',
      },
      select: { id: true },
    });

    const allowed = await checkDuplicatesAs(dataEntryUser, phone.slice(3));
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toMatchObject({
      hasDuplicates: true,
      candidates: [{ id: lead.id }],
    });

    const linked = await createLeadAs(dataEntryUser, {
      firstName: 'Second',
      lastName: `Enquiry-${suffix}`,
      company: `Enquiry-${suffix}`,
      phone: phone.slice(3),
      countryCode: '91',
      source: 'REFERRAL',
    });
    expect(linked.status).toBe(200);
    expect(await linked.json()).toMatchObject({
      success: true,
      action: 'EXISTING_ACTIVE',
      leadId: lead.id,
    });
    expect(await prisma.lead.count({
      where: { tenantId: dataEntryUser.tenantId, phone },
    })).toBe(1);
    expect(await prisma.enquiry.count({ where: { leadId: lead.id } })).toBe(1);

    const detail = await getLeadAs(dataEntryUser, lead.id);
    expect(detail.status).toBe(200);
    expect(await detail.json()).toMatchObject({
      success: true,
      data: { id: lead.id },
    });

    const editField = await updateLeadAs(dataEntryUser, lead.id, { rating: 'HOT' });
    expect(editField.status).toBe(200);
    const editedLead = await prisma.lead.findUnique({
      where: { id: lead.id },
      select: { rating: true, customFields: true },
    });
    expect(editedLead?.rating).toBe('HOT');

    const adsetField = await prisma.fieldDefinition.findFirst({
      where: {
        tenantId: dataEntryUser.tenantId,
        name: 'sf_Adset_Name__c',
        isActive: true,
      },
      select: { name: true },
    });
    expect(adsetField).not.toBeNull();
    if (!adsetField) throw new Error('Integration test requires the imported Salesforce Adset Name field');
    const importedValue = `inline-edit-${suffix}`;
    const editImportedField = await updateLeadAs(dataEntryUser, lead.id, {
      customFields: { [adsetField.name]: importedValue },
    });
    expect(editImportedField.status).toBe(200);
    const editedCustomFields = await prisma.lead.findUnique({
      where: { id: lead.id },
      select: { customFields: true },
    });
    expect(editedCustomFields?.customFields).toMatchObject({ [adsetField.name]: importedValue });

    const denied = await checkDuplicatesAs(restrictedSalesUser, phone.slice(3));
    expect(denied.status).toBe(403);
    expect(await denied.json()).not.toHaveProperty('candidates');
  }, 30000);
});
