CREATE TABLE "ActivityTaskLink" (
  "activityId" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "projectId" TEXT,
  "unitId" TEXT,
  CONSTRAINT "ActivityTaskLink_pkey" PRIMARY KEY ("activityId"),
  CONSTRAINT "ActivityTaskLink_one_target" CHECK (
    ("projectId" IS NOT NULL AND "unitId" IS NULL) OR
    ("projectId" IS NULL AND "unitId" IS NOT NULL)
  )
);

CREATE INDEX "ActivityTaskLink_tenantId_idx" ON "ActivityTaskLink"("tenantId");
CREATE INDEX "ActivityTaskLink_projectId_idx" ON "ActivityTaskLink"("projectId");
CREATE INDEX "ActivityTaskLink_unitId_idx" ON "ActivityTaskLink"("unitId");

ALTER TABLE "ActivityTaskLink" ADD CONSTRAINT "ActivityTaskLink_activityId_fkey"
  FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ActivityTaskLink" ADD CONSTRAINT "ActivityTaskLink_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ActivityTaskLink" ADD CONSTRAINT "ActivityTaskLink_unitId_fkey"
  FOREIGN KEY ("unitId") REFERENCES "Unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
