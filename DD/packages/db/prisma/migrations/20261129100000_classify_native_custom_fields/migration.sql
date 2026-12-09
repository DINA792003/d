BEGIN;

ALTER TABLE "FieldDefinition" ADD COLUMN "isNativeField" BOOLEAN NOT NULL DEFAULT false;

UPDATE "FieldDefinition" AS field
SET "isNativeField" = true, "isCustomField" = true, "isStandardField" = false
FROM "ObjectDefinition" AS object
WHERE field."objectId" = object.id
  AND field."tenantId" = object."tenantId"
  AND object."objectType" = 'standard'
  AND lower(object.name) IN ('calldetail', 'paymentinstallment', 'receipt', 'task', 'quotation')
  AND field."isStandardField" = true
  AND field."isSystemField" = false
  AND lower(field.name) NOT IN (
    'id', 'tenantid', 'createdat', 'updatedat', 'createdbyid', 'lastmodifiedbyid',
    'sf_createdbyid', 'sf_lastmodifiedbyid'
  );

COMMIT;
