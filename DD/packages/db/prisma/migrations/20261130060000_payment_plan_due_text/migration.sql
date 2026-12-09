ALTER TABLE "PaymentPlanMilestone"
  ALTER COLUMN "dueDays" DROP NOT NULL,
  ADD COLUMN "dueText" VARCHAR(300);
