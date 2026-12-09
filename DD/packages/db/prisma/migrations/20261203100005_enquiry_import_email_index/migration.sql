CREATE INDEX CONCURRENTLY IF NOT EXISTS "Enquiry_import_email_values_gin"
ON "Enquiry" USING GIN ("crm_import_email_values"("email", "secondaryEmail", "tertiaryEmail"));
