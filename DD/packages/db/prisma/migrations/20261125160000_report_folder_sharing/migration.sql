BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "ReportFolderShare" s
    LEFT JOIN "ReportFolder" f ON f."id" = s."folderId"
    WHERE (s."userId" IS NULL) = (s."roleId" IS NULL)
       OR f."id" IS NULL OR f."tenantId" <> s."tenantId"
       OR s."accessLevel" NOT IN ('VIEWER', 'EDITOR', 'VIEW', 'EDIT', 'MANAGE')
  ) THEN
    RAISE EXCEPTION 'Cannot migrate report folder shares: ambiguous principal, tenant mismatch, or unknown access level. Review existing shares without deleting business data.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "ReportFolderShare"
    GROUP BY "folderId", CASE WHEN "userId" IS NOT NULL THEN 'USER' ELSE 'ROLE' END,
      COALESCE("userId", "roleId")
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Cannot migrate report folder shares: duplicate legacy shares require review.';
  END IF;
END $$;

ALTER TABLE "ReportFolder" ADD COLUMN "parentId" TEXT;
ALTER TABLE "ReportFolder" ADD CONSTRAINT "ReportFolder_parentId_fkey"
  FOREIGN KEY ("parentId") REFERENCES "ReportFolder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "ReportFolder_tenantId_parentId_idx" ON "ReportFolder"("tenantId", "parentId");

ALTER TABLE "ReportFolderShare" ADD COLUMN "principalType" TEXT, ADD COLUMN "principalId" TEXT;
UPDATE "ReportFolderShare"
SET "principalType" = CASE WHEN "userId" IS NOT NULL THEN 'USER' ELSE 'ROLE' END,
    "principalId" = COALESCE("userId", "roleId"),
    "accessLevel" = CASE "accessLevel" WHEN 'VIEWER' THEN 'VIEW' WHEN 'EDITOR' THEN 'EDIT' ELSE "accessLevel" END;
ALTER TABLE "ReportFolderShare"
  ALTER COLUMN "principalType" SET NOT NULL,
  ALTER COLUMN "principalId" SET NOT NULL,
  ALTER COLUMN "accessLevel" SET DEFAULT 'VIEW',
  ADD CONSTRAINT "ReportFolderShare_accessLevel_check" CHECK ("accessLevel" IN ('VIEW', 'EDIT', 'MANAGE')),
  ADD CONSTRAINT "ReportFolderShare_principal_check" CHECK (
    ("principalType" = 'USER' AND "userId" = "principalId" AND "userId" IS NOT NULL AND "roleId" IS NULL)
    OR ("principalType" IN ('ROLE', 'ROLE_SUBORDINATES') AND "roleId" = "principalId" AND "roleId" IS NOT NULL AND "userId" IS NULL)
    OR ("principalType" = 'GROUP' AND "userId" IS NULL AND "roleId" IS NULL)
  );
CREATE UNIQUE INDEX "ReportFolderShare_folderId_principalType_principalId_key"
  ON "ReportFolderShare"("folderId", "principalType", "principalId");

COMMIT;
