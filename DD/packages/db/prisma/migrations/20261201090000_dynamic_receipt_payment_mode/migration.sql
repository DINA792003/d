UPDATE "FieldDefinition" field
SET "fieldType" = 'picklist',
    "defaultValue" = 'Bank Transfer',
    "updatedAt" = now()
FROM "ObjectDefinition" object
WHERE object."id" = field."objectId"
  AND object."name" = 'Receipt'
  AND field."name" = 'paymentMode';

INSERT INTO "PicklistValue" (
  "id", "tenantId", "fieldId", "label", "value", "isActive", "isDefault", "displayOrder", "createdAt"
)
SELECT
  md5(random()::TEXT || clock_timestamp()::TEXT),
  field."tenantId",
  field."id",
  options.label,
  options.value,
  TRUE,
  options.value = 'Bank Transfer',
  options.display_order,
  now()
FROM "FieldDefinition" field
JOIN "ObjectDefinition" object
  ON object."id" = field."objectId"
 AND object."name" = 'Receipt'
JOIN (
  VALUES
    ('Cash', 'Cash', 0),
    ('Cheque', 'Cheque', 1),
    ('Bank Transfer', 'Bank Transfer', 2),
    ('UPI', 'UPI', 3),
    ('Card', 'Card', 4),
    ('Other', 'Other', 5)
) AS options(label, value, display_order)
  ON TRUE
WHERE field."name" = 'paymentMode'
  AND field."fieldType" = 'picklist'
ON CONFLICT ("fieldId", "value") DO UPDATE
SET "label" = EXCLUDED."label",
    "isActive" = TRUE,
    "isDefault" = EXCLUDED."isDefault",
    "displayOrder" = EXCLUDED."displayOrder";
