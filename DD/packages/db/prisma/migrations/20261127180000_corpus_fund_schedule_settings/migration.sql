ALTER TABLE "PaymentPlanTemplate" ADD COLUMN "corpusFundGstApplicable" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "PaymentPlanMilestone" ADD COLUMN "corpusFundAtHandover" BOOLEAN NOT NULL DEFAULT false;
