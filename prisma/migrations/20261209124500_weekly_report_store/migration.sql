-- Store generated weekly reports as structured JSON data (no PDF binary).
CREATE TABLE "WeeklyReport" (
    "weekStart" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "partial" BOOLEAN NOT NULL DEFAULT false,
    "model" TEXT,
    "summary" TEXT,
    "totals" JSONB NOT NULL,
    "people" JSONB NOT NULL,
    "generatedById" TEXT,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WeeklyReport_pkey" PRIMARY KEY ("weekStart")
);

ALTER TABLE "WeeklyReport"
  ADD CONSTRAINT "WeeklyReport_generatedById_fkey" FOREIGN KEY ("generatedById") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;
