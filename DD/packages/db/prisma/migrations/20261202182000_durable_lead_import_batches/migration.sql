ALTER TABLE "LeadImportJob"
    ADD COLUMN "rowResults" JSONB NOT NULL DEFAULT '[]';

CREATE TABLE "LeadImportBatch" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "batchNumber" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "payload" JSONB NOT NULL,
    "result" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lockedAt" TIMESTAMP(3),
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeadImportBatch_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LeadImportBatch_jobId_batchNumber_key"
    ON "LeadImportBatch"("jobId", "batchNumber");

CREATE INDEX "LeadImportBatch_status_nextAttemptAt_createdAt_idx"
    ON "LeadImportBatch"("status", "nextAttemptAt", "createdAt");

ALTER TABLE "LeadImportBatch"
    ADD CONSTRAINT "LeadImportBatch_jobId_fkey"
    FOREIGN KEY ("jobId") REFERENCES "LeadImportJob"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
