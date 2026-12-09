-- Exempt attendance flag on Employee, plus TIMELINE_EDIT requests on Request.
ALTER TYPE "RequestKind" ADD VALUE 'TIMELINE_EDIT';

ALTER TABLE "Employee" ADD COLUMN "exemptAttendance" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Request"
  ADD COLUMN "projectId" TEXT,
  ADD COLUMN "taskId" TEXT,
  ADD COLUMN "previousStartDate" DATE,
  ADD COLUMN "previousEndDate" DATE,
  ADD COLUMN "requestedStartDate" DATE,
  ADD COLUMN "requestedEndDate" DATE,
  ADD COLUMN "approvedStartDate" DATE,
  ADD COLUMN "approvedEndDate" DATE;

CREATE INDEX "Request_projectId_idx" ON "Request"("projectId");
CREATE INDEX "Request_taskId_idx" ON "Request"("taskId");

ALTER TABLE "Request"
  ADD CONSTRAINT "Request_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "Request_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
