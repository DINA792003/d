-- Tenant-managed payment plan templates. Additive only: existing quotations keep
-- their own paymentPlan JSON snapshot and are not modified.
CREATE TABLE "PaymentPlanTemplate" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "description" VARCHAR(500),
  "isActive" BOOLEAN NOT NULL DEFAULT false,
  "isDefault" BOOLEAN NOT NULL DEFAULT false,
  "availableInQuotations" BOOLEAN NOT NULL DEFAULT true,
  "createdById" TEXT,
  "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PaymentPlanTemplate_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PaymentPlanTemplate_default_requires_active" CHECK (NOT "isDefault" OR "isActive")
);

CREATE TABLE "PaymentPlanMilestone" (
  "id" TEXT NOT NULL,
  "planId" TEXT NOT NULL,
  "position" INTEGER NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "percentage" DECIMAL(5,2) NOT NULL,
  "dueDays" INTEGER NOT NULL DEFAULT 0,
  "description" VARCHAR(300),
  CONSTRAINT "PaymentPlanMilestone_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PaymentPlanMilestone_percentage_range" CHECK ("percentage" > 0 AND "percentage" <= 100),
  CONSTRAINT "PaymentPlanMilestone_dueDays_range" CHECK ("dueDays" >= 0 AND "dueDays" <= 3650)
);

CREATE UNIQUE INDEX "PaymentPlanTemplate_tenantId_name_key" ON "PaymentPlanTemplate"("tenantId", "name");
CREATE INDEX "PaymentPlanTemplate_tenantId_isActive_idx" ON "PaymentPlanTemplate"("tenantId", "isActive");
CREATE UNIQUE INDEX "PaymentPlanTemplate_one_default_per_tenant" ON "PaymentPlanTemplate"("tenantId") WHERE "isDefault";
CREATE UNIQUE INDEX "PaymentPlanMilestone_planId_position_key" ON "PaymentPlanMilestone"("planId", "position");
CREATE UNIQUE INDEX "PaymentPlanMilestone_planId_name_key" ON "PaymentPlanMilestone"("planId", "name");

ALTER TABLE "PaymentPlanTemplate" ADD CONSTRAINT "PaymentPlanTemplate_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PaymentPlanMilestone" ADD CONSTRAINT "PaymentPlanMilestone_planId_fkey"
  FOREIGN KEY ("planId") REFERENCES "PaymentPlanTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Quotation" ADD COLUMN "paymentPlanTemplateId" TEXT;
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_paymentPlanTemplateId_fkey"
  FOREIGN KEY ("paymentPlanTemplateId") REFERENCES "PaymentPlanTemplate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Quotation_paymentPlanTemplateId_idx" ON "Quotation"("paymentPlanTemplateId");
