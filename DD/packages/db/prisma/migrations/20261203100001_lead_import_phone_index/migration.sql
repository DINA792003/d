CREATE INDEX CONCURRENTLY IF NOT EXISTS "Lead_import_phone_digits_gin"
ON "Lead" USING GIN ("crm_import_phone_digits"("phone", "mobile", "secondaryPhone", "tertiaryPhone"));
