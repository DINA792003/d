CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- CreateIndex
CREATE INDEX "Lead_leadNumber_trgm_idx" ON "Lead" USING GIN ("leadNumber" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Lead_firstName_trgm_idx" ON "Lead" USING GIN ("firstName" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Lead_lastName_trgm_idx" ON "Lead" USING GIN ("lastName" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Lead_email_trgm_idx" ON "Lead" USING GIN ("email" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Lead_phone_trgm_idx" ON "Lead" USING GIN ("phone" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Lead_company_trgm_idx" ON "Lead" USING GIN ("company" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Lead_title_trgm_idx" ON "Lead" USING GIN ("title" gin_trgm_ops);

