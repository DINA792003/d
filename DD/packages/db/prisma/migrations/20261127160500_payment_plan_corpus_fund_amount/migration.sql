ALTER TABLE "PaymentPlanTemplate"
ADD COLUMN "corpusFundAmount" DECIMAL(18,2);

ALTER TABLE "PaymentPlanTemplate"
ADD CONSTRAINT "PaymentPlanTemplate_corpusFundAmount_non_negative"
CHECK ("corpusFundAmount" IS NULL OR "corpusFundAmount" >= 0);
