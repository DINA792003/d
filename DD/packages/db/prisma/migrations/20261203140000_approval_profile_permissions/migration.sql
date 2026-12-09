BEGIN;

INSERT INTO "Permission" ("id", "name", "label", "module", "action", "isActive", "createdAt", "updatedAt")
VALUES
  ('perm_mis_approval_review', 'MIS_APPROVAL_REVIEW', 'Review MIS receipts and refunds', 'MIS_APPROVAL', 'REVIEW', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('perm_mis_cancellation_review', 'MIS_CANCELLATION_REVIEW', 'Review booking cancellations', 'MIS_CANCELLATION', 'REVIEW', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('perm_finance_approval_review', 'FINANCE_APPROVAL_REVIEW', 'Review Finance receipts', 'FINANCE_APPROVAL', 'REVIEW', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("name") DO UPDATE SET "isActive" = true;

INSERT INTO "UserProfilePermission" ("id", "profileId", "permissionId", "createdAt")
SELECT md5(random()::text || clock_timestamp()::text || profile."id" || permission."id"),
       profile."id", permission."id", CURRENT_TIMESTAMP
FROM "Profile" profile
JOIN "Permission" permission ON (
  (permission."name" = 'MIS_APPROVAL_REVIEW' AND lower(btrim(profile."name")) = 'mis quotation reviewer')
  OR (permission."name" = 'MIS_CANCELLATION_REVIEW' AND btrim(profile."name") ~* '^mis([[:space:]]|$)')
  OR (permission."name" = 'FINANCE_APPROVAL_REVIEW' AND btrim(profile."name") ~* '^finance([^[:alnum:]_]|$)')
  OR (profile."isAdmin" AND permission."name" IN ('MIS_APPROVAL_REVIEW', 'MIS_CANCELLATION_REVIEW', 'FINANCE_APPROVAL_REVIEW'))
)
ON CONFLICT ("profileId", "permissionId") DO NOTHING;

INSERT INTO "UserDirectPermission" ("id", "userId", "permissionId", "createdAt")
SELECT md5(random()::text || clock_timestamp()::text || reviewer."id" || permission."id"),
       reviewer."id", permission."id", CURRENT_TIMESTAMP
FROM "User" reviewer
JOIN "Permission" permission ON permission."name" = 'MIS_APPROVAL_REVIEW'
WHERE reviewer."id" = 'cmv6jn058000c39yie7zz67vg'
ON CONFLICT ("userId", "permissionId") DO NOTHING;

COMMIT;
