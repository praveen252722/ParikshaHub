-- Extend candidates with the profile fields collected by the application form.
ALTER TABLE "Candidate"
  ADD COLUMN "fatherName" TEXT,
  ADD COLUMN "address" TEXT,
  ADD COLUMN "district" TEXT;

-- Recruitment-level fee and waiver configuration.
ALTER TABLE "RecruitmentNotification"
  ADD COLUMN "feePaise" INTEGER NOT NULL DEFAULT 50000,
  ADD COLUMN "waiverCategories" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "waiverForPwd" BOOLEAN NOT NULL DEFAULT true;

-- A candidate may now hold one application per recruitment.
DROP INDEX "Application_candidateId_key";

ALTER TABLE "Application"
  ADD COLUMN "recruitmentId" TEXT,
  ADD COLUMN "fatherName" TEXT,
  ADD COLUMN "address" TEXT,
  ADD COLUMN "district" TEXT,
  ADD COLUMN "educationalQualification" TEXT,
  ADD COLUMN "groundFloorRequired" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "photoKey" TEXT;

-- Mock-payment metadata. Existing gateway payments leave these null/false.
ALTER TABLE "Payment"
  ADD COLUMN "method" TEXT,
  ADD COLUMN "payerMobile" TEXT,
  ADD COLUMN "simulated" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX "Application_candidateId_recruitmentId_key"
  ON "Application"("candidateId", "recruitmentId");
CREATE UNIQUE INDEX "Application_candidateId_postId_key"
  ON "Application"("candidateId", "postId");
CREATE INDEX "Application_candidateId_idx" ON "Application"("candidateId");

ALTER TABLE "Application"
  ADD CONSTRAINT "Application_recruitmentId_fkey"
  FOREIGN KEY ("recruitmentId") REFERENCES "RecruitmentNotification"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
