-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "KeyStatus" AS ENUM ('ACTIVE', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "BatchStatus" AS ENUM ('RECEIVED', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "SheetStatus" AS ENUM ('RECEIVED', 'IDENTIFIED', 'SCORED', 'REJECTED', 'DUPLICATE');

-- CreateEnum
CREATE TYPE "AttendanceStatus" AS ENUM ('PRESENT', 'ABSENT');

-- CreateEnum
CREATE TYPE "RunStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "PublicationStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'SUPERSEDED');

-- CreateTable
CREATE TABLE "CandidateRef" (
    "applicationId" TEXT NOT NULL,
    "applicationNumber" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "dob" TIMESTAMP(3) NOT NULL,
    "mobile" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "isPwd" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CandidateRef_pkey" PRIMARY KEY ("applicationId")
);

-- CreateTable
CREATE TABLE "AnswerKeyVersion" (
    "id" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "KeyStatus" NOT NULL DEFAULT 'ACTIVE',
    "questions" JSONB NOT NULL,
    "questionsCount" INTEGER NOT NULL,
    "contentHash" TEXT NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "supersededAt" TIMESTAMP(3),

    CONSTRAINT "AnswerKeyVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScanBatch" (
    "id" TEXT NOT NULL,
    "hubId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "status" "BatchStatus" NOT NULL DEFAULT 'RECEIVED',
    "sheetsReceived" INTEGER NOT NULL DEFAULT 0,
    "sheetsExpected" INTEGER NOT NULL DEFAULT 0,
    "sheetsScored" INTEGER NOT NULL DEFAULT 0,
    "sheetsRejected" INTEGER NOT NULL DEFAULT 0,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "error" TEXT,

    CONSTRAINT "ScanBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnswerSheet" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "sheetCode" TEXT NOT NULL,
    "applicationId" TEXT,
    "shiftId" TEXT NOT NULL,
    "status" "SheetStatus" NOT NULL DEFAULT 'RECEIVED',
    "answers" JSONB NOT NULL,
    "rawCenti" INTEGER,
    "correctCount" INTEGER,
    "wrongCount" INTEGER,
    "blankCount" INTEGER,
    "droppedCount" INTEGER,
    "keyVersionId" TEXT,
    "imageKey" TEXT,
    "rejectionReason" TEXT,
    "scoredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnswerSheet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Attendance" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "status" "AttendanceStatus" NOT NULL,
    "source" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Attendance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NormalisationRun" (
    "id" TEXT NOT NULL,
    "status" "RunStatus" NOT NULL DEFAULT 'QUEUED',
    "versionHash" TEXT,
    "candidateCount" INTEGER NOT NULL DEFAULT 0,
    "skippedCount" INTEGER NOT NULL DEFAULT 0,
    "overallMeanMarks" DOUBLE PRECISION,
    "overallSdMarks" DOUBLE PRECISION,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NormalisationRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NormalisationEntry" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "rawCenti" INTEGER NOT NULL,
    "normalisedCenti" INTEGER NOT NULL,
    "wrongCount" INTEGER NOT NULL,
    "dob" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NormalisationEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MeritList" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "candidateCount" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MeritList_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResultPublication" (
    "id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "status" "PublicationStatus" NOT NULL DEFAULT 'DRAFT',
    "normalisationId" TEXT NOT NULL,
    "meritListId" TEXT NOT NULL,
    "resultCount" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResultPublication_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResultRecord" (
    "id" TEXT NOT NULL,
    "publicationId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "rank" INTEGER NOT NULL,
    "rawCenti" INTEGER NOT NULL,
    "normalisedCenti" INTEGER NOT NULL,
    "wrongCount" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUALIFIED',

    CONSTRAINT "ResultRecord_pkey" PRIMARY KEY ("id")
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
CREATE UNIQUE INDEX "CandidateRef_applicationNumber_key" ON "CandidateRef"("applicationNumber");

-- CreateIndex
CREATE INDEX "AnswerKeyVersion_shiftId_status_idx" ON "AnswerKeyVersion"("shiftId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "AnswerKeyVersion_shiftId_version_key" ON "AnswerKeyVersion"("shiftId", "version");

-- CreateIndex
CREATE INDEX "ScanBatch_hubId_receivedAt_idx" ON "ScanBatch"("hubId", "receivedAt");

-- CreateIndex
CREATE INDEX "ScanBatch_status_idx" ON "ScanBatch"("status");

-- CreateIndex
CREATE UNIQUE INDEX "AnswerSheet_sheetCode_key" ON "AnswerSheet"("sheetCode");

-- CreateIndex
CREATE INDEX "AnswerSheet_applicationId_idx" ON "AnswerSheet"("applicationId");

-- CreateIndex
CREATE INDEX "AnswerSheet_shiftId_status_idx" ON "AnswerSheet"("shiftId", "status");

-- CreateIndex
CREATE INDEX "AnswerSheet_batchId_idx" ON "AnswerSheet"("batchId");

-- CreateIndex
CREATE INDEX "Attendance_shiftId_status_idx" ON "Attendance"("shiftId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Attendance_applicationId_shiftId_key" ON "Attendance"("applicationId", "shiftId");

-- CreateIndex
CREATE INDEX "NormalisationRun_status_createdAt_idx" ON "NormalisationRun"("status", "createdAt");

-- CreateIndex
CREATE INDEX "NormalisationEntry_runId_normalisedCenti_idx" ON "NormalisationEntry"("runId", "normalisedCenti");

-- CreateIndex
CREATE UNIQUE INDEX "NormalisationEntry_runId_applicationId_key" ON "NormalisationEntry"("runId", "applicationId");

-- CreateIndex
CREATE UNIQUE INDEX "ResultPublication_revision_key" ON "ResultPublication"("revision");

-- CreateIndex
CREATE INDEX "ResultPublication_status_revision_idx" ON "ResultPublication"("status", "revision");

-- CreateIndex
CREATE INDEX "ResultRecord_publicationId_rank_idx" ON "ResultRecord"("publicationId", "rank");

-- CreateIndex
CREATE INDEX "ResultRecord_applicationId_idx" ON "ResultRecord"("applicationId");

-- CreateIndex
CREATE UNIQUE INDEX "ResultRecord_publicationId_applicationId_key" ON "ResultRecord"("publicationId", "applicationId");

-- CreateIndex
CREATE INDEX "OutboxEvent_publishedAt_occurredAt_idx" ON "OutboxEvent"("publishedAt", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProcessedEvent_consumer_eventId_key" ON "ProcessedEvent"("consumer", "eventId");

-- AddForeignKey
ALTER TABLE "AnswerSheet" ADD CONSTRAINT "AnswerSheet_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ScanBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnswerSheet" ADD CONSTRAINT "AnswerSheet_keyVersionId_fkey" FOREIGN KEY ("keyVersionId") REFERENCES "AnswerKeyVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NormalisationEntry" ADD CONSTRAINT "NormalisationEntry_runId_fkey" FOREIGN KEY ("runId") REFERENCES "NormalisationRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResultPublication" ADD CONSTRAINT "ResultPublication_normalisationId_fkey" FOREIGN KEY ("normalisationId") REFERENCES "NormalisationRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResultRecord" ADD CONSTRAINT "ResultRecord_publicationId_fkey" FOREIGN KEY ("publicationId") REFERENCES "ResultPublication"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Result and sheet invariant guards.
ALTER TABLE "AnswerSheet"
  ADD CONSTRAINT "AnswerSheet_rank_counts_nonnegative" CHECK (
    ("correctCount" IS NULL OR "correctCount" >= 0) AND
    ("wrongCount" IS NULL OR "wrongCount" >= 0) AND
    ("blankCount" IS NULL OR "blankCount" >= 0)
  );

ALTER TABLE "ResultRecord"
  ADD CONSTRAINT "ResultRecord_rank_positive" CHECK ("rank" > 0);

ALTER TABLE "NormalisationEntry"
  ADD CONSTRAINT "NormalisationEntry_wrong_nonnegative" CHECK ("wrongCount" >= 0);
