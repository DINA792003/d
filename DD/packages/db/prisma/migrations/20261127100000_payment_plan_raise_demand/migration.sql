-- Per-milestone Raise Demand toggle. Additive; defaults to disabled for all existing milestones.
ALTER TABLE "PaymentPlanMilestone" ADD COLUMN "raiseDemandEnabled" BOOLEAN NOT NULL DEFAULT false;
