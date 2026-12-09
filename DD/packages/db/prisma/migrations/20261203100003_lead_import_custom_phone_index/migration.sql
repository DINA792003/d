CREATE INDEX CONCURRENTLY IF NOT EXISTS "Lead_import_custom_phone_digits_gin"
ON "Lead" USING GIN ("crm_import_custom_phone_digits"("customFields"));
