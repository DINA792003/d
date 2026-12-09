ALTER TYPE "BookingStage" ADD VALUE IF NOT EXISTS 'REGISTERED';
ALTER TYPE "UnitStatus" ADD VALUE IF NOT EXISTS 'REGISTERED';

UPDATE "FieldDefinition" AS field
SET "fieldType" = 'date',
    "description" = 'Date',
    "helpText" = 'Date the unit was registered.',
    "filterable" = true
FROM "ObjectDefinition" AS object
WHERE field."objectId" = object.id
  AND object.name = 'Unit'
  AND field.name = 'Registration_Date__c';

UPDATE "FieldDefinition" AS field
SET editable = false
FROM "ObjectDefinition" AS object
WHERE field."objectId" = object.id
  AND object.name = 'Booking'
  AND field.name IN ('registrationDate', 'registrationDone');

INSERT INTO "FieldDefinition" (
  id, "tenantId", "objectId", name, label, "fieldType", editable,
  "isCustomField", "isStandardField", searchable, sortable, filterable,
  "displayOrder", "createdBy", "updatedAt"
)
SELECT
  'regno-' || md5(object.id || ':registrationNumber'),
  object."tenantId",
  object.id,
  'registrationNumber',
  'Registration No.',
  'text',
  false,
  true,
  false,
  true,
  true,
  true,
  COALESCE((
    SELECT MAX(field."displayOrder") + 1
    FROM "FieldDefinition" AS field
    WHERE field."objectId" = object.id
      AND field.name = 'registrationDate'
  ), 0),
  object."createdBy",
  CURRENT_TIMESTAMP
FROM "ObjectDefinition" AS object
WHERE object.name = 'Booking'
  AND NOT EXISTS (
    SELECT 1 FROM "FieldDefinition" AS field
    WHERE field."objectId" = object.id AND field.name = 'registrationNumber'
  );

INSERT INTO "FieldDefinition" (
  id, "tenantId", "objectId", name, label, "fieldType", editable,
  "isCustomField", "isStandardField", searchable, sortable, filterable,
  "displayOrder", "createdBy", "updatedAt"
)
SELECT
  'regtime-' || md5(object.id || ':registrationTime'),
  object."tenantId",
  object.id,
  'registrationTime',
  'Registration Time',
  'text',
  false,
  true,
  false,
  true,
  true,
  true,
  COALESCE((
    SELECT MAX(field."displayOrder") + 2
    FROM "FieldDefinition" AS field
    WHERE field."objectId" = object.id
      AND field.name = 'registrationDate'
  ), 0),
  object."createdBy",
  CURRENT_TIMESTAMP
FROM "ObjectDefinition" AS object
WHERE object.name = 'Booking'
  AND NOT EXISTS (
    SELECT 1 FROM "FieldDefinition" AS field
    WHERE field."objectId" = object.id AND field.name = 'registrationTime'
  );

UPDATE "PicklistValue" AS pick
SET "displayOrder" = 6
FROM "FieldDefinition" AS field
JOIN "ObjectDefinition" AS object ON field."objectId" = object.id
WHERE pick."fieldId" = field.id
  AND object.name = 'Booking'
  AND field.name = 'bookingStage'
  AND pick.value = 'CANCELLED';

INSERT INTO "PicklistValue" (
  id, "tenantId", "fieldId", label, value, "isActive", "isDefault", "displayOrder"
)
SELECT
  'registered-' || md5(field.id || ':booking-stage'),
  field."tenantId",
  field.id,
  'Registered',
  'REGISTERED',
  true,
  false,
  5
FROM "FieldDefinition" AS field
JOIN "ObjectDefinition" AS object ON field."objectId" = object.id
WHERE object.name = 'Booking'
  AND field.name = 'bookingStage'
ON CONFLICT ("fieldId", value)
DO UPDATE SET label = EXCLUDED.label, "isActive" = true, "displayOrder" = EXCLUDED."displayOrder";

UPDATE "PicklistValue" AS pick
SET "displayOrder" = pick."displayOrder" + 1
FROM "FieldDefinition" AS field
JOIN "ObjectDefinition" AS object ON field."objectId" = object.id
WHERE pick."fieldId" = field.id
  AND object.name = 'Unit'
  AND field.name = 'Status__c'
  AND pick.value IN ('HOLD', 'SOLD', 'BLOCKED');

INSERT INTO "PicklistValue" (
  id, "tenantId", "fieldId", label, value, "isActive", "isDefault", "displayOrder"
)
SELECT
  'registered-' || md5(field.id || ':unit-status'),
  field."tenantId",
  field.id,
  'REGISTERED',
  'REGISTERED',
  true,
  false,
  3
FROM "FieldDefinition" AS field
JOIN "ObjectDefinition" AS object ON field."objectId" = object.id
WHERE object.name = 'Unit'
  AND field.name = 'Status__c'
ON CONFLICT ("fieldId", value)
DO UPDATE SET label = EXCLUDED.label, "isActive" = true, "displayOrder" = EXCLUDED."displayOrder";
