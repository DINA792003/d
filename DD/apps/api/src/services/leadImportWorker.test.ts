import { beforeEach, describe, expect, it, vi } from 'vitest';
import { leadCreateSchema } from '@dct-crm/shared';
import { Prisma } from '@prisma/client';

const mocks = vi.hoisted(() => ({
  claimBatch: vi.fn(),
  findJob: vi.fn(),
  updateBatch: vi.fn(),
  countBatches: vi.fn(),
  updateJob: vi.fn(),
  lockJob: vi.fn(),
  transaction: vi.fn(),
  processLeadEnquiryBatch: vi.fn(),
}));

vi.mock('@dct-crm/db', () => ({
  prisma: {
  $queryRaw: mocks.claimBatch,
    $transaction: mocks.transaction,
    leadImportJob: { findUnique: mocks.findJob, update: mocks.updateJob },
    leadImportBatch: { updateMany: mocks.updateBatch, count: mocks.countBatches },
  },
}));

vi.mock('./enquiryProcessing', () => ({
  processLeadEnquiryBatch: mocks.processLeadEnquiryBatch,
}));

import { processNextLeadImportBatch, startLeadImportWorker } from './leadImportWorker';

function mockClaimedBatch(batch: Record<string, unknown>, status = 'RUNNING') {
  mocks.claimBatch.mockImplementation((strings: TemplateStringsArray) => {
    const query = strings.join('');
    if (query.includes('SELECT job."id"')) return Promise.resolve([{ id: 'job-a' }]);
    if (query.includes('SELECT "id", "threads"')) return Promise.resolve([{ id: 'job-a', threads: 2, status }]);
    return Promise.resolve([batch]);
  });
}

