import { Prisma } from '@prisma/client';
import { leadCreateSchema } from '@dct-crm/shared';
import { z } from 'zod';
import { prisma } from '@dct-crm/db';
import { processLeadEnquiryBatch, type LeadEnquiryInput } from './enquiryProcessing';
import { duplicateLeadMessage } from './leadDuplicateDetection';

const MAX_ATTEMPTS = 5;
const IDLE_POLL_MS = 500;
const STALE_BATCH_MS = 5 * 60_000;

const jsonDateSchema = z.preprocess(
  (value) => typeof value === 'string' ? new Date(value) : value,
  z.date(),
);

const queuedInputSchema = z.object({
  tenantId: z.string(),
  userId: z.string(),
  salesUserId: z.string().optional(),
  origin: z.enum(['user', 'external']).optional(),
  creatorIsAdmin: z.boolean().optional(),
  profileName: z.string().nullable().optional(),
  expectedLeadId: z.string().optional(),
  importAssignment: z.object({
    status: z.string(),
    fallbackOwnerId: z.string(),
    importJobId: z.string(),
    ownerId: z.string().optional(),
    userType: z.enum(['Pre Sales', 'Sales', 'Post Sales', 'Recovery', 'Channel Partner', 'SVC', 'CRM']).optional(),
    profileNames: z.array(z.string()).optional(),
  }).optional(),
  bookedBucketSource: z.literal('import').optional(),
  lead: leadCreateSchema,
  enquiry: z.object({
    source: z.string(),
    subSource: z.string().optional(),
    campaign: z.string().optional(),
    subCampaign: z.string().optional(),
    secondaryPhone: z.string().optional(),
    tertiaryPhone: z.string().optional(),
    secondaryEmail: z.string().optional(),
    tertiaryEmail: z.string().optional(),
    originalSubmissionId: z.string().optional(),
    countryCode: z.string().optional(),
    secondaryCountryCode: z.string().optional(),
    tertiaryCountryCode: z.string().optional(),
    medium: z.string().optional(),
    description: z.string().optional(),
    channelPartner: z.string().optional(),
    campaignId: z.string().optional(),
    subCampaignId: z.string().optional(),
    enquiryDate: jsonDateSchema.optional(),
    details: z.record(z.unknown()).optional(),
  }),
  siteVisit: z.object({
    projectId: z.string().optional(),
    scheduledAt: jsonDateSchema,
    notes: z.string().optional(),
  }).optional(),
});

