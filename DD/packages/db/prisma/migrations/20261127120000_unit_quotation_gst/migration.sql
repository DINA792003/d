-- Additive GST support. Existing units and quotations default to 0% / 0 so their amounts are unchanged.
ALTER TABLE "Unit" ADD COLUMN "gst" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Quotation" ADD COLUMN "gstPercent" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Quotation" ADD COLUMN "gstAmount" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Unit" ADD CONSTRAINT "Unit_gst_range" CHECK ("gst" >= 0 AND "gst" <= 100);
