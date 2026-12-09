ALTER TYPE "BookingStage" ADD VALUE IF NOT EXISTS 'BLOCKED';

UPDATE "PicklistValue" AS pick
SET "displayOrder" = CASE pick.value
  WHEN 'NEW_BOOKING' THEN 0
  WHEN 'WELCOME_CALL' THEN 1
  WHEN 'WELCOME_MAIL_RECEIPT_SENT' THEN 2
  WHEN 'PARENT_DOCUMENT_SENT' THEN 3
  WHEN 'QUERIES' THEN 4
  WHEN 'BLOCKED' THEN 5
  WHEN 'REGISTERED' THEN 6
  WHEN 'CANCELLED' THEN 7
  ELSE pick."displayOrder"
END
FROM "FieldDefinition" AS field
JOIN "ObjectDefinition" AS object ON field."objectId" = object.id
WHERE pick."fieldId" = field.id
  AND object.name = 'Booking'
  AND field.name = 'bookingStage'
  AND pick.value IN (
    'NEW_BOOKING',
    'WELCOME_CALL',
    'WELCOME_MAIL_RECEIPT_SENT',
    'PARENT_DOCUMENT_SENT',
    'QUERIES',
    'BLOCKED',
    'REGISTERED',
    'CANCELLED'
  );

INSERT INTO "PicklistValue" (
  id, "tenantId", "fieldId", label, value, "isActive", "isDefault", "displayOrder"
)
SELECT
  'blocked-' || md5(field.id || ':booking-stage'),
  field."tenantId",
  field.id,
  'Blocked',
  'BLOCKED',
  true,
  false,
  5
FROM "FieldDefinition" AS field
JOIN "ObjectDefinition" AS object ON field."objectId" = object.id
WHERE object.name = 'Booking'
  AND field.name = 'bookingStage'
ON CONFLICT ("fieldId", value)
DO UPDATE SET label = EXCLUDED.label, "isActive" = true, "displayOrder" = EXCLUDED."displayOrder";
