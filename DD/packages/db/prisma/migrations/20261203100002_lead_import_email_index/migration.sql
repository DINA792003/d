CREATE INDEX CONCURRENTLY IF NOT EXISTS "Lead_import_email_values_gin"
ON "Lead" USING GIN ("crm_import_email_values"("email", "secondaryEmail", "tertiaryEmail", "alternateEmail"));
