DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "RRQueueMember"
    GROUP BY "tenantId", "userId"
    HAVING bool_or("isAvailable") AND NOT bool_and("isAvailable")
  ) THEN
    RAISE EXCEPTION 'Cannot migrate WorkMode: a user has conflicting round-robin availability values';
  END IF;
END $$;

ALTER TABLE "User" ADD COLUMN "workMode" BOOLEAN NOT NULL DEFAULT true;

UPDATE "User" AS u
SET "workMode" = m."isAvailable"
FROM (
  SELECT "tenantId", "userId", bool_and("isAvailable") AS "isAvailable"
  FROM "RRQueueMember"
  GROUP BY "tenantId", "userId"
) AS m
WHERE u."tenantId" = m."tenantId" AND u."id" = m."userId";
