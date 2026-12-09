ALTER TABLE "LeadImportJob"
    ADD COLUMN "batchSize" INTEGER NOT NULL DEFAULT 100,
    ADD COLUMN "threads" INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN "processedCount" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "skippedCount" INTEGER NOT NULL DEFAULT 0;

CREATE INDEX "LeadImportBatch_status_lockedAt_idx"
    ON "LeadImportBatch"("status", "lockedAt");