describe('processNextLeadImportBatch', () => {
  let claimedBatch: Record<string, unknown>;
  beforeEach(() => {
    vi.clearAllMocks();
    claimedBatch = {
      id: 'batch-a',
      jobId: 'job-a',
      batchNumber: 0,
      attempts: 1,
      payload: [{
        index: 0,
        input: {
          tenantId: 'tenant-a',
          userId: 'user-a',
          importAssignment: {
            status: 'NEW',
            fallbackOwnerId: 'admin-a',
            importJobId: 'job-a',
            userType: 'Pre Sales',
          },
          lead: leadCreateSchema.parse({
            firstName: 'Lead',
            lastName: 'Queued',
            company: 'Queued',
            phone: '9876543210',
            source: 'WEBSITE',
          }),
          enquiry: { source: 'WEBSITE', countryCode: '91' },
        },
      }],
    };
    mockClaimedBatch(claimedBatch);
    mocks.findJob.mockResolvedValue({
      id: 'job-a',
      tenantId: 'tenant-a',
      createdById: 'user-a',
      threads: 2,
      status: 'QUEUED',
      processedCount: 0,
      createdCount: 0,
      linkedCount: 0,
      failedCount: 0,
      skippedCount: 0,
      rowResults: [],
    });
    mocks.updateBatch.mockResolvedValue({ count: 1 });
    mocks.countBatches.mockResolvedValue(0);
    mocks.updateJob.mockResolvedValue({});
    mocks.lockJob.mockResolvedValue([]);
    mocks.transaction.mockImplementation(async (callback: (tx: unknown) => unknown) => callback({
      leadImportBatch: { updateMany: mocks.updateBatch, count: mocks.countBatches },
      leadImportJob: { findUnique: mocks.findJob, update: mocks.updateJob },
      $queryRaw: mocks.claimBatch,
      $executeRaw: mocks.lockJob,
    }));
    mocks.processLeadEnquiryBatch.mockResolvedValue([{
      action: 'NEW_LEAD',
      leadId: 'lead-a',
      lead: { id: 'lead-a', importJobId: 'job-a', leadNumber: 'LN000001', status: 'NEW' },
    }]);
  });

  it('includes a pending-assignment warning in the saved import result', async () => {
    mocks.processLeadEnquiryBatch.mockResolvedValue([{
      action: 'NEW_LEAD',
      leadId: 'lead-a',
      lead: { id: 'lead-a', importJobId: 'job-a', leadNumber: 'LN000001', status: 'NEW' },
      assignmentWarning: 'No eligible member; assignment is pending.',
    }]);

    await expect(processNextLeadImportBatch()).resolves.toBe(true);
    expect(mocks.updateBatch).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'batch-a', status: 'PROCESSING', attempts: 1 },
      data: expect.objectContaining({
        result: [expect.objectContaining({ warning: 'No eligible member; assignment is pending.' })],
      }),
    }));
  });

  it('finishes an in-progress batch without restarting a cancelling job', async () => {
    mockClaimedBatch(claimedBatch, 'CANCELLING');
    mocks.findJob.mockResolvedValue({
      id: 'job-a', tenantId: 'tenant-a', createdById: 'user-a', status: 'CANCELLING',
      processedCount: 0, createdCount: 0, linkedCount: 0, failedCount: 0,
    });

    await expect(processNextLeadImportBatch()).resolves.toBe(true);
    expect(mocks.updateJob).toHaveBeenCalledWith({
      where: { id: 'job-a' }, data: { status: 'CANCELLING' },
    });
    expect(mocks.updateJob).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'CANCELLING', createdCount: { increment: 1 } }),
    }));
    expect(mocks.updateJob).toHaveBeenLastCalledWith({
      where: { id: 'job-a' }, data: { status: 'CANCELLED', completedAt: expect.any(Date) },
    });
  });

  it('commits results and job counts only after the lead batch completes', async () => {
    await expect(processNextLeadImportBatch()).resolves.toBe(true);

    expect(mocks.processLeadEnquiryBatch).toHaveBeenCalledOnce();
    expect(mocks.updateBatch).toHaveBeenCalledWith(expect.objectContaining({
      where: { status: 'PROCESSING', lockedAt: { lt: expect.any(Date) } },
      data: expect.objectContaining({ status: 'QUEUED', lockedAt: null }),
    }));
    expect(mocks.updateBatch).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'batch-a', status: 'PROCESSING', attempts: 1 },
      data: expect.objectContaining({ status: 'COMPLETED', lockedAt: null }),
    }));
    expect(mocks.updateJob).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: { id: 'job-a' },
      data: expect.objectContaining({
        status: 'RUNNING',
        createdCount: { increment: 1 },
        linkedCount: { increment: 0 },
      }),
    }));
    expect(mocks.updateJob).toHaveBeenNthCalledWith(3, expect.objectContaining({
      where: { id: 'job-a' },
      data: expect.objectContaining({ status: 'COMPLETED' }),
    }));
    expect(mocks.updateJob.mock.calls[1][0].data).not.toHaveProperty('rowResults');
    expect(mocks.updateJob.mock.calls[1][0].data).toMatchObject({
      processedCount: { increment: 1 },
      skippedCount: { increment: 0 },
    });

  });

  it('schedules the least recently updated import first so busy jobs do not monopolize worker slots', async () => {
    await processNextLeadImportBatch();

    const candidateQuery = mocks.claimBatch.mock.calls
      .map(([strings]) => strings.join(''))
      .find((query) => query.includes('SELECT job."id"'));
    expect(candidateQuery).toContain('ORDER BY job."updatedAt", job."createdAt", job."id"');
  });

  it('records duplicate rows as skipped without failing successful rows in the batch', async () => {
    const queuedInput = {
      tenantId: 'tenant-a',
      userId: 'user-a',
      importAssignment: {
        status: 'NEW',
        fallbackOwnerId: 'admin-a',
        importJobId: 'job-a',
        userType: 'Pre Sales',
      },
      lead: leadCreateSchema.parse({
        firstName: 'Lead',
        lastName: 'Queued',
        company: 'Queued',
        phone: '9876543210',
        source: 'WEBSITE',
      }),
      enquiry: { source: 'WEBSITE', countryCode: '91' },
    };
    mockClaimedBatch({
      id: 'batch-a',
      jobId: 'job-a',
      batchNumber: 0,
      attempts: 1,
      payload: [
        { index: 0, input: queuedInput },
        { index: 1, input: { ...queuedInput, lead: { ...queuedInput.lead, phone: '9876543211' } } },
      ],
    });
    mocks.processLeadEnquiryBatch.mockResolvedValue([
      { action: 'NEW_LEAD', leadId: 'lead-a', lead: { id: 'lead-a', importJobId: 'job-a', leadNumber: 'LN000001', status: 'NEW' } },
      { action: 'DUPLICATE_CONFLICT', leadIds: ['existing-lead'], duplicateFields: ['phone'] },
    ]);

    await expect(processNextLeadImportBatch()).resolves.toBe(true);

    expect(mocks.updateBatch).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: 'COMPLETED',
        result: [
          expect.objectContaining({ index: 0, status: 'success' }),
          expect.objectContaining({ index: 1, status: 'skipped', error: 'This phone number already exists in your tenant.' }),
        ],
      }),
    }));
    expect(mocks.updateJob).toHaveBeenNthCalledWith(2, expect.objectContaining({
      data: expect.objectContaining({
        createdCount: { increment: 1 },
        linkedCount: { increment: 0 },
        failedCount: { increment: 0 },
      }),
    }));
  });

  it('persists per-row errors while retaining later successful rows', async () => {
    const queuedInput = {
      tenantId: 'tenant-a',
      userId: 'user-a',
      importAssignment: {
        status: 'NEW',
        fallbackOwnerId: 'admin-a',
        importJobId: 'job-a',
        userType: 'Pre Sales',
      },
      lead: leadCreateSchema.parse({
        firstName: 'Lead',
        lastName: 'Queued',
        company: 'Queued',
        phone: '9876543210',
        source: 'WEBSITE',
      }),
      enquiry: { source: 'WEBSITE', countryCode: '91' },
    };
    mockClaimedBatch({
      id: 'batch-a',
      jobId: 'job-a',
      batchNumber: 0,
      attempts: 1,
      payload: [0, 1, 2].map((index) => ({
        index,
        input: {
          ...queuedInput,
          lead: { ...queuedInput.lead, phone: `98765432${index}0` },
        },
      })),
    });
    mocks.processLeadEnquiryBatch.mockResolvedValue([
      { action: 'NEW_LEAD', leadId: 'lead-a', lead: { id: 'lead-a', importJobId: 'job-a', leadNumber: 'LN000001', status: 'NEW' } },
      { action: 'FAILED', error: 'PHONE_REQUIRED' },
      { action: 'NEW_LEAD', leadId: 'lead-c', lead: { id: 'lead-c', importJobId: 'job-a', leadNumber: 'LN000003', status: 'NEW' } },
    ]);

    await expect(processNextLeadImportBatch()).resolves.toBe(true);

    expect(mocks.updateBatch).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: 'COMPLETED',
        result: [
          expect.objectContaining({ index: 0, status: 'success' }),
          expect.objectContaining({ index: 1, status: 'failed', error: 'PHONE_REQUIRED' }),
          expect.objectContaining({ index: 2, status: 'success' }),
        ],
      }),
    }));
    expect(mocks.updateJob).toHaveBeenNthCalledWith(2, expect.objectContaining({
      data: expect.objectContaining({
        createdCount: { increment: 2 },
        linkedCount: { increment: 0 },
        failedCount: { increment: 1 },
      }),
    }));
  });

  it('requeues a batch when its Prisma transaction expires', async () => {
    mocks.processLeadEnquiryBatch.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError(
      'Transaction already closed',
      { code: 'P2028', clientVersion: 'test' },
    ));

    await expect(processNextLeadImportBatch()).resolves.toBe(true);

    expect(mocks.updateBatch).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'batch-a', status: 'PROCESSING', attempts: 1 },
      data: expect.objectContaining({
        status: 'QUEUED',
        lockedAt: null,
        nextAttemptAt: expect.any(Date),
      }),
    }));
    expect(mocks.updateJob).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'job-a' },
      data: { status: 'RUNNING' },
    }));
  });

  it('runs two batch slots concurrently and records overlapping slot logs', async () => {
    const queuedInputs = [0, 1].map((index) => ({
      tenantId: 'tenant-a',
      userId: 'user-a',
      importAssignment: {
        status: 'NEW',
        fallbackOwnerId: 'admin-a',
        importJobId: 'job-a',
        userType: 'Pre Sales',
      },
      lead: leadCreateSchema.parse({
        firstName: 'Lead',
        lastName: 'Concurrent',
        company: 'Concurrent',
        phone: `987654321${index}`,
        source: 'WEBSITE',
      }),
      enquiry: { source: 'WEBSITE', countryCode: '91' },
    }));
    const queuedBatches = queuedInputs.map((input, batchNumber) => ({
      id: `batch-${batchNumber}`,
      jobId: 'job-a',
      batchNumber,
      attempts: 1,
      payload: [{ index: batchNumber, input }],
    }));
    let activeBatches = 0;
    let workerCalls = 0;
    let jobLocked = false;
    let signalBothStarted!: () => void;
    let finishBatches!: () => void;
    const bothStarted = new Promise<void>((resolve) => { signalBothStarted = resolve; });
    const releaseProcessing = new Promise<void>((resolve) => { finishBatches = resolve; });
    const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    mocks.claimBatch.mockImplementation((strings: TemplateStringsArray) => {
      const query = strings.join('');
      if (query.includes('SELECT job."id"')) {
        return Promise.resolve(queuedBatches.length ? [{ id: 'job-a' }] : []);
      }
      const next = queuedBatches.shift();
      if (next) activeBatches += 1;
      return Promise.resolve(next ? [next] : []);
    });
    mocks.transaction.mockImplementation(async (callback: (tx: unknown) => unknown) => {
      let acquiredJobLock = false;
      const tx = {
        leadImportBatch: { updateMany: mocks.updateBatch, count: mocks.countBatches },
        leadImportJob: { findUnique: mocks.findJob, update: mocks.updateJob },
        $queryRaw: (strings: TemplateStringsArray) => {
          const query = strings.join('');
          if (query.includes('SELECT "id", "threads"')) {
            if (jobLocked) return Promise.resolve([]);
            jobLocked = true;
            acquiredJobLock = true;
            return Promise.resolve([{ id: 'job-a', threads: 2 }]);
          }
          return mocks.claimBatch(strings);
        },
        $executeRaw: mocks.lockJob,
      };
      try {
        return await callback(tx);
      } finally {
        if (acquiredJobLock) jobLocked = false;
      }
    });
    mocks.countBatches.mockImplementation(async ({ where }: { where: { status: unknown } }) =>
      where.status === 'PROCESSING' ? activeBatches : queuedBatches.length + activeBatches,
    );
    mocks.updateBatch.mockImplementation(async ({ data }: { data: { status: string } }) => {
      if (data.status === 'COMPLETED' || data.status === 'FAILED') activeBatches -= 1;
      return { count: 1 };
    });
    mocks.processLeadEnquiryBatch.mockImplementation(async (inputs: unknown[]) => {
      workerCalls += 1;
      if (workerCalls === 2) signalBothStarted();
      await releaseProcessing;
      return inputs.map(() => ({
        action: 'NEW_LEAD',
        leadId: `lead-${workerCalls}`,
        lead: { id: `lead-${workerCalls}`, importJobId: 'job-a', status: 'NEW' },
      }));
    });

    const stop = await startLeadImportWorker(4);
    const startupTimeout = setTimeout(() => signalBothStarted(), 2000);
    await bothStarted;
    clearTimeout(startupTimeout);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(workerCalls).toBe(2);
    expect(activeBatches).toBe(2);
    finishBatches();
    await stop();

    const events = log.mock.calls.map(([line]) => JSON.parse(String(line)) as { event: string; slot?: string });
    const startedSlots = events.filter((event) => event.event === 'lead_import_slot_started').map((event) => event.slot);
    expect(startedSlots).toEqual(expect.arrayContaining(['worker-1', 'worker-2']));
    expect(events.filter((event) => event.event === 'lead_import_batch_completed')).toHaveLength(2);
    expect(events.findIndex((event) => event.slot === 'worker-2' && event.event === 'lead_import_slot_started'))
      .toBeLessThan(events.findIndex((event) => event.event === 'lead_import_batch_completed'));
    log.mockRestore();
  });
});
