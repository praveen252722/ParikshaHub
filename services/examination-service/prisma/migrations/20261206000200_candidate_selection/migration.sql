-- Centre address is printed on the admit card and shown during selection.
ALTER TABLE "Centre" ADD COLUMN "address" TEXT;

-- Snapshot fields copied from the application event so the examination
-- service can render the admit card without querying another service.
ALTER TABLE "CandidateSnapshot"
  ADD COLUMN "fatherName" TEXT,
  ADD COLUMN "address" TEXT,
  ADD COLUMN "residentialDistrict" TEXT,
  ADD COLUMN "educationalQualification" TEXT,
  ADD COLUMN "groundFloorRequired" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "recruitmentId" TEXT,
  ADD COLUMN "recruitmentTitle" TEXT,
  ADD COLUMN "notificationNumber" TEXT,
  ADD COLUMN "department" TEXT;

-- Separate accessibility counters make candidate self-selection concurrency-safe.
ALTER TABLE "CentreShiftCapacity"
  ADD COLUMN "allocatedGroundFloor" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "allocatedScribe" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "Allocation"
  ADD COLUMN "selectedByCandidate" BOOLEAN NOT NULL DEFAULT false;
