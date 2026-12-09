-- Salesforce Follow_up__c.Owner_s_TL__c / Owner_s_Manager__c (FollowUpTrigger.trigger:43-73)
ALTER TABLE "FollowUp" ADD COLUMN "ownersTlId" TEXT;
ALTER TABLE "FollowUp" ADD COLUMN "ownersManagerId" TEXT;
