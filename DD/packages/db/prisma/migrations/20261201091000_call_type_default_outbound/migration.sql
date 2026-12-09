UPDATE "FieldDefinition" field
SET "defaultValue" = 'OUTBOUND',
    "updatedAt" = now()
FROM "ObjectDefinition" object
WHERE object."id" = field."objectId"
  AND object."name" = 'CallDetail'
  AND field."name" = 'callType';

UPDATE "PicklistValue" picklist
SET "isDefault" = (picklist."value" = 'OUTBOUND')
FROM "FieldDefinition" field
JOIN "ObjectDefinition" object
  ON object."id" = field."objectId"
 AND object."name" = 'CallDetail'
WHERE field."name" = 'callType'
  AND picklist."fieldId" = field."id"
  AND picklist."value" IN ('INBOUND', 'OUTBOUND');
