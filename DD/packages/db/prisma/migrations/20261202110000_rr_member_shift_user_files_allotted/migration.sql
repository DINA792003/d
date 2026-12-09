-- Salesforce User.Shift_Time__c (on the CRM round-robin queue member) and User.Files_Allotted_to_CRM__c
ALTER TABLE "RRQueueMember" ADD COLUMN "shiftTime" VARCHAR(50);
ALTER TABLE "User" ADD COLUMN "filesAllottedToCrm" INTEGER NOT NULL DEFAULT 0;
