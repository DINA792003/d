CREATE INDEX CONCURRENTLY IF NOT EXISTS "Enquiry_import_phone_digits_gin"
ON "Enquiry" USING GIN ("crm_import_phone_digits"("phone", "secondaryPhone", "tertiaryPhone"));
