-- Speeds up lead history (AuditLog by lead, newest first)
CREATE INDEX IF NOT EXISTS "AuditLog_leadId_createdAt_idx" ON "AuditLog"("leadId", "createdAt" DESC);
