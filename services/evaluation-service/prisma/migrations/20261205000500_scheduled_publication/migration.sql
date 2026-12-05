-- Stage a publication for an announced minute. The row stays DRAFT until the
-- promotion path flips it to PUBLISHED, so lookups cannot see it early.
ALTER TABLE "ResultPublication" ADD COLUMN "scheduledAt" TIMESTAMP(3);

CREATE INDEX "ResultPublication_status_scheduledAt_idx"
    ON "ResultPublication"("status", "scheduledAt");
