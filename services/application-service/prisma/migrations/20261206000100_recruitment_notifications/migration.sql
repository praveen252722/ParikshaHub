-- CreateEnum
CREATE TYPE "RecruitmentStatus" AS ENUM ('DRAFT', 'PUBLISHED');

-- CreateTable
CREATE TABLE "RecruitmentNotification" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "notificationNumber" TEXT NOT NULL,
    "department" TEXT NOT NULL,
    "totalVacancies" INTEGER NOT NULL,
    "applicationStartAt" TIMESTAMP(3) NOT NULL,
    "applicationEndAt" TIMESTAMP(3) NOT NULL,
    "examDate" TIMESTAMP(3) NOT NULL,
    "description" TEXT,
    "postId" TEXT,
    "acceptingApplications" BOOLEAN NOT NULL DEFAULT true,
    "status" "RecruitmentStatus" NOT NULL DEFAULT 'DRAFT',
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RecruitmentNotification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RecruitmentNotification_notificationNumber_key" ON "RecruitmentNotification"("notificationNumber");

-- CreateIndex
CREATE INDEX "RecruitmentNotification_status_publishedAt_idx" ON "RecruitmentNotification"("status", "publishedAt");

-- CreateIndex
CREATE INDEX "RecruitmentNotification_applicationEndAt_idx" ON "RecruitmentNotification"("applicationEndAt");
