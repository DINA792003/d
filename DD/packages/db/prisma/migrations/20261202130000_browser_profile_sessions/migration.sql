ALTER TABLE "user_sessions"
ADD COLUMN IF NOT EXISTS "impersonationId" TEXT,
ADD COLUMN IF NOT EXISTS "impersonatedById" TEXT;