type BatchEntry = { index: number; input: LeadEnquiryInput };
type ClaimedBatch = {
  id: string;
  jobId: string;
  batchNumber: number;
  attempts: number;
  payload: Prisma.JsonValue;
};
type ImportRowResult = {
  index: number;
  row: number;
  status: 'success' | 'skipped' | 'failed';
  error?: string;
  warning?: string;
  id?: string;
  action?: string;
  leadNumber?: string;
  projectName?: string;
  leadStatus?: string;
  assignedOwner?: string;
  assignmentGroup?: string;
  safeToRetry?: boolean;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function decodeBatchPayload(value: Prisma.JsonValue, job: { id: string; tenantId: string; createdById: string }): BatchEntry[] {
  if (!Array.isArray(value)) throw new Error('Invalid lead import batch payload.');
  return value.map((entry) => {
    if (!isRecord(entry) || typeof entry.index !== 'number' || !Number.isSafeInteger(entry.index)) {
      throw new Error('Invalid lead import batch row.');
    }
    const parsed = queuedInputSchema.safeParse(entry.input);
    if (!parsed.success) throw new Error('Invalid lead import batch input.');
    const input = parsed.data;
    if (input.tenantId !== job.tenantId || input.userId !== job.createdById) {
      throw new Error('Lead import batch ownership mismatch.');
    }
    return {
      index: entry.index,
      input: {
        ...input,
        importAssignment: input.importAssignment
          ? { ...input.importAssignment, importJobId: job.id }
          : undefined,
        enquiry: {
          ...input.enquiry,
          originalSubmissionId: input.enquiry.originalSubmissionId || `IMPORT:${job.id}:${entry.index}`,
        },
      },
    };
  });
}

function toInputJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

function mapSuccessfulRows(entries: BatchEntry[], results: Awaited<ReturnType<typeof processLeadEnquiryBatch>>): ImportRowResult[] {
  return results.map((result, offset) => {
    const entry = entries[offset];
    if (result.action === 'DUPLICATE_CONFLICT') {
      return {
        index: entry.index,
        row: entry.index + 2,
        status: 'skipped',
        error: duplicateLeadMessage(result.duplicateFields || []),
      };
    }
    if (result.action === 'LEAD_MISMATCH' || result.action === 'FAILED') {
      return {
        index: entry.index,
        row: entry.index + 2,
        status: 'failed',
        error: result.action === 'LEAD_MISMATCH'
          ? 'Multiple or changed duplicate matches require review.'
          : result.error,
        safeToRetry: true,
      };
    }
    const lead = result.lead as {
      importJobId?: string | null;
      leadNumber?: string | null;
      status?: string;
      owner?: { firstName?: string | null; lastName?: string | null } | null;
      project?: { name?: string | null } | null;
    } | null;
    const assignment = entry.input.importAssignment;
    return {
      index: entry.index,
      row: entry.index + 2,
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
    };
  });
}

function mapFailedRows(entries: BatchEntry[], error: unknown): ImportRowResult[] {
  const failure = error instanceof Error ? error : new Error('Lead import batch failed.');
  const detail = failure.message || 'The batch could not be committed.';
  return entries.map((entry) => ({
    index: entry.index,
    row: entry.index + 2,
    status: 'failed',
    error: `Batch could not be committed: ${detail}`,
    safeToRetry: true,
  }));
}

function isRetryable(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError
    && ['P1001', 'P1002', 'P1008', 'P2024', 'P2028', 'P2034'].includes(error.code);
}

async function claimBatch(): Promise<ClaimedBatch | null> {
  const now = new Date();
  const staleBefore = new Date(now.getTime() - STALE_BATCH_MS);
  await prisma.leadImportBatch.updateMany({
    where: { status: 'PROCESSING', lockedAt: { lt: staleBefore } },
    data: { status: 'QUEUED', lockedAt: null, nextAttemptAt: now, updatedAt: now },
  });
  return prisma.$transaction(async (tx) => {
    const candidates = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT job."id"
      FROM "LeadImportJob" AS job
      WHERE job."status" IN ('QUEUED', 'RUNNING', 'CANCELLING')
        AND EXISTS (
          SELECT 1
          FROM "LeadImportBatch" AS queued
          WHERE queued."jobId" = job."id"
            AND queued."status" = 'QUEUED'
            AND queued."nextAttemptAt" <= NOW()
        )
      ORDER BY job."updatedAt", job."createdAt", job."id"
      LIMIT 64
    `;

    for (const candidate of candidates) {
      const lockedJobs = await tx.$queryRaw<Array<{ id: string; threads: number; status: string }>>`
        SELECT "id", "threads", "status"
        FROM "LeadImportJob"
        WHERE "id" = ${candidate.id} AND "status" IN ('QUEUED', 'RUNNING', 'CANCELLING')
        FOR NO KEY UPDATE SKIP LOCKED
      `;
      const job = lockedJobs[0];
      if (!job) continue;

      const activeCount = await tx.leadImportBatch.count({
        where: {
          jobId: job.id,
          status: 'PROCESSING',
          lockedAt: { gte: staleBefore },
        },
      });
      if (activeCount >= job.threads) continue;

      const claimed = await tx.$queryRaw<ClaimedBatch[]>`
        UPDATE "LeadImportBatch"
        SET "status" = 'PROCESSING',
            "attempts" = "attempts" + 1,
            "lockedAt" = NOW(),
            "updatedAt" = NOW()
        WHERE "id" = (
          SELECT "id"
          FROM "LeadImportBatch"
          WHERE "jobId" = ${job.id}
            AND "status" = 'QUEUED'
            AND "nextAttemptAt" <= NOW()
          ORDER BY "batchNumber"
          FOR NO KEY UPDATE SKIP LOCKED
          LIMIT 1
        )
        RETURNING "id", "jobId", "batchNumber", "attempts", "payload"
      `;
      if (!claimed[0]) continue;
      await tx.leadImportJob.update({
        where: { id: job.id },
        data: { status: job.status === 'CANCELLING' ? 'CANCELLING' : 'RUNNING' },
      });
      return claimed[0];
    }

    return null;
  }, { maxWait: 5000, timeout: 10000 });
}

async function appendResultsAndUpdateJob(input: {
  batch: ClaimedBatch;
  rowResults: ImportRowResult[];
  status: 'COMPLETED' | 'FAILED';
  processedCount?: number;
  createdCount: number;
  linkedCount: number;
  failedCount: number;
}) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT "id" FROM "LeadImportJob" WHERE "id" = ${input.batch.jobId} FOR NO KEY UPDATE`;
    const job = await tx.leadImportJob.findUnique({
      where: { id: input.batch.jobId },
      select: {
        id: true,
        status: true,
        processedCount: true,
        createdCount: true,
        linkedCount: true,
        failedCount: true,
      },
    });
    if (!job) return false;
    const changed = await tx.leadImportBatch.updateMany({
      where: { id: input.batch.id, status: 'PROCESSING', attempts: input.batch.attempts },
      data: { status: input.status, lockedAt: null, result: toInputJson(input.rowResults), updatedAt: new Date() },
    });
    if (!changed.count) return false;
    await tx.leadImportJob.update({
      where: { id: job.id },
      data: {
        status: job.status === 'CANCELLING' ? 'CANCELLING' : 'RUNNING',
        processedCount: { increment: input.processedCount ?? input.rowResults.filter((row) => row.index >= 0).length },
        createdCount: { increment: input.createdCount },
        linkedCount: { increment: input.linkedCount },
        failedCount: { increment: input.failedCount },
        skippedCount: { increment: input.rowResults.filter((row) => row.status === 'skipped').length },
      },
    });
    const remaining = await tx.leadImportBatch.count({
      where: { jobId: input.batch.jobId, status: { in: ['QUEUED', 'PROCESSING'] } },
    });
    if (remaining === 0) {
      const failedCount = job.failedCount + input.failedCount;
      const createdAndLinked = job.createdCount + job.linkedCount + input.createdCount + input.linkedCount;
      const finalStatus = job.status === 'CANCELLING'
        ? 'CANCELLED'
        : failedCount === 0 ? 'COMPLETED' : createdAndLinked > 0 ? 'PARTIAL' : 'FAILED';
      await tx.leadImportJob.update({
        where: { id: job.id },
        data: { status: finalStatus, completedAt: new Date() },
      });
    }
    return true;
  });
}

async function retryOrFailBatch(batch: ClaimedBatch, error: unknown) {
  const retry = batch.attempts < MAX_ATTEMPTS && isRetryable(error);
  if (retry) {
    console.error(`Lead import job ${batch.jobId}, batch ${batch.id} failed and will be retried:`, error);
    await prisma.leadImportBatch.updateMany({
      where: { id: batch.id, status: 'PROCESSING', attempts: batch.attempts },
      data: {
        status: 'QUEUED',
        lockedAt: null,
        nextAttemptAt: new Date(Date.now() + Math.min(60_000, 2 ** batch.attempts * 1000)),
      },
    });
    return;
  }
  const job = await prisma.leadImportJob.findUnique({
    where: { id: batch.jobId },
    select: { id: true, tenantId: true, createdById: true },
  });
  if (!job) {
    await prisma.leadImportBatch.updateMany({
      where: { id: batch.id, status: 'PROCESSING', attempts: batch.attempts },
      data: { status: 'FAILED', lockedAt: null },
    });
    return;
  }
  let entries: BatchEntry[];
  try {
    entries = decodeBatchPayload(batch.payload, job);
  } catch (decodeError) {
    const message = decodeError instanceof Error ? decodeError.message : 'Invalid lead import batch payload.';
    console.error(`Lead import batch ${batch.id} payload could not be decoded: ${message}`);
    const rowResults: ImportRowResult[] = Array.isArray(batch.payload)
      ? batch.payload.flatMap((entry) =>
          isRecord(entry) && typeof entry.index === 'number' && Number.isSafeInteger(entry.index)
            ? [{
                index: entry.index,
                row: entry.index + 2,
                status: 'failed' as const,
                error: 'Stored import batch could not be decoded.',
                safeToRetry: true,
              }]
            : [],
        )
      : [];
    await appendResultsAndUpdateJob({
      batch,
      rowResults,
      status: 'FAILED',
      processedCount: Array.isArray(batch.payload) ? batch.payload.length : 0,
      createdCount: 0,
      linkedCount: 0,
      failedCount: Array.isArray(batch.payload) ? batch.payload.length : 1,
    });
    return;
  }
  const rowResults = mapFailedRows(entries, error);
  console.error(`Lead import job ${job.id}, batch ${batch.id} failed after retries:`, error);
  await appendResultsAndUpdateJob({
    batch,
    rowResults,
    status: 'FAILED',
    createdCount: 0,
    linkedCount: 0,
    failedCount: rowResults.length,
  });
}

export async function processNextLeadImportBatch(slot = 'manual') {
  const batch = await claimBatch();
  if (!batch) return false;
  const job = await prisma.leadImportJob.findUnique({
    where: { id: batch.jobId },
    select: { id: true, tenantId: true, createdById: true },
  });
  if (!job) {
    await prisma.leadImportBatch.updateMany({
      where: { id: batch.id, status: 'PROCESSING', attempts: batch.attempts },
      data: { status: 'FAILED', lockedAt: null },
    });
    return true;
  }
  const startedAt = new Date();
  const startedAtMs = Date.now();
  let entries: BatchEntry[] = [];
  try {
    entries = decodeBatchPayload(batch.payload, job);
    const firstSpreadsheetRow = entries.length ? Math.min(...entries.map((entry) => entry.index)) + 2 : 0;
    const lastSpreadsheetRow = entries.length ? Math.max(...entries.map((entry) => entry.index)) + 2 : 0;
    console.info(JSON.stringify({
      event: 'lead_import_slot_started',
      jobId: job.id,
      batchNumber: batch.batchNumber,
      slot,
      rowRange: [firstSpreadsheetRow, lastSpreadsheetRow],
      startedAt: startedAt.toISOString(),
    }));
    const results = await processLeadEnquiryBatch(entries.map((entry) => entry.input), { rejectDuplicates: true });
    const rowResults = mapSuccessfulRows(entries, results);
    const createdCount = results.filter((result, index) =>
      result.action === 'NEW_LEAD'
      || (result.action === 'IDEMPOTENT_REPLAY' && result.lead?.importJobId === job.id && entries[index].input.enquiry.originalSubmissionId?.startsWith('IMPORT:')),
    ).length;
    const failedCount = rowResults.filter((result) => result.status === 'failed').length;
    const skippedCount = rowResults.filter((result) => result.status === 'skipped').length;
    const committed = await appendResultsAndUpdateJob({
      batch,
      rowResults,
      status: 'COMPLETED',
      createdCount,
      linkedCount: results.length - createdCount - failedCount - skippedCount,
      failedCount,
    });
    const logData = {
      jobId: job.id,
      batchNumber: batch.batchNumber,
      slot,
      rowRange: [firstSpreadsheetRow, lastSpreadsheetRow],
      startedAt: startedAt.toISOString(),
      durationMs: Date.now() - startedAtMs,
      insertedCount: createdCount,
      linkedCount: results.length - createdCount - failedCount - skippedCount,
      failedCount,
      skippedCount,
    };
    console.info(JSON.stringify({
      event: committed ? 'lead_import_batch_completed' : 'lead_import_batch_superseded',
      ...logData,
    }));
    console.info(JSON.stringify({ event: 'lead_import_slot_finished', ...logData }));
  } catch (error) {
    await retryOrFailBatch(batch, error);
    const firstSpreadsheetRow = entries.length ? Math.min(...entries.map((entry) => entry.index)) + 2 : 0;
    const lastSpreadsheetRow = entries.length ? Math.max(...entries.map((entry) => entry.index)) + 2 : 0;
    const failureCount = entries.length;
    const logData = {
      jobId: job.id,
      batchNumber: batch.batchNumber,
      slot,
      rowRange: [firstSpreadsheetRow, lastSpreadsheetRow],
      startedAt: startedAt.toISOString(),
      durationMs: Date.now() - startedAtMs,
      insertedCount: 0,
      failedCount: failureCount,
      error: error instanceof Error ? error.message : 'Unknown batch failure',
    };
    console.error(JSON.stringify({ event: 'lead_import_batch_failed', ...logData }));
    console.info(JSON.stringify({ event: 'lead_import_slot_finished', ...logData }));
  }
  return true;
}

export async function startLeadImportWorker(concurrency = 4) {
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 32) {
    throw new Error('Lead import worker concurrency must be between 1 and 32.');
  }
  let stopping = false;
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const run = async (slot: number) => {
    while (!stopping) {
      try {
        if (!(await processNextLeadImportBatch(`worker-${slot}`))) await sleep(IDLE_POLL_MS);
      } catch (error) {
        console.error('Lead import worker polling failed:', error instanceof Error ? error.message : 'unknown error');
        await sleep(IDLE_POLL_MS);
      }
    }
  };
  const workers = Array.from({ length: concurrency }, (_, index) => run(index + 1));
  return async () => {
    stopping = true;
    await Promise.all(workers);
  };
}
