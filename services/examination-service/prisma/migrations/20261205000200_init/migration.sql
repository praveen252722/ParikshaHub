-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "AllocationStatus" AS ENUM ('ACTIVE', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "AdmitCardStatus" AS ENUM ('QUEUED', 'GENERATING', 'READY', 'FAILED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "RunStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "District" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "District_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Centre" (
    "id" TEXT NOT NULL,
    "districtId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "capacity" INTEGER NOT NULL,
    "groundFloorSeats" INTEGER NOT NULL,
    "scribeSeats" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Centre_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Shift" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "examDay" INTEGER NOT NULL,
    "number" INTEGER NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Shift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CentreShiftCapacity" (
    "id" TEXT NOT NULL,
    "centreId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "capacity" INTEGER NOT NULL,
    "groundFloorSeats" INTEGER NOT NULL,
    "scribeSeats" INTEGER NOT NULL,
    "allocated" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "CentreShiftCapacity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CandidateSnapshot" (
    "applicationId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "applicationNumber" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "dob" TIMESTAMP(3) NOT NULL,
    "mobile" TEXT NOT NULL,
    "photoKey" TEXT,
    "category" TEXT NOT NULL,
    "isPwd" BOOLEAN NOT NULL,
    "scribeRequired" BOOLEAN NOT NULL,
    "districtPreference1" TEXT NOT NULL,
    "districtPreference2" TEXT NOT NULL,
    "districtPreference3" TEXT NOT NULL,
    "applicationTime" TIMESTAMP(3) NOT NULL,
    "shiftId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CandidateSnapshot_pkey" PRIMARY KEY ("applicationId")
);

-- CreateTable
CREATE TABLE "Allocation" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "centreId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "seatNumber" INTEGER NOT NULL,
    "preferenceIndex" INTEGER NOT NULL,
    "needsGroundFloor" BOOLEAN NOT NULL DEFAULT false,
    "needsScribe" BOOLEAN NOT NULL DEFAULT false,
    "status" "AllocationStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Allocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AllocationHistory" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "centreId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "seatNumber" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AllocationHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AllocationRun" (
    "id" TEXT NOT NULL,
    "planHash" TEXT,
    "assignments" INTEGER NOT NULL DEFAULT 0,
    "unallocated" INTEGER NOT NULL DEFAULT 0,
    "status" "RunStatus" NOT NULL DEFAULT 'QUEUED',
    "error" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AllocationRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdmitCard" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "allocationId" TEXT NOT NULL,
    "status" "AdmitCardStatus" NOT NULL DEFAULT 'QUEUED',
    "objectKey" TEXT,
    "qrToken" TEXT NOT NULL,
    "checksum" TEXT,
    "issuedAt" TIMESTAMP(3),
    "supersededAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdmitCard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdmitCardRun" (
    "id" TEXT NOT NULL,
    "runId" TEXT,
    "reason" TEXT NOT NULL,
    "status" "RunStatus" NOT NULL DEFAULT 'QUEUED',
    "cursorApplicationId" TEXT,
    "total" INTEGER NOT NULL DEFAULT 0,
    "generated" INTEGER NOT NULL DEFAULT 0,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "AdmitCardRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CentreClosure" (
    "id" TEXT NOT NULL,
    "centreId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CentreClosure_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OutboxEvent" (
    "id" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "aggregateType" TEXT NOT NULL,
    "aggregateId" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "correlationId" TEXT NOT NULL,
    "producer" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publishedAt" TIMESTAMP(3),

    CONSTRAINT "OutboxEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProcessedEvent" (
    "id" TEXT NOT NULL,
    "consumer" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProcessedEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "District_code_key" ON "District"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Centre_code_key" ON "Centre"("code");

-- CreateIndex
CREATE INDEX "Centre_districtId_idx" ON "Centre"("districtId");

-- CreateIndex
CREATE UNIQUE INDEX "Shift_code_key" ON "Shift"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Shift_examDay_number_key" ON "Shift"("examDay", "number");

-- CreateIndex
CREATE INDEX "CentreShiftCapacity_shiftId_idx" ON "CentreShiftCapacity"("shiftId");

-- CreateIndex
CREATE UNIQUE INDEX "CentreShiftCapacity_centreId_shiftId_key" ON "CentreShiftCapacity"("centreId", "shiftId");

-- CreateIndex
CREATE UNIQUE INDEX "CandidateSnapshot_applicationNumber_key" ON "CandidateSnapshot"("applicationNumber");

-- CreateIndex
CREATE INDEX "CandidateSnapshot_applicationTime_idx" ON "CandidateSnapshot"("applicationTime");

-- CreateIndex
CREATE INDEX "CandidateSnapshot_shiftId_idx" ON "CandidateSnapshot"("shiftId");

-- CreateIndex
CREATE UNIQUE INDEX "Allocation_applicationId_key" ON "Allocation"("applicationId");

-- CreateIndex
CREATE INDEX "Allocation_centreId_shiftId_idx" ON "Allocation"("centreId", "shiftId");

-- CreateIndex
CREATE INDEX "Allocation_runId_idx" ON "Allocation"("runId");

-- CreateIndex
CREATE INDEX "AllocationHistory_applicationId_idx" ON "AllocationHistory"("applicationId");

-- CreateIndex
CREATE UNIQUE INDEX "AdmitCard_qrToken_key" ON "AdmitCard"("qrToken");

-- CreateIndex
CREATE INDEX "AdmitCard_applicationId_status_idx" ON "AdmitCard"("applicationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "AdmitCard_applicationId_version_key" ON "AdmitCard"("applicationId", "version");

-- CreateIndex
CREATE INDEX "OutboxEvent_publishedAt_occurredAt_idx" ON "OutboxEvent"("publishedAt", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProcessedEvent_consumer_eventId_key" ON "ProcessedEvent"("consumer", "eventId");

-- AddForeignKey
ALTER TABLE "Centre" ADD CONSTRAINT "Centre_districtId_fkey" FOREIGN KEY ("districtId") REFERENCES "District"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CentreShiftCapacity" ADD CONSTRAINT "CentreShiftCapacity_centreId_fkey" FOREIGN KEY ("centreId") REFERENCES "Centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CentreShiftCapacity" ADD CONSTRAINT "CentreShiftCapacity_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Allocation" ADD CONSTRAINT "Allocation_centreId_fkey" FOREIGN KEY ("centreId") REFERENCES "Centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Allocation" ADD CONSTRAINT "Allocation_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdmitCard" ADD CONSTRAINT "AdmitCard_allocationId_fkey" FOREIGN KEY ("allocationId") REFERENCES "Allocation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CentreClosure" ADD CONSTRAINT "CentreClosure_centreId_fkey" FOREIGN KEY ("centreId") REFERENCES "Centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Invariant guards that Prisma cannot express as schema attributes.
ALTER TABLE "CentreShiftCapacity"
  ADD CONSTRAINT "CentreShiftCapacity_nonnegative" CHECK ("allocated" >= 0),
  ADD CONSTRAINT "CentreShiftCapacity_within_capacity" CHECK ("allocated" <= "capacity"),
  ADD CONSTRAINT "CentreShiftCapacity_groundfloor_within_capacity" CHECK ("groundFloorSeats" <= "capacity"),
  ADD CONSTRAINT "CentreShiftCapacity_scribe_within_capacity" CHECK ("scribeSeats" <= "capacity");

ALTER TABLE "Allocation"
  ADD CONSTRAINT "Allocation_seat_positive" CHECK ("seatNumber" > 0),
  ADD CONSTRAINT "Allocation_preference_range" CHECK ("preferenceIndex" BETWEEN 1 AND 3);
