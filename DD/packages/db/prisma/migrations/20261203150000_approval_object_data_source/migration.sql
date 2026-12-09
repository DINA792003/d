ALTER TABLE "ObjectDefinition" ADD COLUMN "approvalDataSource" TEXT;
ALTER TABLE "ObjectDefinition" ADD CONSTRAINT "ObjectDefinition_approvalDataSource_check"
  CHECK ("approvalDataSource" IS NULL OR "approvalDataSource" IN ('MIS', 'FINANCE'));
