-- Salesforce Call_Detail__c fields set by CallDetailTriggerHandler (before insert / before update / after update)
ALTER TABLE "CallDetail" ADD COLUMN "ownersTlId" TEXT;
ALTER TABLE "CallDetail" ADD COLUMN "ownersManagerId" TEXT;
ALTER TABLE "CallDetail" ADD COLUMN "inboundCallType" VARCHAR(50);
ALTER TABLE "CallDetail" ADD COLUMN "isCalledBack" BOOLEAN NOT NULL DEFAULT false;
