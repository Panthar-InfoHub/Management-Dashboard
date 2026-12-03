-- CreateEnum
CREATE TYPE "IssueTrackerAccess" AS ENUM ('PROJECT', 'TEAM', 'PEOPLE');

-- CreateEnum
CREATE TYPE "IssueStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'TESTING', 'CLOSED', 'WONT_FIX');

-- CreateEnum
CREATE TYPE "IssueSeverity" AS ENUM ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW');

-- CreateTable
CREATE TABLE "IssueTracker" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "description" TEXT,
    "access" "IssueTrackerAccess" NOT NULL DEFAULT 'PEOPLE',
    "projectId" TEXT,
    "teamId" TEXT,
    "createdById" TEXT NOT NULL,
    "issueCounter" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IssueTracker_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IssueTrackerMember" (
    "trackerId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,

    CONSTRAINT "IssueTrackerMember_pkey" PRIMARY KEY ("trackerId","employeeId")
);

-- CreateTable
CREATE TABLE "Issue" (
    "id" TEXT NOT NULL,
    "trackerId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "status" "IssueStatus" NOT NULL DEFAULT 'OPEN',
    "severity" "IssueSeverity" NOT NULL DEFAULT 'MEDIUM',
    "reporterId" TEXT NOT NULL,
    "resolutionNote" TEXT,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Issue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_IssueAssignees" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_IssueAssignees_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE UNIQUE INDEX "IssueTracker_key_key" ON "IssueTracker"("key");

-- CreateIndex
CREATE INDEX "IssueTracker_projectId_idx" ON "IssueTracker"("projectId");

-- CreateIndex
CREATE INDEX "IssueTracker_teamId_idx" ON "IssueTracker"("teamId");

-- CreateIndex
CREATE INDEX "IssueTrackerMember_employeeId_idx" ON "IssueTrackerMember"("employeeId");

-- CreateIndex
CREATE INDEX "Issue_trackerId_status_idx" ON "Issue"("trackerId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Issue_trackerId_number_key" ON "Issue"("trackerId", "number");

-- CreateIndex
CREATE INDEX "_IssueAssignees_B_index" ON "_IssueAssignees"("B");

-- AddForeignKey
ALTER TABLE "IssueTracker" ADD CONSTRAINT "IssueTracker_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IssueTracker" ADD CONSTRAINT "IssueTracker_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IssueTracker" ADD CONSTRAINT "IssueTracker_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IssueTrackerMember" ADD CONSTRAINT "IssueTrackerMember_trackerId_fkey" FOREIGN KEY ("trackerId") REFERENCES "IssueTracker"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IssueTrackerMember" ADD CONSTRAINT "IssueTrackerMember_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Issue" ADD CONSTRAINT "Issue_trackerId_fkey" FOREIGN KEY ("trackerId") REFERENCES "IssueTracker"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Issue" ADD CONSTRAINT "Issue_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_IssueAssignees" ADD CONSTRAINT "_IssueAssignees_A_fkey" FOREIGN KEY ("A") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_IssueAssignees" ADD CONSTRAINT "_IssueAssignees_B_fkey" FOREIGN KEY ("B") REFERENCES "Issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

