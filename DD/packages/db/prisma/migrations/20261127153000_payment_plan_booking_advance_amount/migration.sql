ALTER TABLE "PaymentPlanTemplate"
ADD COLUMN "bookingAdvanceAmount" DECIMAL(18,2);

ALTER TABLE "PaymentPlanTemplate"
ADD CONSTRAINT "PaymentPlanTemplate_bookingAdvanceAmount_non_negative"
CHECK ("bookingAdvanceAmount" IS NULL OR "bookingAdvanceAmount" >= 0);
